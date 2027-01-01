import type { ChunkKey } from '../types/protocol';
import { chunkAt, chunkCenter, PLOT_SIZE } from '../types/world';
import type { Collider } from './layout';
import { plotOf } from './layout';
import { BoundedLruCache, MAX_CHUNK_CACHE_ENTRIES } from './boundedCache';

/** 方块对人的阻挡：身高范围内有方块才撞得上，矮的可以跳上去踩着走 */
const LAYER = PLOT_SIZE * PLOT_SIZE;
const BODY_HEIGHT = 1.7;
/** 陷得比这更深说明方块是后来盖到身上的，而不是走进去的 */
const MAX_SINK_M = 0.3;
const FOOT_RADIUS = 0.3;
const STEP_SLACK_M = 0.05;
const NEIGHBOURS = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const FEET = [[0, 0], [FOOT_RADIUS, 0], [-FOOT_RADIUS, 0], [0, FOOT_RADIUS], [0, -FOOT_RADIUS]] as const;

/** 每块地的格子，逐层存放；由方块系统随世界变化更新 */
const plots = new BoundedLruCache<ChunkKey, Uint8Array>(MAX_CHUNK_CACHE_ENTRIES);
export const setPlotWalls = (key: ChunkKey, cells: Uint8Array | null): void => {
  if (cells) plots.set(key, cells);
  else plots.delete(key);
};

const isInside = (gx: number, gz: number) => gx >= 0 && gx < PLOT_SIZE && gz >= 0 && gz < PLOT_SIZE;
const isSolid = (cells: Uint8Array, gx: number, layer: number, gz: number): boolean =>
  layer >= 0 && isInside(gx, gz) && !!cells[layer * LAYER + gz * PLOT_SIZE + gx];
const isWall = (cells: Uint8Array, gx: number, gz: number, feet: number): boolean => {
  const top = Math.floor(feet + BODY_HEIGHT);
  for (let layer = Math.floor(feet + STEP_SLACK_M); layer <= top; layer += 1) if (isSolid(cells, gx, layer, gz)) return true;
  return false;
};

/** 身边的方块柱（局部坐标）。人被方块盖住时不阻拦，让他能走出来 */
export const wallsNear = (key: ChunkKey, x: number, z: number, feet: number): Collider[] => {
  const cells = plots.get(key);
  if (!cells) return [];
  const plot = plotOf(key);
  const [gx, gz] = [Math.floor(x - plot.x), Math.floor(z - plot.z)];
  if (gx < -1 || gx > PLOT_SIZE || gz < -1 || gz > PLOT_SIZE) return [];
  const depth = Math.min(x - plot.x - gx, plot.x + gx + 1 - x, z - plot.z - gz, plot.z + gz + 1 - z);
  if (isWall(cells, gx, gz, feet) && depth > MAX_SINK_M) return [];
  // 先挡脚下与正对的四面，再挡四角，贴墙走时不会被墙缝勾住
  return NEIGHBOURS.map(([dx, dz]) => [gx + dx, gz + dz] as const)
    .filter(([cx, cz]) => isWall(cells, cx, cz, feet))
    .map(([cx, cz]) => ({ type: 'box', x: plot.x + cx + 0.5, z: plot.z + cz + 0.5, hx: 0.5, hz: 0.5 }));
};

/** All body-height voxel wall columns of a chunk plot, in chunk-local coordinates (for nav-grid sync). */
export const wallCollidersFor = (key: ChunkKey, feet = 0): Collider[] => {
  const cells = plots.get(key);
  if (!cells) return [];
  const plot = plotOf(key);
  const out: Collider[] = [];
  for (let gx = 0; gx < PLOT_SIZE; gx += 1) {
    for (let gz = 0; gz < PLOT_SIZE; gz += 1) {
      if (!isWall(cells, gx, gz, feet)) continue;
      out.push({ type: 'box', x: plot.x + gx + 0.5, z: plot.z + gz + 0.5, hx: 0.5, hz: 0.5, kind: 'voxel_wall', destructible: false });
    }
  }
  return out;
};

const columnAt = (x: number, z: number) => {
  const key = chunkAt({ x, z });
  const cells = plots.get(key);
  if (!cells) return null;
  const [center, plot] = [chunkCenter(key), plotOf(key)];
  const [gx, gz] = [Math.floor(x - center.x - plot.x), Math.floor(z - center.z - plot.z)];
  return isInside(gx, gz) ? { cells, gx, gz } : null;
};

/** 脚下能踩住的高度：不高于双脚的最上面一块方块，没有就是地面 */
export const floorAt = (x: number, z: number, feet: number): number => FEET.reduce((best, [dx, dz]) => {
  const column = columnAt(x + dx, z + dz);
  if (!column) return best;
  for (let top = Math.floor(feet + STEP_SLACK_M); top > best; top -= 1) if (isSolid(column.cells, column.gx, top - 1, column.gz)) return top;
  return best;
}, 0);

export const isHeadBlocked = (x: number, z: number, feet: number): boolean => {
  const column = columnAt(x, z);
  return !!column && isSolid(column.cells, column.gx, Math.floor(feet + BODY_HEIGHT), column.gz);
};
