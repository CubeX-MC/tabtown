/**
 * Shared Chain-of-Thought (CoT) extractor for all engines and output parsers.
 * Separates inline `<think>...</think>` blocks (including truncated unclosed
 * `<think>...` tails and stray `</think>` boundaries) and optional backend
 * `reasoning_content` / `reasoning` fields so thinking never leaks into public
 * chat bubbles, bulletin notes, SemanticArtifact text, or JSON parsing.
 */
export interface ThinkingResult {
  thought: string | null;
  answer: string;
}

const CLOSED_THINK_RE = /<think\b[^>]*>([\s\S]*?)<\/think>/gi;
const OPEN_THINK_RE = /<think\b[^>]*>/i;
const CLOSE_THINK_RE = /<\/think>/i;
const ANY_THINK_TAG_RE = /<\/?think\b[^>]*>/gi;

const cleanPart = (text: string): string => text.replace(ANY_THINK_TAG_RE, '').trim();

export const extractThinking = (raw: string, extraThought?: string | null): ThinkingResult => {
  const thoughts: string[] = [];
  if (typeof extraThought === 'string') {
    const cleaned = cleanPart(extraThought);
    if (cleaned) thoughts.push(cleaned);
  }

  let rest = typeof raw === 'string' ? raw : '';

  // 1. Extract all closed <think>...</think> blocks.
  rest = rest.replace(CLOSED_THINK_RE, (_, inner: string) => {
    const cleaned = inner.trim();
    if (cleaned) thoughts.push(cleaned);
    return '';
  });

  // 2. Handle stray closing </think> (when prompt template opened <think> outside content).
  const closeMatches = [...rest.matchAll(/<\/think>/gi)];
  const lastClose = closeMatches.at(-1);
  if (lastClose && lastClose.index !== undefined) {
    const before = cleanPart(rest.slice(0, lastClose.index));
    if (before) thoughts.push(before);
    rest = rest.slice(lastClose.index + lastClose[0].length);
  }

  // 3. Handle truncated unclosed <think>... tail safely (never leak into answer).
  const openMatch = OPEN_THINK_RE.exec(rest);
  if (openMatch && openMatch.index !== undefined) {
    const after = cleanPart(rest.slice(openMatch.index + openMatch[0].length));
    if (after) thoughts.push(after);
    rest = rest.slice(0, openMatch.index);
  }

  // 4. Final guard if any stray tag remains.
  if (CLOSE_THINK_RE.test(rest) || OPEN_THINK_RE.test(rest)) {
    rest = rest.replace(ANY_THINK_TAG_RE, '');
  }

  return {
    thought: thoughts.length ? thoughts.join('\n\n') : null,
    answer: rest.trim(),
  };
};

export const stripThinking = (raw: string): string => extractThinking(raw).answer;
