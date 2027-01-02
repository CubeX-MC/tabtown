import {
  createChunkedNavGrid,
  type BlockRecoveryOption,
  type NavBlockerInfo,
  type NavObstacle,
  type NavPathResult,
} from '../../packages/core/src/agent/pathfinding';
import { staticNavObstacles, toNavCollider } from '../../packages/core/src/seeds/staticObstacles';
import type { Vec3 } from '../../packages/core/src/adapters/index';
import { CHUNK_SIZE, WORLD_LIMIT, chunkAt, chunkCenter, parseChunkKey } from '../types/world';
import type { ChunkKey } from '../types/protocol';
import { wallCollidersFor } from './blockWalls';
import { liveCollidersFor } from './layout';

export interface Waypoint {
  x: number;
  z: number;
}

export interface RouteOptions {
  actorPeerId?: string;
  maxCost?: number;
  maxExpanded?: number;
  /** Stop this close when the target point is covered by a solid; omitted = such a target is `blocked`. */
  goalRadiusM?: number;
  ignoreIds?: ReadonlySet<string>;
}

const PLAYER_RADIUS = 0.45;
/** Half-metre cells: residents squeeze through gaps between furniture that a 1m grid cannot represent. */
const NAV_CELL_M = 0.5;
const MAX_VISITED = 20_000;
const MAX_REACH_M = 45;
const SAMPLE_M = 0.4;
const CLOSE_IN_STEP_M = 0.05;
const NEIGHBOR_MARGIN_M = 12;
const CHUNK_HALF = CHUNK_SIZE / 2;

/** Shared browser 2.5D chunked nav grid, fed from static layout + live artifacts + voxel walls. */
const navGrid = createChunkedNavGrid({ actorRadius: PLAYER_RADIUS, cellSize: NAV_CELL_M });
export { navGrid as browserNavGrid };

/** Max chunks whose obstacle lists / cost grids stay resident in the browser nav grid (LRU). */
export const NAV_CHUNK_CACHE_CAP = 32;

/**
 * Per-chunk monotonically increasing obstacle revision. Writers that change a chunk's colliders
 * (live artifacts, voxel walls, layout patches) call `markChunkObstaclesDirty`; queries only rebuild
 * a chunk whose revision differs from the one the nav grid was built with.
 */
const obstacleRevisions = new Map<ChunkKey, number>();
/** Revision the navGrid currently reflects for each resident chunk. */
const builtRevisions = new Map<ChunkKey, number>();
/** Resident chunks in LRU order (first key = least recently used). */
const residentChunks = new Map<ChunkKey, true>();

/** Declare a chunk's colliders changed (omit `chunk` to invalidate every resident chunk). */
export const markChunkObstaclesDirty = (chunk?: ChunkKey): void => {
  const targets = chunk ? [chunk] : [...builtRevisions.keys()];
  for (const key of targets) obstacleRevisions.set(key, (obstacleRevisions.get(key) ?? 0) + 1);
};

/** Resident chunk count (diagnostics / tests). */
export const residentNavChunkCount = (): number => residentChunks.size;

const buildChunkObstacles = (chunk: ChunkKey): NavObstacle[] => {
  const center = chunkCenter(chunk);
  const live = liveCollidersFor(chunk);
  const obstacles: NavObstacle[] = staticNavObstacles(chunk, live.skipFootprints);
  live.extras.forEach((c, idx) => {
    obstacles.push({
      id: c.id ? `${c.id}#${idx}` : `live_${chunk}_${idx}`,
      x: c.x,
      z: c.z,
      collider: toNavCollider(c),
      ...(c.ownerId ? { ownerId: c.ownerId } : {}),
      kind: c.kind ?? 'artifact',
      destructible: c.destructible ?? true,
      ...(c.door ? { door: true } : {}),
    });
  });
  wallCollidersFor(chunk).forEach((c, idx) => {
    obstacles.push({
      id: `wall_${chunk}_${idx}`,
      x: center.x + c.x,
      z: center.z + c.z,
      collider: toNavCollider(c),
      kind: 'voxel_wall',
      destructible: false,
    });
  });
  return obstacles;
};

/** Rebuild a chunk only when its obstacle revision moved; marks it most-recently used. */
const ensureChunkBuilt = (chunk: ChunkKey): void => {
  const revision = obstacleRevisions.get(chunk) ?? 0;
  if (builtRevisions.get(chunk) !== revision) {
    navGrid.setChunkObstacles(chunk, buildChunkObstacles(chunk));
    builtRevisions.set(chunk, revision);
  }
  residentChunks.delete(chunk);
  residentChunks.set(chunk, true);
};

/**
 * Evict least-recently-used chunks beyond the cap, releasing their obstacle lists and cost grids.
 * Chunks in `pinned` (the working set of the current query) are never evicted.
 */
const trimResidentChunks = (pinned: ReadonlySet<ChunkKey>): void => {
  if (residentChunks.size <= NAV_CHUNK_CACHE_CAP) return;
  for (const key of [...residentChunks.keys()]) {
    if (residentChunks.size <= NAV_CHUNK_CACHE_CAP) break;
    if (pinned.has(key)) continue;
    residentChunks.delete(key);
    builtRevisions.delete(key);
    navGrid.dropChunk(key);
  }
};

const refreshChunks = (chunks: readonly ChunkKey[]): void => {
  for (const chunk of chunks) ensureChunkBuilt(chunk);
  trimResidentChunks(new Set(chunks));
};

/** Refresh the shared browser nav grid from the current world colliders (e.g. before reading navGrid directly). */
export const syncBrowserNavGrid = (chunk?: ChunkKey): void => {
  if (chunk) {
    refreshChunks([chunk]);
    return;
  }
  refreshChunks([...builtRevisions.keys()]);
};

const boxChunks = (minX: number, maxX: number, minZ: number, maxZ: number): ChunkKey[] => {
  const [cx0, cz0] = parseChunkKey(chunkAt({ x: Math.min(minX, maxX), z: Math.min(minZ, maxZ) }));
  const [cx1, cz1] = parseChunkKey(chunkAt({ x: Math.max(minX, maxX), z: Math.max(minZ, maxZ) }));
  const out: ChunkKey[] = [];
  for (let cx = cx0 - 1; cx <= cx1 + 1; cx += 1) {
    for (let cz = cz0 - 1; cz <= cz1 + 1; cz += 1) out.push(`${cx}_${cz}`);
  }
  return out;
};

const refreshBox = (minX: number, maxX: number, minZ: number, maxZ: number): void => {
  refreshChunks(boxChunks(minX, maxX, minZ, maxZ));
};

const refreshAround = (x: number, z: number): void => {
  const chunk = chunkAt({ x, z });
  const center = chunkCenter(chunk);
  const [cx, cz] = parseChunkKey(chunk);
  const lx = x - center.x;
  const lz = z - center.z;
  const nearX = CHUNK_HALF - Math.abs(lx) < NEIGHBOR_MARGIN_M;
  const nearZ = CHUNK_HALF - Math.abs(lz) < NEIGHBOR_MARGIN_M;
  const list: ChunkKey[] = [chunk];
  if (nearX) list.push(`${cx + (lx >= 0 ? 1 : -1)}_${cz}`);
  if (nearZ) list.push(`${cx}_${cz + (lz >= 0 ? 1 : -1)}`);
  if (nearX && nearZ) list.push(`${cx + (lx >= 0 ? 1 : -1)}_${cz + (lz >= 0 ? 1 : -1)}`);
  refreshChunks(list);
};

const isOutOfBounds = (x: number, z: number): boolean =>
  !Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > WORLD_LIMIT || Math.abs(z) > WORLD_LIMIT;

const isPointBlocked = (x: number, z: number): boolean =>
  isOutOfBounds(x, z) || navGrid.pointBlockerAt(x, z) !== null;

const openPathRaw = (a: Waypoint, b: Waypoint): boolean => {
  const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / SAMPLE_M));
  for (let i = 1; i <= count; i += 1) {
    const t = i / count;
    if (isPointBlocked(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
  }
  return true;
};

export const isClear = (x: number, z: number): boolean => {
  if (isOutOfBounds(x, z)) return false;
  refreshAround(x, z);
  return navGrid.pointBlockerAt(x, z) === null;
};

/** 两点之间能否直走 */
export const isOpenPath = (a: Waypoint, b: Waypoint): boolean => {
  refreshBox(a.x, b.x, a.z, b.z);
  return openPathRaw(a, b);
};

const normalizeBlocker = (blocker: NavBlockerInfo): NavBlockerInfo => ({
  ...blocker,
  id: blocker.id.replace(/#\d+$/, ''),
});

const recoveryOptions = (blocker: NavBlockerInfo | null, actorPeerId?: string): BlockRecoveryOption[] => {
  const out: BlockRecoveryOption[] = ['reroute'];
  if (blocker?.owner_id && blocker.owner_id !== actorPeerId) out.push('negotiate');
  if (blocker?.destructible) out.push('break_obstacle');
  out.push('pick_other_target');
  return out;
};

const blocked = (reason: 'no_path' | 'cost_exceeded' | 'target_unreachable', blocker: NavBlockerInfo | null, actorPeerId?: string): NavPathResult => ({
  status: 'blocked',
  reason,
  blocker,
  options: recoveryOptions(blocker, actorPeerId),
});

/** Last clear point on the way from `at` towards a covered target, so the walker ends right beside it. */
const closeIn = (at: Waypoint, target: Waypoint): Vec3 => {
  const count = Math.ceil(Math.hypot(target.x - at.x, target.z - at.z) / CLOSE_IN_STEP_M);
  let best: Vec3 = { x: at.x, y: 0, z: at.z };
  for (let i = 1; i <= count; i += 1) {
    const next = { x: at.x + ((target.x - at.x) * i) / count, y: 0, z: at.z + ((target.z - at.z) * i) / count };
    if (isPointBlocked(next.x, next.z)) break;
    best = next;
  }
  return best;
};

/** The target point is covered by a solid (usually the object being visited): walk up to its side. */
const routeBeside = (from: Waypoint, to: Waypoint, opts: RouteOptions): NavPathResult => {
  let result: NavPathResult = blocked('target_unreachable', navGrid.pointBlockerAt(to.x, to.z), opts.actorPeerId);
  for (const goalRadiusM of navGrid.standoffRadii(to, opts.goalRadiusM)) {
    result = navGrid.findPath(from, to, {
      physical: true,
      goalRadiusM,
      maxExpanded: opts.maxExpanded ?? MAX_VISITED,
      ...(opts.actorPeerId ? { actorPeerId: opts.actorPeerId } : {}),
      ...(opts.maxCost !== undefined ? { maxCost: opts.maxCost } : {}),
    });
    if (result.status !== 'ok') continue;
    // Already within the ring: findPath echoes the covered target itself.
    const last = result.path.at(-1)!;
    const isCovered = last.x === to.x && last.z === to.z;
    const head = isCovered ? [] : result.path;
    return { ...result, path: [...head, closeIn(isCovered ? from : last, to)] };
  }
  return result;
};

/** Structured route query: returns the full path or structured blocked blocker details. */
export const findRouteResult = (from: Waypoint, to: Waypoint, opts: RouteOptions = {}): NavPathResult => {
  refreshBox(from.x, to.x, from.z, to.z);
  if (openPathRaw(from, to)) {
    const cost = Math.round(Math.hypot(to.x - from.x, to.z - from.z) * 10) / 10;
    return { status: 'ok', path: [{ x: to.x, y: 0, z: to.z }], cost };
  }
  if (isOutOfBounds(to.x, to.z)) return blocked('target_unreachable', null, opts.actorPeerId);
  if (Math.hypot(to.x - from.x, to.z - from.z) > MAX_REACH_M) return blocked('target_unreachable', null, opts.actorPeerId);
  const targetBlocker = navGrid.pointBlockerAt(to.x, to.z, opts.actorPeerId, opts.ignoreIds ? { ignoreIds: opts.ignoreIds } : undefined);
  if (targetBlocker && opts.goalRadiusM === undefined) return blocked('no_path', normalizeBlocker(targetBlocker), opts.actorPeerId);
  const result = targetBlocker ? routeBeside(from, to, opts) : navGrid.findPath(from, to, {
    physical: true,
    ...(opts.actorPeerId ? { actorPeerId: opts.actorPeerId } : {}),
    ...(opts.maxCost !== undefined ? { maxCost: opts.maxCost } : {}),
    maxExpanded: opts.maxExpanded ?? MAX_VISITED,
    ...(opts.ignoreIds ? { ignoreIds: opts.ignoreIds } : {}),
  });
  if (result.status !== 'ok') {
    return { ...result, ...(result.blocker ? { blocker: normalizeBlocker(result.blocker) } : { blocker: null }) };
  }
  const kept: Vec3[] = [];
  let at: Waypoint = from;
  for (let i = 0; i < result.path.length; i += 1) {
    const next = result.path[i + 1];
    if (next && openPathRaw(at, next)) continue;
    const point = result.path[i]!;
    at = point;
    kept.push(point);
  }
  return { status: 'ok', path: kept, cost: result.cost };
};

/** 绕开房屋与树木的路线（共享 2.5D 分块导航网格）；走不到返回 null。只在受阻时调用，不进渲染循环 */
export const findRoute = (from: Waypoint, to: Waypoint, opts?: RouteOptions): Waypoint[] | null => {
  const result = findRouteResult(from, to, opts);
  return result.status === 'ok' ? result.path.map(({ x, z }) => ({ x, z })) : null;
};
