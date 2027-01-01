/**
 * P0-7：单人倒地逃生出口。
 * 多人救援规则不变（倒地不自动复活）；只有倒地满 60 秒且附近没有可用施救者时，
 * 才允许“撑着爬回广场”：回到出生点，以 25 血起身并掉落一部分背包物品。
 */
export const SOLO_ESCAPE_DOWNED_MS = 60_000;
/** 附近有存活的其他居民/访客时不算“无人可救”。 */
export const SOLO_RESCUER_RADIUS_M = 30;
export const SOLO_ESCAPE_HP = 25;

export interface RescuerCandidate {
  id: string;
  kind?: string;
  vitalState?: string;
  hp?: number;
  pos: { x: number; z: number };
}

export const hasNearbyRescuer = (
  selfId: string | undefined,
  pos: { x: number; z: number },
  others: Iterable<RescuerCandidate>,
  radiusM = SOLO_RESCUER_RADIUS_M,
): boolean => {
  for (const a of others) {
    if (selfId && a.id === selfId) continue;
    // Ambient sprites cannot revive anyone — they must never block the solo exit.
    if (a.kind === 'sprite') continue;
    if (a.vitalState === 'downed' || (typeof a.hp === 'number' && a.hp <= 0)) continue;
    if (Math.hypot(a.pos.x - pos.x, a.pos.z - pos.z) <= radiusM) return true;
  }
  return false;
};

/** 距离可爬回广场还剩多少毫秒（未倒地或计时缺失时返回完整 60 秒）。 */
export const soloEscapeRemainingMs = (
  vitalState: string,
  downedAt: number | null | undefined,
  now = Date.now(),
): number => {
  if (vitalState !== 'downed' || downedAt == null || !Number.isFinite(downedAt)) return SOLO_ESCAPE_DOWNED_MS;
  return Math.max(0, SOLO_ESCAPE_DOWNED_MS - Math.max(0, now - downedAt));
};

/** 是否现在可以“撑着爬回广场”。 */
export const canSoloCrawlHome = (input: {
  vitalState: string;
  downedAt: number | null | undefined;
  rescuersNearby: boolean;
  now?: number;
}): boolean =>
  input.vitalState === 'downed'
  && !input.rescuersNearby
  && soloEscapeRemainingMs(input.vitalState, input.downedAt, input.now ?? Date.now()) <= 0;

/**
 * 背包掉落规则（确定性、可单测）：可堆叠物品（qty >= 2）掉一半（向上取整），
 * 单个物品、物件与媒体档案不掉。
 */
export const soloEscapeDropQty = (qty: number): number =>
  (Number.isFinite(qty) && qty >= 2 ? Math.ceil(qty / 2) : 0);
