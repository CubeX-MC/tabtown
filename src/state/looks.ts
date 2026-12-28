/**
 * 按 MBTI 选外观。类型编进 avatarSeed 这一个整数里，同步量与原来完全一样；
 * 旧的随机种子仍按原先的随机外观显示。
 */
export const MBTI = [
  'INTJ', 'INTP', 'ENTJ', 'ENTP', 'INFJ', 'INFP', 'ENFJ', 'ENFP',
  'ISTJ', 'ISFJ', 'ESTJ', 'ESFJ', 'ISTP', 'ISFP', 'ESTP', 'ESFP',
] as const;
export type Mbti = (typeof MBTI)[number];

const LOOK_BASE = 10_000_000;
export const LOOK_VARIATIONS = 1_000_000;

export interface Look {
  type: Mbti;
  /** 同一类型里的肤色与发色变化 */
  variation: number;
}
export const lookSeed = (type: Mbti, variation: number): number =>
  LOOK_BASE + MBTI.indexOf(type) * LOOK_VARIATIONS + (Math.abs(Math.trunc(variation)) % LOOK_VARIATIONS);
export const lookOf = (seed: number): Look | null => {
  const offset = seed - LOOK_BASE;
  const type = MBTI[Math.floor(offset / LOOK_VARIATIONS)];
  return offset >= 0 && type ? { type, variation: offset % LOOK_VARIATIONS } : null;
};
