import type { ChunkKey } from '../types/protocol';
import { chunkAt, chunkCenter, PLOT_SIZE } from '../types/world';
import { isVoxelCoordInChunk, VOXEL_CHUNK_H, VOXEL_CHUNK_W, voxelIndexKey } from '../../packages/core/src/protocol/voxels';
import { isSolidMat } from '../../packages/core/src/world/clusters';
import { mergedVoxelGridOf } from '../state/voxelWorld';
import type { Collider } from './layout';
import { plotOf } from './layout';

/** 方块对人的阻挡：身高范围内有方块才撞得上，1 格高可自动迈上，梯子可攀爬 */
const LAYER = PLOT_SIZE * PLOT_SIZE;
const BODY_HEIGHT = 1.7;
/** 陷得比这更深说明方块是后来盖到身上的，而不是走进去的 */
const MAX_SINK_M = 0.3;
const FOOT_RADIUS = 0.3;
const STEP_SLACK_M = 0.05;
const STEP_HEIGHT_M = 1.05;
const LADDER_MAT = 10;
const HALF_VOXEL_W = VOXEL_CHUNK_W / 2;
const NEIGHBOURS = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const FEET = [[0, 0], [FOOT_RADIUS, 0], [-FOOT_RADIUS, 0], [0, FOOT_RADIUS], [0, -FOOT_RADIUS]] as const;

/** 每块地的格子，逐层存放；由方块系统随世界变化更新 */
const plots = new Map<ChunkKey, Uint8Array>();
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

const voxelSolidAt = (grid: ReadonlyMap<number, number>, lx: number, ly: number, lz: number): boolean =>
  isVoxelCoordInChunk(lx, ly, lz) && isSolidMat((grid.get(voxelIndexKey(lx, ly, lz)) ?? 0) as never);

const isVoxelWall = (grid: ReadonlyMap<number, number>, lx: number, lz: number, feet: number): boolean => {
  const top = Math.floor(feet + BODY_HEIGHT);
  for (let layer = Math.floor(feet + STEP_HEIGHT_M); layer <= top; layer += 1) {
    if (voxelSolidAt(grid, lx, layer, lz)) return true;
  }
  return false;
};

/** 身边的方块柱（局部坐标，兼容旧地块与全区块体素）。人被方块盖住时不阻拦，让他能走出来 */
export const wallsNear = (key: ChunkKey, x: number, z: number, feet: number): Collider[] => {
  const out: Collider[] = [];
  const cells = plots.get(key);
  if (cells) {
    const plot = plotOf(key);
    const [gx, gz] = [Math.floor(x - plot.x), Math.floor(z - plot.z)];
    if (gx >= -1 && gx <= PLOT_SIZE && gz >= -1 && gz <= PLOT_SIZE) {
      const depth = Math.min(x - plot.x - gx, plot.x + gx + 1 - x, z - plot.z - gz, plot.z + gz + 1 - z);
      if (!(isWall(cells, gx, gz, feet) && depth > MAX_SINK_M)) {
        for (const [dx, dz] of NEIGHBOURS) {
          const [cx, cz] = [gx + dx, gz + dz];
          if (isWall(cells, cx, cz, feet)) out.push({ type: 'box', x: plot.x + cx + 0.5, z: plot.z + cz + 0.5, hx: 0.5, hz: 0.5 });
        }
      }
    }
  }
  const grid = mergedVoxelGridOf(key);
  if (grid.size > 0) {
    const [lx, lz] = [Math.floor(x + HALF_VOXEL_W), Math.floor(z + HALF_VOXEL_W)];
    if (lx >= -1 && lx <= VOXEL_CHUNK_W && lz >= -1 && lz <= VOXEL_CHUNK_W) {
      const relX = x + HALF_VOXEL_W - lx;
      const relZ = z + HALF_VOXEL_W - lz;
      const depth = Math.min(relX, 1 - relX, relZ, 1 - relZ);
      if (!(isVoxelWall(grid, lx, lz, feet) && depth > MAX_SINK_M)) {
        for (const [dx, dz] of NEIGHBOURS) {
          const [cx, cz] = [lx + dx, lz + dz];
          if (isVoxelWall(grid, cx, cz, feet)) {
            out.push({ type: 'box', x: cx - HALF_VOXEL_W + 0.5, z: cz - HALF_VOXEL_W + 0.5, hx: 0.5, hz: 0.5 });
          }
        }
      }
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

const voxelColumnAt = (x: number, z: number) => {
  const key = chunkAt({ x, z });
  const grid = mergedVoxelGridOf(key);
  if (grid.size === 0) return null;
  const center = chunkCenter(key);
  const lx = Math.floor(x - center.x + HALF_VOXEL_W);
  const lz = Math.floor(z - center.z + HALF_VOXEL_W);
  return lx >= 0 && lx < VOXEL_CHUNK_W && lz >= 0 && lz < VOXEL_CHUNK_W ? { grid, lx, lz } : null;
};

/** 脚下能踩住的高度：支持 1 格高自动迈步（Δy <= 1.05）及屋顶/二层平台落脚 */
export const floorAt = (x: number, z: number, feet: number): number => FEET.reduce((best, [dx, dz]) => {
  let height = best;
  const column = columnAt(x + dx, z + dz);
  if (column) {
    for (let top = Math.floor(feet + STEP_SLACK_M); top > height; top -= 1) {
      if (isSolid(column.cells, column.gx, top - 1, column.gz)) { height = top; break; }
    }
  }
  const vcol = voxelColumnAt(x + dx, z + dz);
  if (vcol) {
    const maxTop = Math.min(VOXEL_CHUNK_H, Math.floor(feet + STEP_HEIGHT_M));
    for (let top = maxTop; top > height; top -= 1) {
      if (voxelSolidAt(vcol.grid, vcol.lx, top - 1, vcol.lz)) { height = top; break; }
    }
  }
  return height;
}, 0);

export const isHeadBlocked = (x: number, z: number, feet: number): boolean => {
  const headLayer = Math.floor(feet + BODY_HEIGHT);
  const column = columnAt(x, z);
  if (column && isSolid(column.cells, column.gx, headLayer, column.gz)) return true;
  const vcol = voxelColumnAt(x, z);
  return !!vcol && voxelSolidAt(vcol.grid, vcol.lx, headLayer, vcol.lz);
};

/** 身体是否紧贴可攀爬的梯子体素（ladder_rung, mat === 10） */
export const isOnLadder = (x: number, z: number, feet: number): boolean => {
  const vcol = voxelColumnAt(x, z);
  if (!vcol) return false;
  const lowY = Math.max(0, Math.min(VOXEL_CHUNK_H - 1, Math.floor(feet + 0.1)));
  const highY = Math.max(0, Math.min(VOXEL_CHUNK_H - 1, Math.floor(feet + 0.9)));
  return vcol.grid.get(voxelIndexKey(vcol.lx, lowY, vcol.lz)) === LADDER_MAT
    || vcol.grid.get(voxelIndexKey(vcol.lx, highY, vcol.lz)) === LADDER_MAT;
};
