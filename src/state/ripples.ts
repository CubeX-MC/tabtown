/** 记忆重现光波：非响应式事件列表，由 MemoryRipple 每帧读取 */
export interface Ripple {
  x: number;
  z: number;
  at: number;
  /** 考古捷报与仪式竣工使用加粗的金色光波 */
  isGolden: boolean;
}
export const RIPPLE_LIFETIME_MS = 3_200;
const MAX_RIPPLES = 4;
export const ripples: { list: readonly Ripple[] } = { list: [] };
export const pushRipple = (x: number, z: number, { isGolden = false, now = Date.now() } = {}): void => {
  ripples.list = [...ripples.list.filter((r) => now - r.at < RIPPLE_LIFETIME_MS), { x, z, at: now, isGolden }].slice(-MAX_RIPPLES);
};
