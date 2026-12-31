import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as speech from '../packages/core/src/protocol/speech';
import * as genesisCore from '../packages/core/src/protocol/genesisCore';
import * as base64 from '../packages/core/src/protocol/base64';
import * as toolParser from '../packages/core/src/agent/toolParser';
import * as harness from '../packages/core/src/native/harness';
import * as binary from '../packages/core/src/net/binary';
import * as relays from '../packages/core/src/net/relays';
import * as protocolWorld from '../packages/core/src/protocol/world';
import * as core from '../packages/core/src/index';

const here = path.dirname(fileURLToPath(import.meta.url));
const coreSrc = path.join(here, '..', 'packages', 'core', 'src');
const protocolDir = path.join(coreSrc, 'protocol');
const FORBIDDEN_LAYERS = ['agent', 'native', 'net'] as const;

/** Module specifiers in static imports, re-exports, side-effect imports, and dynamic imports. */
const specifiersOf = (source: string): string[] => {
  const found: string[] = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;
  for (let m = re.exec(source); m; m = re.exec(source)) found.push(m[1]!);
  return found;
};

/** Resolves a relative specifier against packages/core/src/protocol and returns its layer folder, if any. */
const forbiddenLayerOf = (specifier: string): string | null => {
  if (!specifier.startsWith('.')) return null;
  const resolved = path.posix.normalize(path.posix.join('protocol', specifier));
  return FORBIDDEN_LAYERS.find((layer) => resolved === layer || resolved.startsWith(`${layer}/`)) ?? null;
};

describe('P3 protocol layering: protocol/ is the lowest layer', () => {
  const protocolFiles = readdirSync(protocolDir).filter((f) => f.endsWith('.ts'));

  it('scans a non-trivial set of protocol sources', () => {
    expect(protocolFiles.length).toBeGreaterThan(40);
    expect(protocolFiles).toContain('production.ts');
    expect(protocolFiles).toContain('validator.ts');
    expect(protocolFiles).toContain('world.ts');
    expect(protocolFiles).toContain('commands.ts');
    expect(protocolFiles).toContain('crdtFirewall.ts');
    expect(protocolFiles).toContain('voxel.ts');
  });

  it('no protocol/*.ts file imports agent/, native/, or net/ (static, re-export, or dynamic)', () => {
    const violations: string[] = [];
    for (const file of protocolFiles) {
      const source = readFileSync(path.join(protocolDir, file), 'utf8');
      for (const specifier of specifiersOf(source)) {
        const layer = forbiddenLayerOf(specifier);
        if (layer) violations.push(`protocol/${file} -> ${specifier} (${layer}/)`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('the scanner itself flags forbidden specifiers (guards against a vacuous pass)', () => {
    expect(forbiddenLayerOf('../agent/toolParser.js')).toBe('agent');
    expect(forbiddenLayerOf('../native/harness.js')).toBe('native');
    expect(forbiddenLayerOf('../net/relays.js')).toBe('net');
    expect(forbiddenLayerOf('./speech.js')).toBeNull();
    expect(forbiddenLayerOf('../adapters/index.js')).toBeNull();
    expect(specifiersOf("import type { A } from '../net/x.js';\nexport * from './y.js';")).toEqual(['../net/x.js', './y.js']);
  });
});

describe('P3 protocol layering: protocol implementations are consumed directly', () => {
  it('compatibility re-exports stay removed from agent/native/net modules', () => {
    expect('cleanAgentSpeech' in toolParser).toBe(false);
    expect('isGenesisCore' in harness).toBe(false);
    expect('base64ToBytes' in binary).toBe(false);
    expect('bytesToBase64' in binary).toBe(false);
    expect('DEFAULT_APP_ID' in relays).toBe(false);
  });

  it('canonical protocol modules remain the single implementation and package-root API source', () => {
    expect(core.cleanAgentSpeech).toBe(speech.cleanAgentSpeech);
    expect(speech.cleanAgentSpeech('{"tool":"say","args":{"text":"hi"}}')).toBe('');
    expect(speech.cleanAgentSpeech('你好，{ok}')).toBe('你好，{ok}');
    expect(core.isGenesisCore).toBe(genesisCore.isGenesisCore);
    expect(genesisCore.isGenesisCore(null)).toBe(false);
    expect(core.bytesToBase64).toBe(base64.bytesToBase64);
    expect(core.base64ToBytes).toBe(base64.base64ToBytes);
    const bytes = Uint8Array.from([0, 1, 2, 250, 251, 252, 253]);
    expect(Array.from(base64.base64ToBytes(base64.bytesToBase64(bytes)))).toEqual(Array.from(bytes));
    expect(core.DEFAULT_APP_ID).toBe(protocolWorld.DEFAULT_APP_ID);
    expect(protocolWorld.APP_ID).toBe('symbiotic-town-v2');
  });
});
