import { stripThinking } from '../thinking.js';

export type ParsedToolCallResult =
  | { kind: 'tool'; tool: string; args: Record<string, unknown> }
  | { kind: 'fallback_say'; text: string }
  | { kind: 'empty'; reason: 'empty' | 'disallowed_tool' | 'unparseable' };

export interface ParseToolCallOptions {
  allowPlainTextFallback?: boolean;
  maxFallbackChars?: number;
}

const stripOuterCodeFence = (text: string): string => {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim());
  if (fenced) return (fenced[1] ?? '').trim();
  const embedded = /```(?:json)?\s*(\{[\s\S]*?\})\s*```/i.exec(text);
  if (embedded) return (embedded[1] ?? '').trim();
  return text.trim();
};

/**
 * Finds the first balanced `{ ... }` JSON object span, respecting quoted strings and escapes.
 * Prevents trailing prose braces from corrupting `JSON.parse`.
 */
const extractFirstBalancedSpan = (text: string, openCh: '{' | '[', closeCh: '}' | ']'): string | null => {
  const start = text.indexOf(openCh);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === openCh) {
      depth += 1;
    } else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
};

export const extractFirstBalancedJson = (text: string): string | null =>
  extractFirstBalancedSpan(text, '{', '}');

export const extractFirstBalancedJsonArray = (text: string): string | null =>
  extractFirstBalancedSpan(text, '[', ']');

const SPEECH_JSON_KEYS = 'tool|args|text|speech|choiceIndex|thought|episode|importance|predictionError';
const SPEECH_JSON_LEAK_RE = new RegExp(`^[{\\[]|[{}\\[\\]]\\s*["“”]?(?:${SPEECH_JSON_KEYS})|["“”]?(?:${SPEECH_JSON_KEYS})["“”]\\s*[:：]`, 'i');

/** Public speech can be prose or a parsed text field, never a partial tool envelope. */
export const cleanAgentSpeech = (raw: string, limit = 200): string => {
  const text = stripThinking(raw).replace(/```[\s\S]*?```/g, ' ').trim();
  if (SPEECH_JSON_LEAK_RE.test(text)) return '';
  // Retain ordinary balanced punctuation ("ok {fine}") inside a valid text field.
  const prose = text.replace(/["”]\s*[}\]][\s"”}\],]*$/g, '').replace(/^[\s"“「『]+|[\s"”」』]+$/g, '').replace(/\s+/g, ' ').trim();
  const unmatched = prose.replace(/\{[^{}]*\}|\[[^\[\]]*\]/g, '');
  return /[{}\[\]\x60]/.test(unmatched) ? '' : prose.slice(0, limit);
};

/**
 * Tolerant JSON / tool-call extractor shared across browser and daemon agent loops.
 * Distinguishes valid allowlisted tool calls, plain conversational prose fallbacks (when enabled),
 * disallowed tools, and unparseable/empty outputs.
 */
export const parseAgentToolCall = (
  rawReply: string,
  allowlist: ReadonlySet<string>,
  opts: ParseToolCallOptions = {},
): ParsedToolCallResult => {
  const cleaned = stripThinking(rawReply).trim();
  if (!cleaned) return { kind: 'empty', reason: 'empty' };

  const unfenced = stripOuterCodeFence(cleaned);
  const candidate = extractFirstBalancedJson(unfenced);
  if (candidate) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const obj = parsed as { tool?: unknown; args?: unknown };
        if (typeof obj.tool === 'string') {
          if (!allowlist.has(obj.tool)) return { kind: 'empty', reason: 'disallowed_tool' };
          const args = obj.args && typeof obj.args === 'object' && !Array.isArray(obj.args)
            ? (obj.args as Record<string, unknown>)
            : {};
          if (obj.tool === 'say' && typeof args.text === 'string') {
            args.text = cleanAgentSpeech(args.text);
            if (!args.text) return { kind: 'empty', reason: 'unparseable' };
          }
          return { kind: 'tool', tool: obj.tool, args };
        }
      }
    } catch {
      /* fall through to optional plain-text check */
    }
  }

  if (opts.allowPlainTextFallback) {
    const prose = cleanAgentSpeech(cleaned, Math.max(1, opts.maxFallbackChars ?? 200));
    if (prose) return { kind: 'fallback_say', text: prose };
  }

  return { kind: 'empty', reason: 'unparseable' };
};
