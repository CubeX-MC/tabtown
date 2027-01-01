import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { ARTIFACT_ACTION_IDS, TAP_TOOLS, TRAIT_ACTION_IDS } from '../packages/core/src/index';
import {
  LEGACY_V1_DB_PREFIXES,
  LEGACY_V1_LOCAL_PREFIXES,
  isLegacyV1DatabaseName,
  isLegacyV1KvKey,
  isLegacyV1LocalKey,
  legacyV1ChunkDbPrefixForRoom,
} from '../src/state/legacyCleanup';

const ROOT = process.cwd();
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

const SCAN_ROOTS = ['src', 'docs', 'e2e'] as const;
/**
 * Authored text files under the three scanned roots. Binary assets (png/jpg/...),
 * dependency/build folders and generated E2E output (`e2e/output/`, `*.log`,
 * screenshots) are intentionally excluded: they are runtime artifacts, not source.
 */
const SCAN_EXTENSIONS = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs',
  '.md', '.mdx', '.json', '.jsonc', '.html', '.htm', '.css', '.scss',
  '.yml', '.yaml', '.txt', '.xml', '.svg', '.toml', '.sh', '.ps1', '.py', '.csv',
]);
const SKIP_DIR_NAMES = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', 'output', '.vite']);

interface ScannedTextFile {
  rel: string;
  text: string;
}

interface TextFinding {
  rel: string;
  line: number;
  rule: string;
  snippet: string;
}

const collectTextFiles = (rel: string, out: ScannedTextFile[]): void => {
  for (const entry of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
    const childRel = `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIP_DIR_NAMES.has(entry.name)) collectTextFiles(childRel, out);
      continue;
    }
    if (!entry.isFile() || !SCAN_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
    const bytes = readFileSync(join(ROOT, childRel));
    if (bytes.includes(0)) continue; // binary payload even though the extension is textual
    out.push({ rel: childRel, text: bytes.toString('utf8') });
  }
};

const scannedFiles = SCAN_ROOTS.flatMap((root) => {
  const files: ScannedTextFile[] = [];
  collectTextFiles(root, files);
  return files;
});
const scannedByRel = new Map(scannedFiles.map((file) => [file.rel, file.text]));

const lineNumberAt = (text: string, index: number): number => text.slice(0, index).split('\n').length;

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const formatFindings = (findings: readonly TextFinding[]): string =>
  findings.map((finding) => `${finding.rel}:${finding.line} [${finding.rule}] ${finding.snippet}`).join('\n');

/**
 * Literal legacy v1 storage/signaling names from the pre-P5 layout.
 *
 * False-positive boundaries (deliberately NOT matched):
 * - generic "v1" text and `schemaVersion: 1`;
 * - current v2 namespaces (`town-v2-*`, `tabtown-player-v2:*`, `tabtown-v2-output-redeemed:*`);
 * - active multi-tab lease keys (`tabtown-lease-v1:`, `tabtown-lease-hb-v1:`) and protocol
 *   domain-separation tags (`tabtown-claim-v1`, `tabtown-tick-v1`, ...), which are not
 *   browser storage/signaling namespaces and must keep working.
 */
const LEGACY_V1_KEY_PATTERNS = [
  { rule: 'town-v1* legacy namespace (chunk/room DB prefixes and chunk/global-pulse signaling topics)', pattern: /town-v1/ },
  { rule: 'tabtown-player-v1* legacy localStorage key', pattern: /tabtown-player-v1/ },
  { rule: 'tabtown-output-redeemed:* legacy localStorage key', pattern: /tabtown-output-redeemed/ },
] as const;

/** The single source file allowed to know legacy v1 storage names so it can delete them. */
const LEGACY_V1_ALLOWED_FILES = ['src/state/legacyCleanup.ts'] as const;

const findLegacyV1Keys = (file: ScannedTextFile): TextFinding[] => {
  const findings: TextFinding[] = [];
  for (const { rule, pattern } of LEGACY_V1_KEY_PATTERNS) {
    for (const match of file.text.matchAll(new RegExp(pattern.source, 'g'))) {
      const index = match.index ?? 0;
      findings.push({ rel: file.rel, line: lineNumberAt(file.text, index), rule, snippet: match[0] });
    }
  }
  return findings;
};

const legacyKeyFindings = scannedFiles.flatMap(findLegacyV1Keys);
const legacyKeyFiles = [...new Set(legacyKeyFindings.map((finding) => finding.rel))].sort();

describe('P6.4 historical cleanup guards', () => {
  test('the scan really covers authored src/, docs/, and e2e/ files', () => {
    expect(scannedFiles.length).toBeGreaterThan(300);
    for (const rel of [
      'src/state/legacyCleanup.ts',
      'src/state/yjsWorld.ts',
      'docs/specs/persistence-and-p2p.md',
      'docs/protocol-mcp.md',
      'e2e/v396-player-persistence.mjs',
      'e2e/v310-camera-mc-controls.mjs',
      'e2e/v38-agent-loop.mjs',
    ]) {
      expect(scannedByRel.has(rel), `guard scan must include ${rel}`).toBe(true);
    }
    expect(scannedByRel.get('e2e/v396-player-persistence.mjs')).toContain('tabtown-player-v2:${room}:${actorId}');
  });

  test('legacy v1 keys exist only in legacyCleanup.ts and are still cleaned from storage', () => {
    // Exception list is exactly the cleanup module; docs and e2e must be completely clean.
    expect(legacyKeyFiles, formatFindings(legacyKeyFindings)).toEqual([...LEGACY_V1_ALLOWED_FILES]);
    expect(
      legacyKeyFindings.filter((finding) => finding.rel.startsWith('docs/') || finding.rel.startsWith('e2e/')),
      formatFindings(legacyKeyFindings.filter((finding) => finding.rel.startsWith('docs/') || finding.rel.startsWith('e2e/'))),
    ).toEqual([]);
    expect(
      legacyKeyFindings.filter((finding) => !LEGACY_V1_ALLOWED_FILES.includes(finding.rel as (typeof LEGACY_V1_ALLOWED_FILES)[number])),
      formatFindings(legacyKeyFindings),
    ).toEqual([]);

    // The allowlisted module still defines both DB prefixes and both localStorage prefixes.
    expect([...LEGACY_V1_DB_PREFIXES]).toEqual(['town-v1-chunk-', 'town-v1-room-']);
    expect([...LEGACY_V1_LOCAL_PREFIXES]).toEqual(['tabtown-player-v1:', 'tabtown-output-redeemed:']);
    const cleanupSrc = read('src/state/legacyCleanup.ts');
    for (const symbol of [
      'cleanupLegacyV1Storage',
      'legacyV1DatabaseNames',
      'deleteDatabaseBestEffort',
      'isLegacyV1DatabaseName',
      'isLegacyV1LocalKey',
      'isLegacyV1KvKey',
    ]) {
      expect(cleanupSrc, `legacyCleanup.ts must keep ${symbol}`).toContain(symbol);
    }
    // Boot cleanup still removes localStorage keys, old room KV rows, and old DBs.
    expect(cleanupSrc).toContain('removeItem(key)');
    expect(cleanupSrc).toMatch(/kvDeleteWhere\s*\(\s*isLegacyV1KvKey\s*\)/);
    expect(cleanupSrc).toMatch(/legacyV1DatabaseNames\(\)\)\.map\(deleteDatabaseBestEffort\)/);

    // Behavioural checks for the cleanup predicates.
    expect(isLegacyV1DatabaseName('town-v1-chunk-0_0')).toBe(true);
    expect(isLegacyV1DatabaseName('town-v1-room-qa-chunk-0_0')).toBe(true);
    expect(isLegacyV1DatabaseName('town-v2-chunk-0_0')).toBe(false);
    expect(isLegacyV1DatabaseName('town-v2-room-qa-chunk-0_0')).toBe(false);

    expect(isLegacyV1LocalKey('tabtown-player-v1:town:actor')).toBe(true);
    expect(isLegacyV1LocalKey('tabtown-output-redeemed:town')).toBe(true);
    expect(isLegacyV1LocalKey('tabtown-player-v2:town:actor')).toBe(false);
    expect(isLegacyV1LocalKey('tabtown-v2-output-redeemed:town')).toBe(false);
    expect(isLegacyV1LocalKey('tabtown-media-blobs')).toBe(false);
    // Active multi-tab lease keys must NEVER be removed by legacy cleanup.
    expect(isLegacyV1LocalKey('tabtown-lease-v1:tab')).toBe(false);
    expect(isLegacyV1LocalKey('tabtown-lease-hb-v1:tab')).toBe(false);

    expect(isLegacyV1KvKey('claims')).toBe(true);
    expect(isLegacyV1KvKey('qa-room:claims')).toBe(true);
    expect(isLegacyV1KvKey('v2:qa-room:claims')).toBe(false);
    expect(isLegacyV1KvKey('tabtown-lease-v1:tab')).toBe(false);

    // Targeted-room wipe still derives the legacy v1 DB prefix inside legacyCleanup only.
    expect(legacyV1ChunkDbPrefixForRoom('town')).toBe('town-v1-chunk-');
    expect(legacyV1ChunkDbPrefixForRoom('main')).toBe('town-v1-chunk-');
    expect(legacyV1ChunkDbPrefixForRoom(undefined)).toBe('town-v1-chunk-');
    expect(legacyV1ChunkDbPrefixForRoom('qa-room')).toBe('town-v1-room-qa-room-chunk-');
    const yjsSrc = read('src/state/yjsWorld.ts');
    expect(yjsSrc).toContain('legacyV1ChunkDbPrefixForRoom(roomId)');
    expect(yjsSrc).not.toMatch(/town-v1/);

    // Self-check the literal patterns against v1 residue and current names.
    const samples: Array<[sample: string, legacy: boolean]> = [
      ['town-v1-chunk-0_0', true],
      ['town-v1-room-qa-chunk-0_0', true],
      ['town-v1-chunk-0-0', true],
      ['town-v1-global-pulse', true],
      ['tabtown-player-v1:town:actor', true],
      ['tabtown-output-redeemed:town', true],
      ['tabtown-player-v2:town:actor', false],
      ['tabtown-v2-output-redeemed:town', false],
      ['town-v2-chunk-0_0', false],
      ['town-v2-room-qa-chunk-0_0', false],
      ['town-v2-global-pulse', false],
      ['tabtown-lease-v1:tab', false],
      ['tabtown-lease-hb-v1:tab', false],
      ['tabtown-claim-v1', false],
      ['tabtown-tick-v1', false],
    ];
    for (const [sample, expected] of samples) {
      const matched = LEGACY_V1_KEY_PATTERNS.some(({ pattern }) => pattern.test(sample));
      expect(matched, `${sample} legacy-v1-key match`).toBe(expected);
    }
  });

  test('v1 key patterns never flag current v2 signaling or the v2 protocol frame', () => {
    const signalingSrc = read('packages/core/src/net/signaling.ts');
    expect(signalingSrc).toContain('town-v2-chunk-');
    expect(signalingSrc).toContain('town-v2-global-pulse');
    expect(signalingSrc).not.toMatch(/town-v1/);

    const worldSrc = read('packages/core/src/protocol/world.ts');
    expect(worldSrc).toMatch(/export const PROTOCOL_VERSION\s*=\s*2\b/);
    const transportSrc = read('packages/core/src/net/transport.ts');
    expect(transportSrc).toMatch(/protocolVersion:\s*PROTOCOL_VERSION/);
    expect(transportSrc).toMatch(/remoteVersion\s*!==\s*PROTOCOL_VERSION/);
  });

  test('removed top-level TAP tools are never exposed as tools; they remain artifact_action verbs', () => {
    const allActionVerbs = [...ARTIFACT_ACTION_IDS, ...TRAIT_ACTION_IDS];
    /**
     * The 19 pre-P5 top-level tools were exactly the production + trait action verbs
     * except `archive_desk_open`: it was added later (P1, unified WorldCommand
     * pipeline) and never had a top-level TAP tool entry. `artifact_action` itself is
     * the surviving top-level entry point. Deriving from core means a new/renamed verb
     * fails the count assertion below until this exclusion is reviewed.
     */
    expect(TRAIT_ACTION_IDS).toContain('archive_desk_open');
    const oldNames = allActionVerbs.filter((name) => name !== 'archive_desk_open');
    expect(
      oldNames.length,
      `Expected 19 removed top-level TAP tools (ARTIFACT_ACTION_IDS=${ARTIFACT_ACTION_IDS.length}, TRAIT_ACTION_IDS=${TRAIT_ACTION_IDS.length}, minus archive_desk_open); got ${oldNames.length}: ${oldNames.join(', ')}`,
    ).toBe(19);
    expect(new Set(oldNames).size, `duplicate action verbs in core: ${oldNames.join(', ')}`).toBe(oldNames.length);
    expect(oldNames).not.toContain('artifact_action');

    // Live catalog assertions: artifact_action exists and none of the old verbs is a tool.
    const catalogNames = TAP_TOOLS.map((tool) => tool.name);
    expect(catalogNames).toContain('artifact_action');
    for (const actionOnly of [...oldNames, 'archive_desk_open']) {
      expect(catalogNames, `TAP_TOOLS must not expose ${actionOnly} as a top-level tool`).not.toContain(actionOnly);
    }
    const actionTool = TAP_TOOLS.find((tool) => tool.name === 'artifact_action');
    expect(actionTool, 'TAP_TOOLS must expose artifact_action').toBeDefined();
    const schema = (actionTool?.inputSchema ?? {}) as {
      properties?: { action?: { enum?: unknown } };
      required?: unknown;
    };
    const actionEnum = Array.isArray(schema.properties?.action?.enum)
      ? schema.properties.action.enum.filter((value): value is string => typeof value === 'string')
      : [];
    for (const verb of allActionVerbs) {
      expect(actionEnum, `artifact_action enum must contain ${verb}`).toContain(verb);
    }
    expect(schema.required, 'artifact_action requires artifactId + action').toEqual(expect.arrayContaining(['artifactId', 'action']));

    // The catalog source itself must not declare a legacy top-level tool object.
    const tapSrc = read('packages/core/src/protocol/tap.ts');
    for (const oldName of oldNames) {
      expect(tapSrc, `tap.ts must not declare { name: '${oldName}' }`).not.toMatch(
        new RegExp(`name\\s*:\\s*['"\`]${escapeRegExp(oldName)}['"\`]`),
      );
    }

    const oldAlt = oldNames.map(escapeRegExp).join('|');
    const QUOTE = '[\'"`]';

    /**
     * Top-level tool usage patterns. Legitimate action-verb mentions such as
     * `callTool(port, 'artifact_action', { action: 'station_take' })`,
     * `tool: 'artifact_action'`, `case 'toggle_lamp':`, `type: 'station_take'`,
     * `action: 'bake_bread'`, capability `tags: ['warm_up']`, `- \`heat_source\`: \`add_fuel\``,
     * or behavior prose like "`bake_bread` consumes flour" are deliberately NOT matched.
     */
    const topLevelToolPatterns: Array<{ rule: string; pattern: RegExp }> = [
      {
        rule: 'top-level tool/catalog declaration (name|tool|toolName: <old tool>)',
        pattern: new RegExp(`(?:^|[^A-Za-z0-9_$-])['"]?(?:name|tool|toolName)['"]?\\s*:\\s*${QUOTE}(?:${oldAlt})${QUOTE}`, 'g'),
      },
      {
        rule: 'top-level tool comparison (name|tool|toolName === <old tool>)',
        pattern: new RegExp(`(?:^|[^A-Za-z0-9_$-])['"]?(?:name|tool|toolName)['"]?\\s*===?\\s*${QUOTE}(?:${oldAlt})${QUOTE}`, 'g'),
      },
      {
        rule: 'callTool second argument names <old tool>',
        pattern: new RegExp(`\\bcallTool\\s*\\(\\s*[^,\\n]+,\\s*${QUOTE}(?:${oldAlt})${QUOTE}`, 'g'),
      },
      {
        rule: 'tool-name array property lists <old tool>',
        pattern: new RegExp(`\\b(?:tools|toolNames|allowedTools|enabledTools)\\s*:\\s*\\[[^\\]]*${QUOTE}(?:${oldAlt})${QUOTE}[^\\]]*\\]`, 'g'),
      },
      {
        rule: 'explicit tool registration names <old tool>',
        pattern: new RegExp(`\\b(?:registerTool|defineTool|addTool|server\\.tool)\\s*\\(\\s*${QUOTE}(?:${oldAlt})${QUOTE}`, 'g'),
      },
      {
        // e2e/MCP catalog checks used to list old tool names next to listTools/tools-list.
        // Current checks list artifact_action; a row mentioning old names must frame them.
        rule: 'MCP tools/list assertion names <old tool> without artifact_action framing',
        pattern: new RegExp(`^(?!.*artifact_action)(?=.*(?:listTools|TAP_TOOLS|tools/list|\\.tools\\b))(?=.*${QUOTE}(?:${oldAlt})${QUOTE}).*$`, 'gm'),
      },
    ];

    /**
     * Markdown patterns only flag the old verb as a standalone tool-like entry:
     * a heading that starts with it, a list item whose label is the verb (followed
     * by `:`, an em/en dash, `|`, `(`, or end of line), or a table first cell that
     * contains only the verb. Prose/actions tables (`| \`bake_bread\` 进行中 ... |`,
     * trait -> action mappings, behavior bullets) are not flagged.
     */
    const markdownToolPatterns: Array<{ rule: string; pattern: RegExp }> = [
      {
        rule: 'markdown heading exposes <old tool>',
        pattern: new RegExp(`^\\s{0,3}#{1,6}\\s+[\`*_]*(?:${oldAlt})[\`*_]*(?=\\s|$|[:：—–-])`, 'gm'),
      },
      {
        rule: 'markdown list entry exposes <old tool> as its label',
        pattern: new RegExp(`^\\s{0,3}(?:[-*+]|\\d+[.)])\\s+[\`*_]*(?:${oldAlt})[\`*_]*(?:\\s*(?:[:：—–|]|\\(|-{1,2}\\s)|\\s*$)`, 'gm'),
      },
      {
        rule: 'markdown table first column is a standalone <old tool>',
        pattern: new RegExp(`^\\|\\s*[\`*_]*(?:${oldAlt})[\`*_]*\\s*\\|`, 'gm'),
      },
    ];

    const findOldToolFindings = (rel: string, text: string): TextFinding[] => {
      const findings: TextFinding[] = [];
      const pushMatches = (rule: string, pattern: RegExp): void => {
        for (const match of text.matchAll(pattern)) {
          if (match.index === undefined) continue;
          findings.push({
            rel,
            line: lineNumberAt(text, match.index),
            rule,
            snippet: match[0].replace(/\s+/g, ' ').trim(),
          });
        }
      };
      for (const { rule, pattern } of topLevelToolPatterns) pushMatches(rule, pattern);
      if (!rel.endsWith('.md')) return findings;
      for (const { rule, pattern } of markdownToolPatterns) pushMatches(rule, pattern);

      /**
       * Tool reference tables: under a header with an explicit Tools/工具 column, a row
       * naming a removed verb must frame it as an artifact_action verb (as docs/protocol-mcp.md
       * does today). Pre-P5 rows listed these verbs as bare tools and would be caught here.
       * Trait -> action tables and 3D state tables have no Tools column and are left alone.
       */
      const lines = text.split('\n');
      const oldNameRe = new RegExp(`\\b(?:${oldAlt})\\b`);
      for (let i = 0; i < lines.length - 1; i += 1) {
        const headerLine = lines[i] ?? '';
        if (!headerLine.trimStart().startsWith('|')) continue;
        const separatorLine = lines[i + 1] ?? '';
        if (!/^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(separatorLine)) continue;
        const headerCells = headerLine.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
        if (!headerCells.some((cell) => /^tools?$/i.test(cell) || /工具/.test(cell))) continue;
        let rowIndex = i + 2;
        for (; rowIndex < lines.length && (lines[rowIndex] ?? '').trimStart().startsWith('|'); rowIndex += 1) {
          const row = lines[rowIndex] ?? '';
          if (!oldNameRe.test(row) || row.includes('artifact_action')) continue;
          findings.push({
            rel,
            line: rowIndex + 1,
            rule: 'markdown tools-table row names <old tool> without artifact_action framing',
            snippet: row.trim(),
          });
        }
        i = rowIndex - 1;
      }
      return findings;
    };

    const oldToolFindings = scannedFiles.flatMap((file) => findOldToolFindings(file.rel, file.text));
    expect(oldToolFindings, formatFindings(oldToolFindings)).toEqual([]);

    // Guard self-checks: patterns must still catch every pre-P5 top-level usage shape.
    const historicalSamples: Array<[label: string, rel: string, sample: string]> = [
      ['catalog entry', 'src/symbolic.ts', "{ name: 'toggle_lamp', description: 'Toggle a lamp', inputSchema: {} },"],
      ['affordance tool field', 'src/symbolic.ts', "return { tool: 'bake_bread', args: { artifactId } };"],
      ['tool-name equality', 'src/symbolic.ts', "if (name === 'gramophone_insert') return 'not_gramophone';"],
      ['callTool second arg', 'src/symbolic.ts', "await callTool(port1, 'play_piano', { artifactId: 'piano' });"],
      ['tool array property', 'src/symbolic.ts', "const catalog = { tools: ['move_to', 'station_take'] };"],
      ['tool registration', 'src/symbolic.ts', "server.tool('shelf_take', 'Take from shelf', schema, handler);"],
      ['MCP tools/list check', 'e2e/symbolic.mjs', "&& ['publish_checkpoint', 'sit', 'toggle_lamp', 'wish_fountain', 'play_piano'].every((t) => listTools.tools.some((x) => x.name === t)),"],
      ['markdown heading', 'docs/symbolic.md', '### `toggle_lamp`\n\nToggle a lamp.'],
      ['markdown list entry', 'docs/symbolic.md', '- `bake_bread` — Bake bread at a stove.'],
      ['markdown table first column', 'docs/symbolic.md', '| `station_take` | Take an item from a station. |'],
      ['markdown tools table row', 'docs/symbolic.md', '| Category | Tools |\n| :--- | :--- |\n| Tactile | `create_artifact`, `toggle_lamp`, `play_piano` |'],
    ];
    for (const [label, rel, sample] of historicalSamples) {
      expect(findOldToolFindings(rel, sample), `guard must detect pre-P5 top-level usage: ${label}`).not.toEqual([]);
    }

    // Guard self-checks: documented false-positive boundaries stay allowed.
    const allowedActionVerbSamples: Array<[label: string, rel: string, sample: string]> = [
      ['callTool artifact_action with action verb', 'src/symbolic.ts', "const took = await callTool(port, 'artifact_action', { artifactId: stoveId, action: 'station_take', slot: 'output' });"],
      ['tool field artifact_action', 'src/symbolic.ts', "return { tool: 'artifact_action', args: { artifactId, action: 'toggle_lamp' } };"],
      ['action switch cases', 'src/symbolic.ts', "switch (option.kind) {\n  case 'toggle_lamp':\n  case 'play_piano':\n    break;\n}"],
      ['internal action payload', 'src/symbolic.ts', "const command = { type: 'artifact_action', actorId, artifactId, action: 'bake_bread' };"],
      ['internal typed action', 'src/symbolic.ts', "type Action = { type: 'station_insert'; artifactId: string } | { type: 'shelf_take'; artifactId: string };"],
      ['trait to action mapping doc', 'docs/symbolic.md', '- `heat_source`: `warm_up`, `add_fuel`\n- `container`: `store_item`, `take_item`'],
      ['action behavior prose doc', 'docs/symbolic.md', '- `bake_bread` consumes `flour x1` from the acting inventory and writes `bread x1` atomically.'],
      ['visual state table', 'docs/symbolic.md', '| 状态 | 视觉 |\n| --- | --- |\n| `bake_bread` 进行中（6s 工作窗） | 炉台脉动点光 |'],
      ['action enum docs prose', 'docs/symbolic.md', '`artifact_action` (single entry point for all trait and production verbs: `toggle_lamp`, `play_piano`, `archive_desk_open`, …)'],
      ['capability tag array doc', 'docs/symbolic.md', '- 带极简 `tags`（如 `["bake_bread","warm_up","add_fuel"]`）'],
      ['MCP table framed under artifact_action', 'docs/symbolic.md', '| Category | Tools |\n| :--- | :--- |\n| Tactile | `artifact_action` with `action: station_take \\| craft_recipe` |'],
    ];
    for (const [label, rel, sample] of allowedActionVerbSamples) {
      expect(findOldToolFindings(rel, sample), `guard must allow legitimate action-verb usage: ${label}`).toEqual([]);
    }
  });

  test('removed debugClose hook and legacy Cassette Tape label never reappear in src/docs/e2e', () => {
    const forbidden = [
      { needle: 'debugClose', rule: 'removed window.__town.debugClose hook' },
      { needle: 'Cassette Tape', rule: 'legacy cassette UI label' },
    ] as const;
    const findings: TextFinding[] = [];
    for (const file of scannedFiles) {
      const lines = file.text.split('\n');
      for (const { needle, rule } of forbidden) {
        lines.forEach((line, index) => {
          if (line.includes(needle)) findings.push({ rel: file.rel, line: index + 1, rule, snippet: line.trim() });
        });
      }
    }
    expect(findings, formatFindings(findings)).toEqual([]);
  });
});
