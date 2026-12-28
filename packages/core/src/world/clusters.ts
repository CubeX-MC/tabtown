import type { ChunkKey, PeerId } from '../adapters/index.js';
import { escapeUntrustedWorldText, UNTRUSTED_WITNESS_CAP } from '../protocol/v2_1.js';
import {
  isVoxelCoordInChunk,
  unpackVoxelIndexKey,
  VOXEL_CHUNK_H,
  VOXEL_CHUNK_W,
  VOXEL_MATERIALS,
  voxelIndexKey,
  type LocalVoxelCoord,
  type VoxelMatId,
} from '../protocol/voxels.js';

/**
 * TabTown v2.5: Sparse 6-Connectivity Voxel Clustering (CCL),
 * High-SNR Deictic Place Naming (WoT-weighted with anti-Sybil cap),
 * and Local Multi-Level Navigation Graph (|Δy| <= 1 + ladder_rung).
 * Strictly zero-DOM.
 */

export const MIN_CLUSTER_VOXELS = 8;
export const MAX_PLACE_NAME_LEN = 28;
export const MAX_PLACE_NAMES_PER_CLUSTER = 16;

export interface PlaceNameEntry {
  peerId: PeerId;
  label: string;
  ts: number;
}

export interface SubjectiveNameScore {
  label: string;
  weight: number;
  count: number;
}

export interface VoxelClusterSummary {
  clusterId: string;
  bounds: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number };
  voxelCount: number;
  footprint: { width: number; depth: number; height: number };
  enclosureRatio: number;
  hasRoof: boolean;
  openings: string[];
  materialMix: Record<string, number>;
  recentBuilders: PeerId[];
  insideContainerIds: string[];
  insideArtifactIds: string[];
  subjectiveNames: SubjectiveNameScore[];
}

class UnionFind {
  private parent: Int32Array;
  private rank: Uint8Array;
  constructor(n: number) {
    this.parent = new Int32Array(n);
    this.rank = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) this.parent[i] = i;
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]!]!;
      x = this.parent[x]!;
    }
    return x;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (this.rank[ra]! < this.rank[rb]!) this.parent[ra] = rb;
    else if (this.rank[ra]! > this.rank[rb]!) this.parent[rb] = ra;
    else {
      this.parent[rb] = ra;
      this.rank[ra] = this.rank[ra]! + 1;
    }
  }
}

export const computeSubjectiveNames = (
  entries: readonly PlaceNameEntry[],
  trustWeightOf: (peerId: PeerId) => number = () => 0,
): SubjectiveNameScore[] => {
  const byLabel = new Map<string, { weight: number; count: number; latest: number }>();
  let untrustedTotal = 0;

  // Deduplicate keeping each peerId's latest label
  const latestByPeer = new Map<PeerId, PlaceNameEntry>();
  for (const e of entries) {
    const prev = latestByPeer.get(e.peerId);
    if (!prev || e.ts >= prev.ts) latestByPeer.set(e.peerId, e);
  }

  for (const e of latestByPeer.values()) {
    const clean = escapeUntrustedWorldText(e.label, MAX_PLACE_NAME_LEN).trim();
    if (!clean) continue;
    const rawW = trustWeightOf(e.peerId);
    let w: number;
    if (rawW > 0) {
      w = Math.min(1, rawW);
    } else {
      // Anti-Sybil: all untrusted names combined capped at UNTRUSTED_WITNESS_CAP
      const avail = Math.max(0, UNTRUSTED_WITNESS_CAP - untrustedTotal);
      w = Math.min(0.15, avail);
      untrustedTotal += w;
    }
    const cur = byLabel.get(clean) ?? { weight: 0, count: 0, latest: 0 };
    cur.weight += w;
    cur.count += 1;
    cur.latest = Math.max(cur.latest, e.ts);
    byLabel.set(clean, cur);
  }

  return [...byLabel.entries()]
    .map(([label, v]) => ({ label, weight: Math.round(v.weight * 1000) / 1000, count: v.count, latest: v.latest }))
    .sort((a, b) => b.weight - a.weight || b.count - a.count || b.latest - a.latest)
    .map(({ label, weight, count }) => ({ label, weight, count }));
};

export const upsertPlaceNameEntry = (
  existing: readonly PlaceNameEntry[],
  next: PlaceNameEntry,
): PlaceNameEntry[] => {
  const cleanLabel = escapeUntrustedWorldText(next.label, MAX_PLACE_NAME_LEN).trim();
  if (!cleanLabel) return [...existing];
  const filtered = existing.filter((e) => e.peerId !== next.peerId);
  filtered.push({ peerId: next.peerId, label: cleanLabel, ts: next.ts });
  return filtered
    .sort((a, b) => b.ts - a.ts)
    .slice(0, MAX_PLACE_NAMES_PER_CLUSTER);
};

/**
 * Sparse 6-connectivity CCL (O(M α(M))).
 * Stable canonical clusterId = lowest ground anchor voxel:
 *   vox_${chunkKey}_${minY_x}_${minY}_${minY_z}
 * so carving doorways or adding roofs never orphans community names.
 */
export const detectVoxelClusters = (
  chunk: ChunkKey,
  grid: ReadonlyMap<number, VoxelMatId>,
  opts?: {
    placeNames?: ReadonlyMap<string, readonly PlaceNameEntry[]>;
    trustWeightOf?: (peerId: PeerId) => number;
    recentBuildersByKey?: ReadonlyMap<number, PeerId>;
    containers?: readonly { id: string; x: number; y: number; z: number }[];
    artifacts?: readonly { id: string; x: number; y: number; z: number }[];
  },
): VoxelClusterSummary[] => {
  const keys: number[] = [];
  const keyToIdx = new Map<number, number>();
  for (const [k, mat] of grid) {
    if (mat === 0) continue;
    keyToIdx.set(k, keys.length);
    keys.push(k);
  }
  if (keys.length < MIN_CLUSTER_VOXELS) return [];

  const uf = new UnionFind(keys.length);
  const dirs = [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const;
  for (let i = 0; i < keys.length; i += 1) {
    const { x, y, z } = unpackVoxelIndexKey(keys[i]!);
    for (const [dx, dy, dz] of dirs) {
      const nx = x + dx;
      const ny = y + dy;
      const nz = z + dz;
      if (!isVoxelCoordInChunk(nx, ny, nz)) continue;
      const j = keyToIdx.get(voxelIndexKey(nx, ny, nz));
      if (j !== undefined) uf.union(i, j);
    }
  }

  const groups = new Map<number, number[]>();
  for (let i = 0; i < keys.length; i += 1) {
    const root = uf.find(i);
    const list = groups.get(root) ?? [];
    list.push(keys[i]!);
    groups.set(root, list);
  }

  const summaries: VoxelClusterSummary[] = [];
  for (const memberKeys of groups.values()) {
    if (memberKeys.length < MIN_CLUSTER_VOXELS) continue;

    let minX = VOXEL_CHUNK_W;
    let minY = VOXEL_CHUNK_H;
    let minZ = VOXEL_CHUNK_W;
    let maxX = 0;
    let maxY = 0;
    let maxZ = 0;
    let ax = VOXEL_CHUNK_W;
    let ay = VOXEL_CHUNK_H;
    let az = VOXEL_CHUNK_W;
    const matCounts = new Map<string, number>();
    const builders = new Set<PeerId>();
    const memberSet = new Set(memberKeys);

    for (const k of memberKeys) {
      const { x, y, z } = unpackVoxelIndexKey(k);
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
      if (y < ay || (y === ay && (x < ax || (x === ax && z < az)))) {
        ax = x; ay = y; az = z;
      }
      const mat = grid.get(k)!;
      const name = VOXEL_MATERIALS[mat].name;
      matCounts.set(name, (matCounts.get(name) ?? 0) + 1);
      const b = opts?.recentBuildersByKey?.get(k);
      if (b) builders.add(b);
    }

    const width = maxX - minX + 1;
    const depth = maxZ - minZ + 1;
    const height = maxY - minY + 1;
    const clusterId = `vox_${chunk}_${ax}_${ay}_${az}`;

    // Roof detection & enclosure ratio on interior footprint
    let roofCells = 0;
    const innerArea = Math.max(1, width * depth);
    let wallPerimeter = 0;
    let solidPerimeter = 0;
    const openingSides = new Set<string>();
    for (let z = minZ; z <= maxZ; z += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        if (height >= 2 && memberSet.has(voxelIndexKey(x, maxY, z))) roofCells += 1;
        const onNorth = z === minZ;
        const onSouth = z === maxZ;
        const onWest = x === minX;
        const onEast = x === maxX;
        if (onNorth || onSouth || onWest || onEast) {
          wallPerimeter += 1;
          const m = grid.get(voxelIndexKey(x, minY, z)) ?? 0;
          const isOpen = m === 0 || VOXEL_MATERIALS[m].door;
          if (isOpen) {
            if (onNorth) openingSides.add('north');
            if (onSouth) openingSides.add('south');
            if (onWest) openingSides.add('west');
            if (onEast) openingSides.add('east');
          } else {
            solidPerimeter += 1;
          }
        }
      }
    }
    const hasRoof = height >= 2 && roofCells >= Math.max(4, Math.floor(innerArea * 0.45));
    const enclosureRatio = Math.round((solidPerimeter / Math.max(1, wallPerimeter)) * 100) / 100;
    const materialMix = Object.fromEntries([...matCounts.entries()].sort((a, b) => b[1] - a[1]));

    const inside = (p: { x: number; y: number; z: number }) =>
      p.x >= minX && p.x <= maxX && p.z >= minZ && p.z <= maxZ && p.y >= minY && p.y <= maxY + 1;

    const insideContainerIds = (opts?.containers ?? []).filter(inside).map((c) => c.id);
    const insideArtifactIds = (opts?.artifacts ?? []).filter(inside).map((a) => a.id);
    const subjectiveNames = computeSubjectiveNames(opts?.placeNames?.get(clusterId) ?? [], opts?.trustWeightOf);

    summaries.push({
      clusterId,
      bounds: { minX, minY, minZ, maxX, maxY, maxZ },
      voxelCount: memberKeys.length,
      footprint: { width, depth, height },
      enclosureRatio,
      hasRoof,
      openings: [...openingSides],
      materialMix,
      recentBuilders: [...builders].slice(0, 6),
      insideContainerIds,
      insideArtifactIds,
      subjectiveNames,
    });
  }

  return summaries.sort((a, b) => b.voxelCount - a.voxelCount);
};

// ---------- Multi-Level Local Navigation Graph (|Δy| <= 1 + ladder_rung) ----------

export const isPassableMat = (mat: VoxelMatId): boolean =>
  mat === 0 || Boolean(VOXEL_MATERIALS[mat].door) || Boolean(VOXEL_MATERIALS[mat].climbable);

export const isSolidMat = (mat: VoxelMatId): boolean =>
  mat !== 0 && !VOXEL_MATERIALS[mat].door && !VOXEL_MATERIALS[mat].climbable;

export const isWalkableCell = (grid: ReadonlyMap<number, VoxelMatId>, x: number, y: number, z: number): boolean => {
  if (!isVoxelCoordInChunk(x, y, z)) return false;
  const feet = grid.get(voxelIndexKey(x, y, z)) ?? 0;
  const head = y + 1 < VOXEL_CHUNK_H ? (grid.get(voxelIndexKey(x, y + 1, z)) ?? 0) : 0;
  if (!isPassableMat(feet) || !isPassableMat(head)) return false;
  if (y === 0) return true;
  const below = grid.get(voxelIndexKey(x, y - 1, z)) ?? 0;
  return isSolidMat(below) || Boolean(VOXEL_MATERIALS[feet].climbable) || Boolean(VOXEL_MATERIALS[below].climbable);
};

export const navNeighbors = (grid: ReadonlyMap<number, VoxelMatId>, node: LocalVoxelCoord): LocalVoxelCoord[] => {
  const out: LocalVoxelCoord[] = [];
  const horiz = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
  for (const [dx, dz] of horiz) {
    const nx = node.x + dx;
    const nz = node.z + dz;
    for (const dy of [0, 1, -1]) {
      const ny = node.y + dy;
      if (isWalkableCell(grid, nx, ny, nz)) {
        out.push({ x: nx, y: ny, z: nz });
        break;
      }
    }
  }
  const curMat = grid.get(voxelIndexKey(node.x, node.y, node.z)) ?? 0;
  const aboveMat = node.y + 1 < VOXEL_CHUNK_H ? (grid.get(voxelIndexKey(node.x, node.y + 1, node.z)) ?? 0) : 0;
  if (VOXEL_MATERIALS[curMat].climbable || VOXEL_MATERIALS[aboveMat].climbable) {
    if (isWalkableCell(grid, node.x, node.y + 1, node.z)) out.push({ x: node.x, y: node.y + 1, z: node.z });
    if (isWalkableCell(grid, node.x, node.y - 1, node.z)) out.push({ x: node.x, y: node.y - 1, z: node.z });
  }
  return out;
};

/** Local 3×3×3 neighborhood affected by modifying voxel (x, y, z). */
export const dirtyNavRegion = (x: number, y: number, z: number): {
  minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number;
} => ({
  minX: Math.max(0, x - 1),
  minY: Math.max(0, y - 1),
  minZ: Math.max(0, z - 1),
  maxX: Math.min(VOXEL_CHUNK_W - 1, x + 1),
  maxY: Math.min(VOXEL_CHUNK_H - 1, y + 1),
  maxZ: Math.min(VOXEL_CHUNK_W - 1, z + 1),
});

export const findVoxelPath = (
  grid: ReadonlyMap<number, VoxelMatId>,
  start: LocalVoxelCoord,
  goal: LocalVoxelCoord,
  maxVisited = 512,
): LocalVoxelCoord[] | null => {
  if (!isWalkableCell(grid, start.x, start.y, start.z) || !isWalkableCell(grid, goal.x, goal.y, goal.z)) return null;
  const startK = voxelIndexKey(start.x, start.y, start.z);
  const goalK = voxelIndexKey(goal.x, goal.y, goal.z);
  if (startK === goalK) return [start];

  const queue: LocalVoxelCoord[] = [start];
  const prev = new Map<number, number>([[startK, -1]]);
  let qi = 0;

  while (qi < queue.length && prev.size <= maxVisited) {
    const cur = queue[qi++]!;
    const curK = voxelIndexKey(cur.x, cur.y, cur.z);
    for (const next of navNeighbors(grid, cur)) {
      const nextK = voxelIndexKey(next.x, next.y, next.z);
      if (prev.has(nextK)) continue;
      prev.set(nextK, curK);
      if (nextK === goalK) {
        const path: LocalVoxelCoord[] = [];
        let trace = goalK;
        while (trace !== -1) {
          path.push(unpackVoxelIndexKey(trace));
          trace = prev.get(trace) ?? -1;
        }
        return path.reverse();
      }
      queue.push(next);
    }
  }
  return null;
};
