import type { ChunkKey, PlacedProp } from '../types/protocol';
import { chunkCenter } from '../types/world';
import { layoutOf } from '../world/layout';
import { findRoute, isClear } from '../world/route';
import { t } from '../i18n';

/** 主人离开而又没有模型：找个地方坐下，老老实实地等他回来 */
interface Spot {
  x: number;
  z: number;
}
export interface Seat extends Spot {
  rotY: number;
}

const BENCH_RANGE_M = 25;
const SEAT_TAKEN_M = 1;
const EDGE_INSET_M = 1.6;
const EDGE_SLOTS = 16;

const dist = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);

/** 最近的空长椅；没有就到广场边上面朝中心坐下；都走不过去就原地坐 */
export const seatFor = (from: Spot & { rotY?: number }, benches: readonly PlacedProp[], taken: readonly Spot[], chunk: ChunkKey): Seat => {
  const isFree = (s: Spot) => taken.every((t) => dist(t, s) > SEAT_TAKEN_M);
  const center = chunkCenter(chunk);
  const radius = layoutOf(chunk).plazaRadius - EDGE_INSET_M;
  const onBenches: Seat[] = benches.map((b) => ({ x: b.pos.x, z: b.pos.z, rotY: b.rotY })).filter((s) => dist(s, from) < BENCH_RANGE_M);
  const onEdge: Seat[] = Array.from({ length: EDGE_SLOTS }, (_, i) => (i / EDGE_SLOTS) * Math.PI * 2)
    .map((angle) => ({ x: center.x + Math.sin(angle) * radius, z: center.z + Math.cos(angle) * radius, rotY: angle + Math.PI }));
  for (const seats of [onBenches, onEdge]) {
    const [best] = seats.filter((s) => isFree(s) && isClear(s.x, s.z)).sort((a, b) => dist(a, from) - dist(b, from));
    if (best && findRoute(from, best)) return best;
  }
  return { x: from.x, z: from.z, rotY: from.rotY ?? 0 };
};

const MINUTE_MS = 60_000;
/** 头顶的休息标记：明白地告诉别人这位朋友暂时不在 */
export const restLabel = (since: number, now: number): string => {
  const minutes = Math.floor(Math.max(0, now - since) / MINUTE_MS);
  if (minutes < 1) return t('💤 刚离开');
  return minutes < 60 ? t('💤 离开 {0} 分', minutes) : t('💤 离开 {0} 小时', Math.floor(minutes / 60));
};
