/** 确定性随机：同一种子在所有客户端产生完全相同的小镇，地形无需经网络传输。 */
export type Rng = () => number;

export const mulberry32 = (seed: number): Rng => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const hashSeed = (...parts: number[]): number =>
  parts.reduce((h, p) => Math.imul(h ^ (p | 0), 16777619) >>> 0, 2166136261);

export const between = (rng: Rng, min: number, max: number): number => min + rng() * (max - min);

export const choose = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length)]!;
