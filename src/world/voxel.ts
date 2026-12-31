/**
 * Browser voxel helpers & localized palette.
 * Pure RLE codec is re-exported from `tabtown-core`.
 */
import { t } from '../i18n';
import {
  diffVoxels,
  encodeVoxelDeltaRle,
  packVoxel,
  unpackVoxel,
  VOXEL_CELLS,
  VOXEL_MATERIALS,
  VOXEL_SIZE,
  VoxelDelta,
  voxelIndex,
  type VoxelEntry,
} from '../../packages/core/src/protocol/voxel';

export {
  diffVoxels,
  encodeVoxelDeltaRle,
  packVoxel,
  unpackVoxel,
  VOXEL_CELLS,
  VOXEL_MATERIALS,
  VOXEL_SIZE,
  VoxelDelta,
  voxelIndex,
  type VoxelEntry,
};

export interface VoxelMaterial { name: string; color: string; emissive?: string; opacity?: number }
export const VOXEL_PALETTE: readonly VoxelMaterial[] = [
  { name: t('空气'), color: '#000000', opacity: 0 },
  { name: t('木板'), color: '#b98a52' },
  { name: t('原木'), color: '#7a5230' },
  { name: t('石砖'), color: '#8d9299' },
  { name: t('红砖'), color: '#b0563f' },
  { name: t('白墙'), color: '#f2ead8' },
  { name: t('青瓦'), color: '#4f6d7a' },
  { name: t('草皮'), color: '#6d9a4f' },
  { name: t('泥土'), color: '#8a6642' },
  { name: t('沙'), color: '#e3cf9e' },
  { name: t('玻璃'), color: '#a8d8dc', opacity: 0.45 },
  { name: t('灯芯'), color: '#ffd98a', emissive: '#ffb84d' },
  { name: t('陶土'), color: '#c8553d' },
  { name: t('竹'), color: '#a9b86b' },
  { name: t('深岩'), color: '#4a4f57' },
  { name: t('雪'), color: '#f7fafc' },
];

const NEIGHBOURS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
];

export const visibleVoxels = (cells: Uint8Array): VoxelEntry[] => {
  if (cells.length !== VOXEL_CELLS) throw new RangeError('区块数组须为 4096 字节');
  const solidAt = (x: number, y: number, z: number): boolean =>
    x >= 0 && x < VOXEL_SIZE && y >= 0 && y < VOXEL_SIZE && z >= 0 && z < VOXEL_SIZE
    && cells[voxelIndex(x, y, z)] !== 0 && cells[voxelIndex(x, y, z)]! < VOXEL_MATERIALS;
  const out: VoxelEntry[] = [];
  for (let y = 0; y < VOXEL_SIZE; y += 1) {
    for (let z = 0; z < VOXEL_SIZE; z += 1) {
      for (let x = 0; x < VOXEL_SIZE; x += 1) {
        const material = cells[voxelIndex(x, y, z)]!;
        if (!material || material >= VOXEL_MATERIALS) continue;
        if (NEIGHBOURS.every(([dx, dy, dz]) => solidAt(x + dx, y + dy, z + dz))) continue;
        out.push({ x, y, z, material });
      }
    }
  }
  return out;
};

export const groupVoxelsByMaterial = (entries: readonly VoxelEntry[]): { material: number; entries: VoxelEntry[] }[] => {
  const groups = new Map<number, VoxelEntry[]>();
  for (const entry of entries) {
    const group = groups.get(entry.material);
    if (group) group.push(entry);
    else groups.set(entry.material, [entry]);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([material, list]) => ({ material, entries: list }));
};
