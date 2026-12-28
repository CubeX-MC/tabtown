/** 复原动画等一次性特效：非响应式，由渲染层每帧读取 */
export interface Restoring {
  id: string;
  x: number;
  z: number;
  at: number;
}
export const RESTORE_FX_MS = 1_800;
const MAX_FX = 8;

export const restorations: { list: readonly Restoring[] } = { list: [] };
export const pushRestoration = (id: string, x: number, z: number, now = Date.now()): void => {
  if (restorations.list.some((r) => r.id === id && now - r.at < RESTORE_FX_MS)) return; // 事件与 CRDT 先后抵达，只播一次
  restorations.list = [...restorations.list.filter((r) => now - r.at < RESTORE_FX_MS), { id, x, z, at: now }].slice(-MAX_FX);
};

/** 各蓝图法阵的实时进度，由共鸣逻辑写入、渲染层读取 */
export interface RitualView {
  present: readonly string[];
  /** 0–1：站满人数后的 5 秒倒计时 */
  progress: number;
}
export const ritualViews: { map: ReadonlyMap<string, RitualView> } = { map: new Map() };

/** 钟声：最近一次敲响的时间，驱动钟体摆动 */
export const bell = { rungAt: 0 };
