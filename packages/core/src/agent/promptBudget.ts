import type { PromptMessage } from '../native/prompt.js';

/**
 * Deterministic, dependency-free token estimator and priority trimmer for local 4B models
 * (`num_ctx = 4096`, default input budget 3100 tokens).
 *
 * Estimation policy (deliberately simple and stable across runtimes):
 * - CJK / full-width characters: ~1.5 characters per token.
 * - ASCII letters / spaces: ~4 characters per token.
 * - digits: ~2 characters per token; JSON punctuation: 1 token each.
 * - UUIDs and long hex runs: ~2 characters per token (conservative against BPE digit splitting).
 * Values are rounded up per message.
 */
export const DEFAULT_PROMPT_MAX_TOKENS = 3100;

export const PROMPT_BUDGET_LIMITS = {
  // P1-20: keep enough recent turns for names/preferences to stick (8–12 turns); trimmed last.
  dialogue: { max: 10, min: 2 },
  objects: { max: 14, min: 6 },
  memories: { max: 4, min: 2 },
  knowledge: { max: 2, min: 1 },
} as const;

export type PromptBudgetGroupKey = keyof typeof PROMPT_BUDGET_LIMITS;
export type PromptBudgetBlockKey = PromptBudgetGroupKey | 'fixed';

export interface PromptBudgetLimits {
  dialogue: number;
  objects: number;
  memories: number;
  knowledge: number;
}

export interface PromptBudgetBlock {
  key: PromptBudgetBlockKey;
  heading?: string;
  items: readonly string[];
  /** Leading items that must survive even emergency trimming (e.g. objects named by the current menu). */
  minCount?: number;
}

export interface PromptBudgetLayout {
  system: readonly PromptBudgetBlock[];
  user: readonly PromptBudgetBlock[];
  systemSeparator?: string;
  userSeparator?: string;
}

export interface PromptBudgetResult {
  messages: PromptMessage[];
  limits: PromptBudgetLimits;
  estimatedTokens: number;
  trimmed: boolean;
}

const isWideCodePoint = (code: number): boolean =>
  (code >= 0x2e80 && code <= 0x9fff) ||
  (code >= 0xf900 && code <= 0xfaff) ||
  (code >= 0xfe30 && code <= 0xfe4f) ||
  (code >= 0xff00 && code <= 0xffef) ||
  (code >= 0x20000 && code <= 0x3ffff);

const UUID_RE = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
const LONG_HEX_RE = /[0-9a-fA-F]{8,}/g;
const JSON_PUNCTUATION = new Set(['{', '}', '[', ']', '"', ':', ',']);

/** Deterministic conservative token estimate for one string (rounded up). */
export const estimatePromptTokens = (text: string): number => {
  const raw = String(text ?? '');
  if (!raw) return 0;
  let tokens = 0;
  // UUIDs and hashes tokenize poorly under BPE; mask them before per-character accounting.
  let rest = raw.replace(UUID_RE, (match) => {
    tokens += Math.ceil(match.length * 0.55);
    return '';
  });
  rest = rest.replace(LONG_HEX_RE, (match) => {
    tokens += Math.ceil(match.length / 2);
    return '';
  });
  for (const ch of rest) {
    const code = ch.codePointAt(0) ?? 0;
    if (isWideCodePoint(code)) tokens += 1 / 1.5;
    else if (code >= 0x30 && code <= 0x39) tokens += 0.5;
    else if (JSON_PUNCTUATION.has(ch)) tokens += 1;
    else tokens += 0.25;
  }
  return Math.ceil(tokens);
};

/** Alias kept for callers/tests that prefer the shorter name. */
export const estimateTokens = estimatePromptTokens;

export const estimateMessagesTokens = (messages: readonly Pick<PromptMessage, 'content'>[]): number =>
  messages.reduce((sum, message) => sum + estimatePromptTokens(message.content), 0);

const maxLimits = (): PromptBudgetLimits => ({
  dialogue: PROMPT_BUDGET_LIMITS.dialogue.max,
  objects: PROMPT_BUDGET_LIMITS.objects.max,
  memories: PROMPT_BUDGET_LIMITS.memories.max,
  knowledge: PROMPT_BUDGET_LIMITS.knowledge.max,
});

const takeItems = (block: PromptBudgetBlock, limits: PromptBudgetLimits): readonly string[] => {
  if (block.key === 'fixed') return block.items;
  const limit = Math.max(0, limits[block.key], block.minCount ?? 0);
  if (limit === 0 || block.items.length === 0) return [];
  // Dialogue keeps the most recent turns; ranked objects/memories/cards keep the top entries.
  return block.key === 'dialogue' ? block.items.slice(-limit) : block.items.slice(0, limit);
};

const renderRole = (blocks: readonly PromptBudgetBlock[], limits: PromptBudgetLimits, separator: string): string => {
  const parts: string[] = [];
  for (const block of blocks) {
    const items = takeItems(block, limits);
    if (!items.length) {
      // Fixed blocks may intentionally carry a static empty-state line; optional groups vanish.
      if (block.key === 'fixed' && block.heading) parts.push(block.heading);
      continue;
    }
    const body = items.join('\n');
    parts.push(block.heading ? `${block.heading}\n${body}` : body);
  }
  return parts.join(separator);
};

/** Render a layout at specific item limits (exported for deterministic budget tests). */
export const renderPromptBudgetLayout = (layout: PromptBudgetLayout, limits: PromptBudgetLimits): PromptMessage[] => {
  const system = renderRole(layout.system, limits, layout.systemSeparator ?? '\n');
  const user = renderRole(layout.user, limits, layout.userSeparator ?? '\n\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
};

const TRIM_ORDER: readonly PromptBudgetGroupKey[] = ['knowledge', 'memories', 'objects', 'dialogue'];

const tighten = (
  build: (limits: PromptBudgetLimits) => PromptMessage[],
  maxTokens: number,
): PromptBudgetResult => {
  const limits = maxLimits();
  let messages = build(limits);
  let estimatedTokens = estimateMessagesTokens(messages);
  let trimmed = false;

  // Priority 5 (memories/knowledge) is trimmed first, then objects, then dialogue.
  for (const key of TRIM_ORDER) {
    while (estimatedTokens > maxTokens && limits[key] > PROMPT_BUDGET_LIMITS[key].min) {
      limits[key] -= 1;
      trimmed = true;
      messages = build(limits);
      estimatedTokens = estimateMessagesTokens(messages);
    }
  }
  // Emergency safety: fixed system/schema/menu remain intact, optional context can be dropped.
  if (estimatedTokens > maxTokens) {
    for (const key of TRIM_ORDER) {
      while (estimatedTokens > maxTokens && limits[key] > 0) {
        limits[key] -= 1;
        trimmed = true;
        messages = build(limits);
        estimatedTokens = estimateMessagesTokens(messages);
      }
    }
  }
  return { messages, limits, estimatedTokens, trimmed };
};

/**
 * Apply the priority budget policy to a structured prompt layout. Fixed blocks
 * (System persona + GROUNDING_RULE + JSON schema + numbered Affordance menu) are never trimmed.
 */
export const fitPromptBudgetLayout = (
  layout: PromptBudgetLayout,
  opts: { maxTokens?: number } = {},
): PromptBudgetResult => {
  const maxTokens = Math.max(1, opts.maxTokens ?? DEFAULT_PROMPT_MAX_TOKENS);
  return tighten((limits) => renderPromptBudgetLayout(layout, limits), maxTokens);
};

/** Generic builder form used by Daemon prompt assembly (snapshot fields mapped to the same limits). */
export const fitMessagesToBudget = (
  build: (limits: PromptBudgetLimits) => PromptMessage[],
  opts: { maxTokens?: number } = {},
): PromptBudgetResult => {
  const maxTokens = Math.max(1, opts.maxTokens ?? DEFAULT_PROMPT_MAX_TOKENS);
  return tighten(build, maxTokens);
};
