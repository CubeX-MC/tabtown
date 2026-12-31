import { stripThinking } from '../thinking.js';

/**
 * Public speech sanitizer (pure). Lives in protocol/ so protocol/ never imports agent/.
 * `agent/toolParser.ts` re-exports `cleanAgentSpeech` from here.
 */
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
