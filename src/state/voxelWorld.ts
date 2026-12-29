import type { ChunkKey, PeerId } from '../types/protocol';
import {
  generateSeedVoxels,
  mergeSeedAndOverrides,
  unpackVoxelIndexKey,
  type VoxelMatId,
} from '../../packages/core/src/protocol/voxels';
import {
  AIR_PRIMITIVE,
  vox3Key,
  voxelMatToPrimitive,
  type PrimitiveValue,
} from '../../packages/core/src/protocol/primitives';
import { generateSeedPrimitiveGrid } from '../../packages/core/src/world/seedWorld';
import type { PlaceNameEntry, VoxelClusterSummary } from '../../packages/core/src/world/clusters';

/**
 * Mutable runtime cache for full-chunk v2.5 voxels AND v3 pure-geometric primitives
 * (64×64×32, y ∈ [-4, 27]). Kept outside React/Zustand objects so dirty sub-chunks
 * rebuild at 60 FPS without cloning thousands of records into store state.
 */
const seedCache = new Map<ChunkKey, Map<number, VoxelMatId>>();
const overridesCache = new Map<ChunkKey, Map<number, VoxelMatId>>();
const mergedCache = new Map<ChunkKey, Map<number, VoxelMatId>>();

const primSeedCache = new Map<ChunkKey, Map<number, PrimitiveValue>>();
const primOverridesCache = new Map<ChunkKey, Map<number, PrimitiveValue>>();
const primMergedCache = new Map<ChunkKey, Map<number, PrimitiveValue>>();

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

export const seedPrimitivesOf = (chunk: ChunkKey): Map<number, PrimitiveValue> => {
  let s = primSeedCache.get(chunk);
  if (!s) {
    s = generateSeedPrimitiveGrid(chunk);
    primSeedCache.set(chunk, s);
  }
  return s;
};

const rebuildPrimMerged = (chunk: ChunkKey) => {
  const out = new Map<number, PrimitiveValue>(seedPrimitivesOf(chunk));
  // Layer legacy v2.5 overrides first (so magic=1 edits apply to starter cottages seamlessly!)
  const leg = overridesCache.get(chunk);
  if (leg) {
    for (const [k, mat] of leg) {
      const { x, y, z } = unpackVoxelIndexKey(k);
      if (mat === 0) out.delete(vox3Key(x, y, z));
      else out.set(vox3Key(x, y, z), voxelMatToPrimitive(mat));
    }
  }
  // Layer v3 geometric primitive overrides on top (magic=2)
  const pOv = primOverridesCache.get(chunk);
  if (pOv) {
    for (const [k, val] of pOv) {
      if (val.shape === 0) out.delete(k);
      else out.set(k, val);
    }
  }
  primMergedCache.set(chunk, out);
  return out;
};

export const setChunkVoxelOverrides = (chunk: ChunkKey, overrides: Map<number, VoxelMatId>): void => {
  overridesCache.set(chunk, overrides);
  mergedCache.set(chunk, mergeSeedAndOverrides(seedVoxelsOf(chunk), overrides));
  rebuildPrimMerged(chunk);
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

export const primitiveOverridesOf = (chunk: ChunkKey): Map<number, PrimitiveValue> => {
  let o = primOverridesCache.get(chunk);
  if (!o) {
    o = new Map();
    primOverridesCache.set(chunk, o);
  }
  return o;
};

export const setChunkPrimitiveOverrides = (chunk: ChunkKey, overrides: Map<number, PrimitiveValue>): void => {
  primOverridesCache.set(chunk, overrides);
  rebuildPrimMerged(chunk);
};

export const mergedPrimitiveGridOf = (chunk: ChunkKey): Map<number, PrimitiveValue> => {
  let m = primMergedCache.get(chunk);
  if (!m) m = rebuildPrimMerged(chunk);
  return m;
};

export const setPrimitiveAtLocal = (chunk: ChunkKey, x: number, y: number, z: number, value: PrimitiveValue): void => {
  const ov = primitiveOverridesOf(chunk);
  const k = vox3Key(x, y, z);
  const base = seedPrimitivesOf(chunk).get(k) ?? AIR_PRIMITIVE;
  if (
    base.shape === value.shape &&
    base.rot === value.rot &&
    base.color === value.color &&
    base.finish === value.finish &&
    base.flags === value.flags
  ) {
    ov.delete(k);
  } else {
    ov.set(k, value);
  }
  rebuildPrimMerged(chunk);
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
