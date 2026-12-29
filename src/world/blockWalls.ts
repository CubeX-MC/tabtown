import type { ChunkKey } from '../types/protocol';
import { chunkAt, chunkCenter, PLOT_SIZE } from '../types/world';
import { isVoxelCoordInChunk, VOXEL_CHUNK_H, VOXEL_CHUNK_W, voxelIndexKey } from '../../packages/core/src/protocol/voxels';
import {
  isPrimCoordInChunk,
  isSolidShape,
  primitiveTopFraction,
  TERRAIN_Y_MAX,
  TERRAIN_Y_MIN,
  vox3Key,
  type PrimitiveValue,
} from '../../packages/core/src/protocol/primitives';
import { isSolidMat } from '../../packages/core/src/world/clusters';
import { mergedPrimitiveGridOf, mergedVoxelGridOf } from '../state/voxelWorld';
import type { Collider } from './layout';
import { plotOf } from './layout';

/**
 * Multi-level pure-geometric voxel collision & terrain support:
 * - Solid cubes/cylinders/arches block horizontally when >= 2 high (1-high auto steps up!).
 * - Wedge ramps & stairs interpolate continuous surface height via `primitiveTopFraction`.
 * - Water blocks (`shape === 15`) are passable & buoyant (`isInWater`).
 * - Ladder rungs (`shape === 12`) allow vertical climbing (`isOnLadder`).
 */
const LAYER = PLOT_SIZE * PLOT_SIZE;
const BODY_HEIGHT = 1.7;
const MAX_SINK_M = 0.3;
const FOOT_RADIUS = 0.3;
const STEP_SLACK_M = 0.05;
const STEP_HEIGHT_M = 1.05;
const HALF_VOXEL_W = VOXEL_CHUNK_W / 2;
const NEIGHBOURS = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const FEET = [[0, 0], [FOOT_RADIUS, 0], [-FOOT_RADIUS, 0], [0, FOOT_RADIUS], [0, -FOOT_RADIUS]] as const;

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

const primAt = (grid: ReadonlyMap<number, PrimitiveValue>, lx: number, ly: number, lz: number): PrimitiveValue | undefined =>
  isPrimCoordInChunk(lx, ly, lz) ? grid.get(vox3Key(lx, ly, lz)) : undefined;

const primBlocksHorizontally = (v: PrimitiveValue | undefined): boolean =>
  !!v && isSolidShape(v.shape) && v.shape !== 2 && v.shape !== 3 && v.shape !== 10; // slabs/wedges/stairs step smoothly!

const isPrimWall = (grid: ReadonlyMap<number, PrimitiveValue>, lx: number, lz: number, feet: number): boolean => {
  const top = Math.floor(feet + BODY_HEIGHT);
  for (let layer = Math.floor(feet + STEP_HEIGHT_M); layer <= top; layer += 1) {
    if (primBlocksHorizontally(primAt(grid, lx, layer, lz))) return true;
  }
  return false;
};

const isVoxelWall = (grid: ReadonlyMap<number, number>, lx: number, lz: number, feet: number): boolean => {
  const top = Math.floor(feet + BODY_HEIGHT);
  for (let layer = Math.floor(feet + STEP_HEIGHT_M); layer <= top; layer += 1) {
    if (voxelSolidAt(grid, lx, layer, lz)) return true;
  }
  return false;
};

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
  const vgrid = mergedVoxelGridOf(key);
  const pgrid = mergedPrimitiveGridOf(key);
  if (vgrid.size > 0 || pgrid.size > 0) {
    const [lx, lz] = [Math.floor(x + HALF_VOXEL_W), Math.floor(z + HALF_VOXEL_W)];
    if (lx >= -1 && lx <= VOXEL_CHUNK_W && lz >= -1 && lz <= VOXEL_CHUNK_W) {
      const relX = x + HALF_VOXEL_W - lx;
      const relZ = z + HALF_VOXEL_W - lz;
      const depth = Math.min(relX, 1 - relX, relZ, 1 - relZ);
      const insideBlock = isVoxelWall(vgrid, lx, lz, feet) || isPrimWall(pgrid, lx, lz, feet);
      if (!(insideBlock && depth > MAX_SINK_M)) {
        for (const [dx, dz] of NEIGHBOURS) {
          const [cx, cz] = [lx + dx, lz + dz];
          if (isVoxelWall(vgrid, cx, cz, feet) || isPrimWall(pgrid, cx, cz, feet)) {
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

const primColumnAt = (x: number, z: number) => {
  const key = chunkAt({ x, z });
  const pgrid = mergedPrimitiveGridOf(key);
  const vgrid = mergedVoxelGridOf(key);
  const center = chunkCenter(key);
  const rx = x - center.x + HALF_VOXEL_W;
  const rz = z - center.z + HALF_VOXEL_W;
  const lx = Math.floor(rx);
  const lz = Math.floor(rz);
  if (lx < 0 || lx >= VOXEL_CHUNK_W || lz < 0 || lz >= VOXEL_CHUNK_W) return null;
  return { pgrid, vgrid, lx, lz, fx: rx - lx, fz: rz - lz };
};

/** Continuous floor height supporting flat blocks, wedge ramps, stairs, slabs, and dug pits (y >= -2). */
export const floorAt = (x: number, z: number, feet: number): number => FEET.reduce((best, [dx, dz]) => {
  let height = best;
  const column = columnAt(x + dx, z + dz);
  if (column) {
    for (let top = Math.floor(feet + STEP_SLACK_M); top > height; top -= 1) {
      if (isSolid(column.cells, column.gx, top - 1, column.gz)) { height = top; break; }
    }
  }
  const pcol = primColumnAt(x + dx, z + dz);
  if (pcol) {
    const maxY = Math.min(TERRAIN_Y_MAX, Math.floor(feet + STEP_HEIGHT_M - 0.05));
    for (let y = maxY; y >= TERRAIN_Y_MIN; y -= 1) {
      const pv = pcol.pgrid.get(vox3Key(pcol.lx, y, pcol.lz));
      if (pv && isSolidShape(pv.shape)) {
        const surf = y + primitiveTopFraction(pv, pcol.fx, pcol.fz);
        if (surf <= feet + STEP_HEIGHT_M && surf > height) { height = surf; break; }
      }
      if (y >= 0 && y < VOXEL_CHUNK_H && voxelSolidAt(pcol.vgrid, pcol.lx, y, pcol.lz)) {
        const surf = y + 1;
        if (surf <= feet + STEP_HEIGHT_M && surf > height) { height = surf; break; }
      }
    }
  }
  return height;
}, TERRAIN_Y_MIN);

export const isHeadBlocked = (x: number, z: number, feet: number): boolean => {
  const headLayer = Math.floor(feet + BODY_HEIGHT);
  const column = columnAt(x, z);
  if (column && isSolid(column.cells, column.gx, headLayer, column.gz)) return true;
  const pcol = primColumnAt(x, z);
  if (!pcol) return false;
  if (headLayer >= 0 && headLayer < VOXEL_CHUNK_H && voxelSolidAt(pcol.vgrid, pcol.lx, headLayer, pcol.lz)) return true;
  const pv = primAt(pcol.pgrid, pcol.lx, headLayer, pcol.lz);
  return !!pv && isSolidShape(pv.shape);
};

export const isOnLadder = (x: number, z: number, feet: number): boolean => {
  const pcol = primColumnAt(x, z);
  if (!pcol) return false;
  const lowY = Math.max(0, Math.min(VOXEL_CHUNK_H - 1, Math.floor(feet + 0.1)));
  const highY = Math.max(0, Math.min(VOXEL_CHUNK_H - 1, Math.floor(feet + 0.9)));
  return pcol.vgrid.get(voxelIndexKey(pcol.lx, lowY, pcol.lz)) === 10
    || pcol.vgrid.get(voxelIndexKey(pcol.lx, highY, pcol.lz)) === 10
    || primAt(pcol.pgrid, pcol.lx, lowY, pcol.lz)?.shape === 12
    || primAt(pcol.pgrid, pcol.lx, highY, pcol.lz)?.shape === 12;
};

/** Whether the actor's body sits inside a liquid water block (buoyancy physics). */
export const isInWater = (x: number, z: number, feet: number): boolean => {
  const pcol = primColumnAt(x, z);
  if (!pcol) return false;
  const sampleY = Math.max(TERRAIN_Y_MIN, Math.min(TERRAIN_Y_MAX, Math.floor(feet + 0.25)));
  return primAt(pcol.pgrid, pcol.lx, sampleY, pcol.lz)?.shape === 15;
};
