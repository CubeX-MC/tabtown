import { HEARING_LIMIT, MAX_AGENT_BUBBLE, PROXIMITY_RADIUS } from '../types/world';

/** 15 米内为 1，15–25 米线性降到 0，之外听不见 */
export const clarityAt = (dist: number): number =>
  Math.min(1, Math.max(0, (HEARING_LIMIT - dist) / (HEARING_LIMIT - PROXIMITY_RADIUS)));

const CLARITY_STEPS = 3;
/** 气泡按档位重绘，避免每走一步都重新生成贴图 */
export const clarityStep = (clarity: number): number => Math.ceil(clarity * CLARITY_STEPS) / CLARITY_STEPS;

const MAX_LOSS = 0.45;
/** 远处听来残缺不全：同一句话在同一档位总是缺同样的字，不会闪烁 */
export const garble = (text: string, clarity: number): string => {
  if (clarity >= 1) return text;
  const loss = (1 - clarity) * MAX_LOSS;
  return [...text].map((char, i) => (/\s/.test(char) || ((i * 7919 + char.codePointAt(0)! * 31) % 97) / 97 >= loss ? char : '·')).join('');
};

const WIDE_PER_NARROW = MAX_AGENT_BUBBLE / 140;
const weightOf = (char: string) => (char.codePointAt(0)! > 0xff ? 1 : WIDE_PER_NARROW);

/** 智能体气泡上限：60 个汉字或 140 个英文字符，混排时按比例折算；优先在句末断开 */
export const clampBubble = (text: string): string => {
  const chars = [...text.trim()];
  let weight = 0;
  const cut = chars.findIndex((char) => {
    weight += weightOf(char);
    return weight > MAX_AGENT_BUBBLE + 1e-6;
  });
  if (cut < 0) return chars.join('');
  const kept = chars.slice(0, cut);
  const stop = kept.findLastIndex((char) => /[。！？!?]/.test(char));
  return stop >= cut / 2 ? kept.slice(0, stop + 1).join('') : `${kept.slice(0, -1).join('')}…`;
};
