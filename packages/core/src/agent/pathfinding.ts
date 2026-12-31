import type { ChunkKey, Vec3 } from '../adapters/index.js';
import {
  resolveCircleVsCircle,
  resolveCircleVsOBB,
  type ArtifactCollider,
} from '../protocol/collision.js';
import type { SemanticLandmark } from '../protocol/landmarks.js';
import { CHUNK_SIZE } from '../protocol/world.js';
import { MinHeap } from './minHeap.js';

/**
 * 2.5D chunked dynamic navigation cost map (XZ plane), build anti-self-seal clearance check,
 * two-tier `goto` landmark resolver with disambiguation & tombstone interruption,
 * and structured `blocked` blocker feedback.
 * Strictly zero DOM, zero Three.js, zero Node-only imports.
 */
export const AGENT_DIAMETER_M = 0.7;
/** Minimum passable corridor width (1.4x agent diameter, inside the 1.2x-1.5x spec band). */
export const MIN_PASSAGE_CLEARANCE_M = AGENT_DIAMETER_M * 1.4; // 0.98m
export const COST_OPEN = 1;
export const COST_DOOR = 3;
export const COST_OWN_OBSTACLE = 12;
export const COST_FOREIGN_OBSTACLE = 24;
export const DEFAULT_MAX_PATH_COST = 120;
export const DISAMBIGUATION_GAP_M = 2.0;

export interface NavObstacle {
  id: string;
  x: number;
  z: number;
  collider: ArtifactCollider;
  ownerId?: string;
  kind?: string;
  destructible: boolean;
  /** True for passable doors / archways (medium traversal cost instead of solid block). */
  door?: boolean;
}

export interface NavBlockerInfo {
  id: string;
  owner_id: string | null;
  destructible: boolean;
  pos: Vec3;
}

export type BlockRecoveryOption = 'reroute' | 'negotiate' | 'break_obstacle' | 'pick_other_target';

export interface DisambiguationCandidate {
  id: string;
  canonical_name: string | null;
  distance: number;
  bearing: string;
  pos: Vec3;
}

export type GotoTargetInput = string | { x: number; z: number };

export type GotoResolution =
  | { status: 'ok'; targetPos: Vec3; targetId?: string; targetName?: string | null; matchedBy: 'coords' | 'id' | 'canonical_name' | 'alias' | 'fuzzy' }
  | { status: 'ambiguous'; query: string; candidates: DisambiguationCandidate[] }
  | { status: 'target_destroyed'; targetId: string; name?: string | null; ruin_pos: Vec3; destroyed_at?: number | null }
  | { status: 'not_found'; query: string };

export type NavPathResult =
  | { status: 'ok'; path: Vec3[]; cost: number }
  | { status: 'blocked'; reason: 'no_path' | 'cost_exceeded' | 'target_unreachable'; cost?: number; blocker: NavBlockerInfo | null; options: BlockRecoveryOption[] };

const bearingLabel = (from: Pick<Vec3, 'x' | 'z'>, to: Pick<Vec3, 'x' | 'z'>): string => {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const deg = ((Math.atan2(dx, dz) * 180) / Math.PI + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
  return dirs[Math.round(deg / 45) % 8]!;
};

const normalizeText = (s: string): string => s.trim().toLowerCase().replace(/[\s_·'"“”「」『』()（）-]+/g, '');

const chunkKeyAt = (x: number, z: number): ChunkKey =>
  `${Math.floor((x + CHUNK_SIZE / 2) / CHUNK_SIZE)}_${Math.floor((z + CHUNK_SIZE / 2) / CHUNK_SIZE)}`;

const parseChunk = (key: ChunkKey): [number, number] => {
  const [cx = 0, cz = 0] = key.split('_').map(Number);
  return [cx, cz];
};

const chunkBounds = (key: ChunkKey) => {
  const [cx, cz] = parseChunk(key);
  const minX = cx * CHUNK_SIZE - CHUNK_SIZE / 2;
  const minZ = cz * CHUNK_SIZE - CHUNK_SIZE / 2;
  return { minX, minZ, maxX: minX + CHUNK_SIZE, maxZ: minZ + CHUNK_SIZE };
};

const pointHitsObstacle = (x: number, z: number, radius: number, obs: NavObstacle): boolean => {
  const c = obs.collider;
  if (!c.solid) return false;
  if (c.shape === 'circle') return resolveCircleVsCircle(x, z, radius, obs.x, obs.z, c.radius).hit;
  if (c.shape === 'obb') return resolveCircleVsOBB(x, z, radius, obs.x, obs.z, c.halfW, c.halfD, c.rot).hit;
  for (const part of c.parts) {
    const hit = part.shape === 'circle'
      ? resolveCircleVsCircle(x, z, radius, obs.x + part.ox, obs.z + part.oz, part.radius).hit
      : resolveCircleVsOBB(x, z, radius, obs.x + part.ox, obs.z + part.oz, part.halfW, part.halfD, part.rot).hit;
    if (hit) return true;
  }
  return false;
};

/** Browser multi-part colliders use `<artifactId>#<partIndex>` ids; ignore checks match the artifact id too. */
const matchesIgnore = (id: string, ignoreIds?: ReadonlySet<string>): boolean =>
  Boolean(ignoreIds && (ignoreIds.has(id) || (id.includes('#') && ignoreIds.has(id.replace(/#\d+$/, '')))));

const approxObstacleRadius = (obs: Pick<NavObstacle, 'collider'>): number => {
  const c = obs.collider;
  if (!c.solid) return 0;
  if (c.shape === 'circle') return c.radius;
  if (c.shape === 'obb') return Math.hypot(c.halfW, c.halfD);
  return c.parts.reduce((m, p) => Math.max(m, Math.hypot(p.ox, p.oz) + (p.shape === 'circle' ? p.radius : Math.hypot(p.halfW, p.halfD))), 0.5);
};

/** Approximate surface-to-surface gap between two placed solid obstacles (<= 0 means touching/overlapping). */
export const obstacleSurfaceGap = (a: Pick<NavObstacle, 'x' | 'z' | 'collider'>, b: Pick<NavObstacle, 'x' | 'z' | 'collider'>): number => {
  if (!a.collider.solid || !b.collider.solid) return Infinity;
  if (a.collider.shape === 'circle' && b.collider.shape === 'circle') {
    return Math.hypot(a.x - b.x, a.z - b.z) - a.collider.radius - b.collider.radius;
  }
  const extent = (obs: Pick<NavObstacle, 'collider'>, ux: number, uz: number): number => {
    const c = obs.collider;
    if (!c.solid) return 0;
    if (c.shape === 'circle') return c.radius;
    if (c.shape === 'obb') {
      const cos = Math.cos(c.rot);
      const sin = Math.sin(c.rot);
      const lx = Math.abs(ux * cos - uz * sin);
      const lz = Math.abs(ux * sin + uz * cos);
      return lx * c.halfW + lz * c.halfD;
    }
    return approxObstacleRadius(obs);
  };
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-4) return -Math.min(approxObstacleRadius(a), approxObstacleRadius(b));
  const ux = dx / dist;
  const uz = dz / dist;
  return dist - extent(a, ux, uz) - extent(b, ux, uz);
};

export interface PlacementClearanceResult {
  ok: boolean;
  reason?: 'narrow_gap' | 'seals_actor';
  gapM?: number;
  conflictId?: string;
  minClearanceM: number;
}

/**
 * Anti-self-seal placement check: rejects narrow unwalkable cracks (0.02m < gap < 1.4x agent diameter)
 * so agents cannot get permanently soft-locked inside 0.1m gaps.
 */
export const validatePlacementClearance = (
  candidate: NavObstacle,
  existing: readonly NavObstacle[],
  opts: { minClearanceM?: number; allowFlush?: boolean; touchEpsilonM?: number } = {},
): PlacementClearanceResult => {
  const minClearanceM = opts.minClearanceM ?? MIN_PASSAGE_CLEARANCE_M;
  const touchEps = opts.allowFlush ? (opts.touchEpsilonM ?? 0.02) : 0;
  if (!candidate.collider.solid || candidate.door) return { ok: true, minClearanceM };
  for (const other of existing) {
    if (other.id === candidate.id || !other.collider.solid || other.door) continue;
    const gap = obstacleSurfaceGap(candidate, other);
    if (gap > touchEps && gap < minClearanceM) {
      return { ok: false, reason: 'narrow_gap', gapM: Math.round(gap * 100) / 100, conflictId: other.id, minClearanceM };
    }
  }
  return { ok: true, minClearanceM };
};

/** Interrupts navigation immediately if the tracked landmark was destroyed. */
export const checkActiveNavigationTarget = (
  targetId: string,
  landmarks: readonly SemanticLandmark[],
): Extract<GotoResolution, { status: 'target_destroyed' }> | null => {
  const lm = landmarks.find((l) => l.id === targetId);
  if (!lm || lm.status !== 'destroyed') return null;
  return {
    status: 'target_destroyed',
    targetId: lm.id,
    name: lm.canonical_name,
    ruin_pos: lm.ruin_pos ?? lm.pos,
    destroyed_at: lm.destroyed_at ?? null,
  };
};

/**
 * Two-tier `goto` resolver:
 * coordinates OR string (`id` -> exact `canonical_name` -> exact `aliases` -> lightweight fuzzy match).
 * Multiple active matches prefer closest Euclidean distance; near-ties return candidates for disambiguation.
 */
export const resolveGotoTarget = (
  target: GotoTargetInput,
  landmarks: readonly SemanticLandmark[],
  from: Pick<Vec3, 'x' | 'z'>,
): GotoResolution => {
  if (typeof target === 'object' && target !== null) {
    if (Number.isFinite(target.x) && Number.isFinite(target.z)) {
      return { status: 'ok', targetPos: { x: target.x, y: 0, z: target.z }, matchedBy: 'coords' };
    }
    return { status: 'not_found', query: String(target) };
  }
  const raw = String(target ?? '').trim();
  if (!raw) return { status: 'not_found', query: '' };

  // 1. Exact immutable ID (includes destroyed tombstones)
  const byId = landmarks.find((l) => l.id === raw);
  if (byId) {
    if (byId.status === 'destroyed') {
      return { status: 'target_destroyed', targetId: byId.id, name: byId.canonical_name, ruin_pos: byId.ruin_pos ?? byId.pos, destroyed_at: byId.destroyed_at ?? null };
    }
    return { status: 'ok', targetPos: { ...byId.pos }, targetId: byId.id, targetName: byId.canonical_name, matchedBy: 'id' };
  }

  const q = raw.toLowerCase();
  const qn = normalizeText(raw);
  const pickMatches = (
    list: readonly SemanticLandmark[],
    matchedBy: 'canonical_name' | 'alias' | 'fuzzy',
  ): GotoResolution | null => {
    if (!list.length) return null;
    const active = list.filter((l) => l.status === 'active');
    if (!active.length) {
      const dead = [...list].sort((a, b) => Math.hypot(a.pos.x - from.x, a.pos.z - from.z) - Math.hypot(b.pos.x - from.x, b.pos.z - from.z))[0]!;
      return { status: 'target_destroyed', targetId: dead.id, name: dead.canonical_name, ruin_pos: dead.ruin_pos ?? dead.pos, destroyed_at: dead.destroyed_at ?? null };
    }
    const ranked = active
      .map((l) => ({ l, dist: Math.hypot(l.pos.x - from.x, l.pos.z - from.z) }))
      .sort((a, b) => a.dist - b.dist || (a.l.id < b.l.id ? -1 : 1));
    if (ranked.length >= 2 && ranked[1]!.dist - ranked[0]!.dist <= DISAMBIGUATION_GAP_M) {
      return {
        status: 'ambiguous',
        query: raw,
        candidates: ranked.slice(0, 5).map(({ l, dist }) => ({
          id: l.id,
          canonical_name: l.canonical_name,
          distance: Math.round(dist * 10) / 10,
          bearing: bearingLabel(from, l.pos),
          pos: { ...l.pos },
        })),
      };
    }
    const best = ranked[0]!.l;
    return { status: 'ok', targetPos: { ...best.pos }, targetId: best.id, targetName: best.canonical_name, matchedBy };
  };

  // 2. Exact canonical_name
  const exactCanon = pickMatches(
    landmarks.filter((l) => l.canonical_name && l.canonical_name.trim().toLowerCase() === q),
    'canonical_name',
  );
  if (exactCanon) return exactCanon;

  // 3. Exact alias
  const exactAlias = pickMatches(
    landmarks.filter((l) => Object.values(l.aliases).some((a) => a.trim().toLowerCase() === q)),
    'alias',
  );
  if (exactAlias) return exactAlias;

  // 4. Lightweight fuzzy match over canonical_name & aliases
  if (qn.length >= 1) {
    const fuzzy = pickMatches(
      landmarks.filter((l) => {
        const names = [l.canonical_name ?? '', ...Object.values(l.aliases)].map(normalizeText).filter(Boolean);
        return names.some((n) => n.includes(qn) || qn.includes(n));
      }),
      'fuzzy',
    );
    if (fuzzy) return fuzzy;
  }

  return { status: 'not_found', query: raw };
};

interface CachedChunkGrid {
  dirty: boolean;
  /** Per-cell base traversal cost (Float32Array of size dim*dim) for static/non-actor-specific passability. */
  baseCost: Float32Array;
  blockerIdx: Int32Array;
  obstacles: NavObstacle[];
  rebuilds: number;
}

const STEPS_8 = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
] as const;

export interface ChunkedNavGridOptions {
  cellSize?: number;
  actorRadius?: number;
  maxPathCost?: number;
  maxExpanded?: number;
}

/**
 * Chunked 2.5D XZ cost map that only marks & rebuilds dirty chunks (and nearby borders)
 * when structures are built or destroyed.
 */
export const createChunkedNavGrid = (opts: ChunkedNavGridOptions = {}) => {
  const cellSize = opts.cellSize ?? 1;
  const actorRadius = opts.actorRadius ?? AGENT_DIAMETER_M / 2;
  const dim = Math.ceil(CHUNK_SIZE / cellSize);
  const obstaclesByChunk = new Map<ChunkKey, Map<string, NavObstacle>>();
  const grids = new Map<ChunkKey, CachedChunkGrid>();
  let totalRebuilds = 0;

  const markDirty = (chunk: ChunkKey, x?: number, z?: number) => {
    const g = grids.get(chunk);
    if (g) g.dirty = true;
    if (x === undefined || z === undefined) return;
    const b = chunkBounds(chunk);
    const [cx, cz] = parseChunk(chunk);
    const margin = 4;
    if (x - b.minX < margin) { const n = grids.get(`${cx - 1}_${cz}`); if (n) n.dirty = true; }
    if (b.maxX - x < margin) { const n = grids.get(`${cx + 1}_${cz}`); if (n) n.dirty = true; }
    if (z - b.minZ < margin) { const n = grids.get(`${cx}_${cz - 1}`); if (n) n.dirty = true; }
    if (b.maxZ - z < margin) { const n = grids.get(`${cx}_${cz + 1}`); if (n) n.dirty = true; }
  };

  const ensureChunkGrid = (chunk: ChunkKey): CachedChunkGrid => {
    let g = grids.get(chunk);
    if (!g) {
      g = {
        dirty: true,
        baseCost: new Float32Array(dim * dim),
        blockerIdx: new Int32Array(dim * dim),
        obstacles: [],
        rebuilds: 0,
      };
      grids.set(chunk, g);
    }
    if (!g.dirty) return g;
    const bounds = chunkBounds(chunk);
    const [cx, cz] = parseChunk(chunk);
    const nearby: NavObstacle[] = [];
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const list = obstaclesByChunk.get(`${cx + dx}_${cz + dz}`);
        if (list) for (const o of list.values()) if (o.collider.solid) nearby.push(o);
      }
    }
    g.obstacles = nearby;
    g.baseCost.fill(COST_OPEN);
    g.blockerIdx.fill(-1);
    for (let oi = 0; oi < nearby.length; oi += 1) {
      const obs = nearby[oi]!;
      const pad = approxObstacleRadius(obs) + actorRadius + cellSize;
      const i0 = Math.max(0, Math.floor((obs.x - pad - bounds.minX) / cellSize));
      const i1 = Math.min(dim - 1, Math.floor((obs.x + pad - bounds.minX) / cellSize));
      const j0 = Math.max(0, Math.floor((obs.z - pad - bounds.minZ) / cellSize));
      const j1 = Math.min(dim - 1, Math.floor((obs.z + pad - bounds.minZ) / cellSize));
      for (let j = j0; j <= j1; j += 1) {
        const wz = bounds.minZ + (j + 0.5) * cellSize;
        for (let i = i0; i <= i1; i += 1) {
          const wx = bounds.minX + (i + 0.5) * cellSize;
          if (!pointHitsObstacle(wx, wz, actorRadius, obs)) continue;
          const idx = j * dim + i;
          const nextCost = obs.door ? COST_DOOR : obs.destructible ? COST_OWN_OBSTACLE : Infinity;
          if (nextCost > g.baseCost[idx]!) {
            g.baseCost[idx] = nextCost;
            g.blockerIdx[idx] = oi;
          }
        }
      }
    }
    g.dirty = false;
    g.rebuilds += 1;
    totalRebuilds += 1;
    return g;
  };

  const sampleCell = (wx: number, wz: number, actorPeerId?: string, ignoreIds?: ReadonlySet<string>): { cost: number; blocker: NavObstacle | null } => {
    const chunk = chunkKeyAt(wx, wz);
    const bounds = chunkBounds(chunk);
    const g = ensureChunkGrid(chunk);
    const i = Math.max(0, Math.min(dim - 1, Math.floor((wx - bounds.minX) / cellSize)));
    const j = Math.max(0, Math.min(dim - 1, Math.floor((wz - bounds.minZ) / cellSize)));
    const idx = j * dim + i;
    const bi = g.blockerIdx[idx]!;
    if (bi < 0) return { cost: COST_OPEN, blocker: null };
    const obs = g.obstacles[bi]!;
    if (matchesIgnore(obs.id, ignoreIds)) return { cost: COST_OPEN, blocker: null };
    if (obs.door) return { cost: COST_DOOR, blocker: obs };
    if (!obs.destructible) return { cost: Infinity, blocker: obs };
    const isForeign = Boolean(obs.ownerId && actorPeerId && obs.ownerId !== actorPeerId);
    return { cost: isForeign ? COST_FOREIGN_OBSTACLE : COST_OWN_OBSTACLE, blocker: obs };
  };

  const toBlockerInfo = (obs: NavObstacle | null): NavBlockerInfo | null =>
    obs ? {
      id: obs.id,
      owner_id: obs.ownerId ?? null,
      destructible: obs.destructible,
      pos: { x: obs.x, y: 0, z: obs.z },
    } : null;

  const recoveryOptions = (obs: NavObstacle | null, actorPeerId?: string): BlockRecoveryOption[] => {
    const out: BlockRecoveryOption[] = ['reroute'];
    if (obs?.ownerId && obs.ownerId !== actorPeerId) out.push('negotiate');
    if (obs?.destructible) out.push('break_obstacle');
    out.push('pick_other_target');
    return out;
  };

  const raycastBlocker = (from: Pick<Vec3, 'x' | 'z'>, to: Pick<Vec3, 'x' | 'z'>, actorPeerId?: string): NavObstacle | null => {
    const dist = Math.hypot(to.x - from.x, to.z - from.z);
    const steps = Math.max(1, Math.ceil(dist / (cellSize * 0.5)));
    for (let s = 1; s <= steps; s += 1) {
      const t = s / steps;
      const sample = sampleCell(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t, actorPeerId);
      if (sample.blocker && !sample.blocker.door) return sample.blocker;
    }
    return null;
  };

  return {
    setChunkObstacles: (chunk: ChunkKey, list: readonly NavObstacle[]) => {
      const map = new Map<string, NavObstacle>();
      for (const o of list) map.set(o.id, o);
      obstaclesByChunk.set(chunk, map);
      markDirty(chunk);
      const [cx, cz] = parseChunk(chunk);
      for (const n of [`${cx - 1}_${cz}`, `${cx + 1}_${cz}`, `${cx}_${cz - 1}`, `${cx}_${cz + 1}`] as const) {
        const g = grids.get(n);
        if (g) g.dirty = true;
      }
    },
    upsertObstacle: (obs: NavObstacle, chunk = chunkKeyAt(obs.x, obs.z)) => {
      let map = obstaclesByChunk.get(chunk);
      if (!map) {
        map = new Map();
        obstaclesByChunk.set(chunk, map);
      }
      map.set(obs.id, obs);
      markDirty(chunk, obs.x, obs.z);
    },
    removeObstacle: (id: string, chunk?: ChunkKey) => {
      const targets = chunk ? [chunk] : [...obstaclesByChunk.keys()];
      for (const k of targets) {
        const map = obstaclesByChunk.get(k);
        const prev = map?.get(id);
        if (!prev) continue;
        map!.delete(id);
        markDirty(k, prev.x, prev.z);
      }
    },
    /** Release all cached state for a chunk (obstacles + cost grid). Neighbours are marked dirty. */
    dropChunk: (chunk: ChunkKey) => {
      const hadObstacles = obstaclesByChunk.delete(chunk);
      const hadGrid = grids.delete(chunk);
      if (!hadObstacles && !hadGrid) return;
      const [cx, cz] = parseChunk(chunk);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          if (dx === 0 && dz === 0) continue;
          const n = grids.get(`${cx + dx}_${cz + dz}`);
          if (n) n.dirty = true;
        }
      }
    },
    /** Number of chunks currently holding obstacle lists or cost grids. */
    cachedChunkCount: (): number => new Set([...obstaclesByChunk.keys(), ...grids.keys()]).size,
    costAt: (x: number, z: number, actorPeerId?: string) => sampleCell(x, z, actorPeerId).cost,
    /** Exact point collision against nearby solid obstacles (used by browser movement checks). */
    pointBlockerAt: (
      x: number,
      z: number,
      actorPeerId?: string,
      opts: { ignoreIds?: ReadonlySet<string> } = {},
    ): NavBlockerInfo | null => {
      const centerChunk = chunkKeyAt(x, z);
      const [ccx, ccz] = parseChunk(centerChunk);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const list = obstaclesByChunk.get(`${ccx + dx}_${ccz + dz}`);
          if (!list) continue;
          for (const obs of list.values()) {
            if (!obs.collider.solid || matchesIgnore(obs.id, opts.ignoreIds)) continue;
            if (pointHitsObstacle(x, z, actorRadius, obs)) {
              void actorPeerId;
              return toBlockerInfo(obs);
            }
          }
        }
      }
      return null;
    },
    dirtyChunks: () => [...grids.entries()].filter(([, g]) => g.dirty).map(([k]) => k),
    rebuildCount: () => totalRebuilds,
    chunkRebuildCount: (chunk: ChunkKey) => grids.get(chunk)?.rebuilds ?? 0,
    validatePlacement: (candidate: NavObstacle, chunk = chunkKeyAt(candidate.x, candidate.z), opts?: Parameters<typeof validatePlacementClearance>[2]) => {
      const [cx, cz] = parseChunk(chunk);
      const neighbors: NavObstacle[] = [];
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const list = obstaclesByChunk.get(`${cx + dx}_${cz + dz}`);
          if (list) for (const o of list.values()) neighbors.push(o);
        }
      }
      return validatePlacementClearance(candidate, neighbors, opts);
    },
    findPath: (
      from: Pick<Vec3, 'x' | 'z'>,
      to: Pick<Vec3, 'x' | 'z'>,
      opts: { actorPeerId?: string; maxCost?: number; maxExpanded?: number; goalRadiusM?: number; ignoreIds?: ReadonlySet<string> } = {},
    ): NavPathResult => {
      const limitCost = opts.maxCost ?? DEFAULT_MAX_PATH_COST;
      const maxExpanded = opts.maxExpanded ?? 4_000;
      const goalRadiusM = opts.goalRadiusM ?? 0;

      const cellKey = (ix: number, iz: number) => `${ix},${iz}`;
      const centerOf = (ix: number, iz: number): Vec3 => ({ x: (ix + 0.5) * cellSize, y: 0, z: (iz + 0.5) * cellSize });
      const sx = Math.floor(from.x / cellSize);
      const sz = Math.floor(from.z / cellSize);
      const gx = Math.floor(to.x / cellSize);
      const gz = Math.floor(to.z / cellSize);

      if ((sx === gx && sz === gz) || (goalRadiusM > 0 && Math.hypot(to.x - from.x, to.z - from.z) <= goalRadiusM)) {
        return { status: 'ok', path: [{ x: to.x, y: 0, z: to.z }], cost: 0 };
      }

      const gScore = new Map<string, number>([[cellKey(sx, sz), 0]]);
      const cameFrom = new Map<string, [number, number]>();
      interface OpenNode { ix: number; iz: number; f: number; g: number; seq: number }
      // Min-heap ordered by (f, insertion seq). The insertion sequence reproduces the previous
      // linear scan exactly: among equal f the earliest-inserted open node expands first.
      const open = new MinHeap<OpenNode>((a, b) => a.f < b.f || (a.f === b.f && a.seq < b.seq));
      let openSeq = 0;
      open.push({ ix: sx, iz: sz, f: Math.hypot(gx - sx, gz - sz), g: 0, seq: openSeq++ });
      const closed = new Set<string>();
      let bestCostOverThreshold: number | undefined;
      let expanded = 0;

      while (open.size > 0 && expanded < maxExpanded) {
        const cur = open.pop()!;
        const ck = cellKey(cur.ix, cur.iz);
        if (closed.has(ck)) continue;
        closed.add(ck);
        expanded += 1;

        const curCenter = centerOf(cur.ix, cur.iz);
        const reached = (cur.ix === gx && cur.iz === gz)
          || (goalRadiusM > 0 && Math.hypot(curCenter.x - to.x, curCenter.z - to.z) <= goalRadiusM);
        if (reached) {
          if (cur.g > limitCost) {
            const blocker = raycastBlocker(from, to, opts.actorPeerId);
            return { status: 'blocked', reason: 'cost_exceeded', cost: Math.round(cur.g * 10) / 10, blocker: toBlockerInfo(blocker), options: recoveryOptions(blocker, opts.actorPeerId) };
          }
          const path: Vec3[] = [];
          let trace: [number, number] | undefined = [cur.ix, cur.iz];
          while (trace && !(trace[0] === sx && trace[1] === sz)) {
            path.push(centerOf(trace[0], trace[1]));
            trace = cameFrom.get(cellKey(trace[0], trace[1]));
          }
          path.reverse();
          if (path.length && cur.ix === gx && cur.iz === gz) path[path.length - 1] = { x: to.x, y: 0, z: to.z };
          else if (!path.length) path.push({ x: to.x, y: 0, z: to.z });
          return { status: 'ok', path, cost: Math.round(cur.g * 10) / 10 };
        }

        for (const [dx, dz, stepLen] of STEPS_8) {
          const nx = cur.ix + dx;
          const nz = cur.iz + dz;
          const nk = cellKey(nx, nz);
          if (closed.has(nk)) continue;
          const nCenter = centerOf(nx, nz);
          const cell = sampleCell(nCenter.x, nCenter.z, opts.actorPeerId, opts.ignoreIds);
          // Prevent diagonal corner clipping through solid walls
          if (dx !== 0 && dz !== 0) {
            const c1 = sampleCell(centerOf(cur.ix + dx, cur.iz).x, centerOf(cur.ix + dx, cur.iz).z, opts.actorPeerId, opts.ignoreIds);
            const c2 = sampleCell(centerOf(cur.ix, cur.iz + dz).x, centerOf(cur.ix, cur.iz + dz).z, opts.actorPeerId, opts.ignoreIds);
            if (!Number.isFinite(c1.cost) || !Number.isFinite(c2.cost)) continue;
          }
          if (!Number.isFinite(cell.cost)) continue;
          const tentative = cur.g + stepLen * cell.cost;
          if (tentative > limitCost) {
            if (bestCostOverThreshold === undefined || tentative < bestCostOverThreshold) bestCostOverThreshold = tentative;
            continue;
          }
          const prev = gScore.get(nk);
          if (prev !== undefined && tentative >= prev) continue;
          gScore.set(nk, tentative);
          cameFrom.set(nk, [cur.ix, cur.iz]);
          open.push({ ix: nx, iz: nz, g: tentative, f: tentative + Math.hypot(gx - nx, gz - nz), seq: openSeq++ });
        }
      }

      const blocker = raycastBlocker(from, to, opts.actorPeerId);
      if (bestCostOverThreshold !== undefined) {
        return {
          status: 'blocked',
          reason: 'cost_exceeded',
          cost: Math.round(bestCostOverThreshold * 10) / 10,
          blocker: toBlockerInfo(blocker),
          options: recoveryOptions(blocker, opts.actorPeerId),
        };
      }
      return {
        status: 'blocked',
        reason: blocker ? 'no_path' : 'target_unreachable',
        blocker: toBlockerInfo(blocker),
        options: recoveryOptions(blocker, opts.actorPeerId),
      };
    },
  };
};

export type ChunkedNavGrid = ReturnType<typeof createChunkedNavGrid>;
