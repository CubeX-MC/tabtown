import type * as THREE from 'three';
import { EMPTY_PLOT } from '../app/mason';
import { plotOriginOf } from '../state/voxelSync';
import { useTownStore } from '../state/useTownStore';
import type { ChunkKey } from '../types/protocol';
import { pickVoxel, type GridCell, type VoxelHit } from './voxelPick';

export interface PlotHit {
  chunk: ChunkKey;
  hit: VoxelHit;
}

/** 把世界坐标的视线换算到某块地的局部坐标 */
export const rayInPlot = (chunk: ChunkKey, { origin, direction }: THREE.Ray): [GridCell, GridCell] => {
  const corner = plotOriginOf(chunk);
  return [{ x: origin.x - corner.x, y: origin.y, z: origin.z - corner.z }, direction];
};

/** 视线最先碰到的地块格子；视野内至多九块地 */
export const pickPlot = (ray: THREE.Ray): PlotHit | null => {
  const { window, plots } = useTownStore.getState();
  let best: (PlotHit & { depth: number }) | null = null;
  for (const chunk of window) {
    const [origin, dir] = rayInPlot(chunk, ray);
    const hit = pickVoxel((plots[chunk] ?? EMPTY_PLOT).cells, origin, dir);
    const cell = hit?.solid ?? hit?.empty;
    if (!hit || !cell) continue;
    const depth = Math.hypot(cell.x + 0.5 - origin.x, cell.y + 0.5 - origin.y, cell.z + 0.5 - origin.z);
    if (!best || depth < best.depth) best = { chunk, hit, depth };
  }
  return best;
};
