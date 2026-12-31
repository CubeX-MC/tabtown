import { HEARING_LIMIT, MAX_AGENT_BUBBLE, PROXIMITY_RADIUS } from './world.js';

/** Pure proximity voice attenuation, deterministic garbling, and bubble clamping. Zero DOM / zero Node. */
export const clarityAt = (dist: number): number =>
  Math.min(1, Math.max(0, (HEARING_LIMIT - dist) / (HEARING_LIMIT - PROXIMITY_RADIUS)));

const CLARITY_STEPS = 3;
export const clarityStep = (clarity: number): number => Math.ceil(clarity * CLARITY_STEPS) / CLARITY_STEPS;

const MAX_LOSS = 0.45;
export const garble = (text: string, clarity: number): string => {
  if (clarity >= 1) return text;
  const loss = (1 - clarity) * MAX_LOSS;
  return [...text]
    .map((char, i) => (/\s/.test(char) || ((i * 7919 + char.codePointAt(0)! * 31) % 97) / 97 >= loss ? char : '·'))
    .join('');
};

const WIDE_PER_NARROW = MAX_AGENT_BUBBLE / 140;
const weightOf = (char: string) => (char.codePointAt(0)! > 0xff ? 1 : WIDE_PER_NARROW);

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
