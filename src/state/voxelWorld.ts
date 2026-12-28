import type { ChunkKey, PeerId } from '../types/protocol';
import {
  generateSeedVoxels,
  mergeSeedAndOverrides,
  type VoxelMatId,
} from '../../packages/core/src/protocol/voxels';
import type { PlaceNameEntry, VoxelClusterSummary } from '../../packages/core/src/world/clusters';

/**
 * Mutable runtime cache for full-chunk 64×64×16 voxels & deictic place names.
 * Kept outside Zustand reactive objects so dirty sub-chunks rebuild fast at 60 FPS
 * without cloning thousands of voxel entries into React state.
 */
const seedCache = new Map<ChunkKey, Map<number, VoxelMatId>>();
const overridesCache = new Map<ChunkKey, Map<number, VoxelMatId>>();
const mergedCache = new Map<ChunkKey, Map<number, VoxelMatId>>();
const placeNamesCache = new Map<ChunkKey, Map<string, PlaceNameEntry[]>>();
const clusterCache = new Map<ChunkKey, VoxelClusterSummary[]>();

export const seedVoxelsOf = (chunk: ChunkKey): Map<number, VoxelMatId> => {
  let s = seedCache.get(chunk);
  if (!s) {
    s = generateSeedVoxels(chunk);
    seedCache.set(chunk, s);
  }
  return s;
};

export const setChunkVoxelOverrides = (chunk: ChunkKey, overrides: Map<number, VoxelMatId>): void => {
  overridesCache.set(chunk, overrides);
  mergedCache.set(chunk, mergeSeedAndOverrides(seedVoxelsOf(chunk), overrides));
};

export const voxelOverridesOf = (chunk: ChunkKey): Map<number, VoxelMatId> => {
  let o = overridesCache.get(chunk);
  if (!o) {
    o = new Map();
    overridesCache.set(chunk, o);
  }
  return o;
};

export const mergedVoxelGridOf = (chunk: ChunkKey): Map<number, VoxelMatId> => {
  let m = mergedCache.get(chunk);
  if (!m) {
    m = mergeSeedAndOverrides(seedVoxelsOf(chunk), voxelOverridesOf(chunk));
    mergedCache.set(chunk, m);
  }
  return m;
};

export const setChunkPlaceNames = (chunk: ChunkKey, byCluster: Map<string, PlaceNameEntry[]>): void => {
  placeNamesCache.set(chunk, byCluster);
};

export const placeNamesOf = (chunk: ChunkKey): Map<string, PlaceNameEntry[]> => {
  let m = placeNamesCache.get(chunk);
  if (!m) {
    m = new Map();
    placeNamesCache.set(chunk, m);
  }
  return m;
};

export const setChunkClusters = (chunk: ChunkKey, clusters: VoxelClusterSummary[]): void => {
  clusterCache.set(chunk, clusters);
};

export const clustersOf = (chunk: ChunkKey): VoxelClusterSummary[] =>
  clusterCache.get(chunk) ?? [];

export const upsertLocalVoxelBuilder = (
  _chunk: ChunkKey,
  _key: number,
  _peerId: PeerId,
): void => {
  // Placeholder hook for local builder tracking
};
