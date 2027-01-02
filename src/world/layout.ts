import { resolveCircleVsCircle, resolveCircleVsOBB } from '../../packages/core/src/protocol/collision';
import { ROAD_HALF_WIDTH } from '../../packages/core/src/protocol/world';
import { layoutOf, type Collider } from '../../packages/core/src/seeds/layout';
import type { ChunkKey } from '../types/protocol';
import { chunkAt, chunkCenter, WORLD_LIMIT } from '../types/world';
import type { Slab } from './rooms';
import { wallsNear } from './blockWalls';

/** 布局生成在 `tabtown-core`；这里只留依赖浏览器运行时状态的碰撞解析。 */
export * from '../../packages/core/src/seeds/layout';
export { PLOT_SIZE } from '../../packages/core/src/protocol/world';
export { ROAD_HALF_WIDTH };
export { setPlotWalls } from './blockWalls';

const PLAYER_RADIUS = 0.45;

const pushOut = (x: number, z: number, c: Collider, radius: number): [number, number] => {
  if (c.type === 'circle') {
    const res = resolveCircleVsCircle(x, z, radius, c.x, c.z, c.r);
    return [res.x, res.z];
  }
  if (c.type === 'obb') {
    const res = resolveCircleVsOBB(x, z, radius, c.x, c.z, c.hx, c.hz, c.rot);
    return [res.x, res.z];
  }
  const px = c.hx + radius - Math.abs(x - c.x);
  const pz = c.hz + radius - Math.abs(z - c.z);
  if (px <= 0 || pz <= 0) return [x, z];
  return px < pz ? [x + Math.sign(x - c.x || 1) * px, z] : [x, z + Math.sign(z - c.z || 1) * pz];
};

const clampWorld = (v: number) => Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, v));

export interface LiveColliderPatch {
  skipFootprints: ReadonlyArray<{ x: number; z: number; r: number }>;
  extras: Collider[];
}

let liveColliderPatch: (chunk: ChunkKey) => LiveColliderPatch = () => ({ skipFootprints: [], extras: [] });

export const setLiveColliderProvider = (provider: (chunk: ChunkKey) => LiveColliderPatch): void => {
  liveColliderPatch = provider;
};

/** Read the current live (SemanticArtifact + container) collider patch for a chunk. */
export const liveCollidersFor = (chunk: ChunkKey): LiveColliderPatch => liveColliderPatch(chunk);

/** 把目标位置推出障碍物并夹在世界边界内；支持 OBB 与圆的多轮 MTV 滑动解析 */
export const resolveCollisions = (
  x: number,
  z: number,
  radius = PLAYER_RADIUS,
  feet = 0,
  opts?: { ignoreIds?: ReadonlySet<string> },
): { x: number; z: number } => {
  const key = chunkAt({ x, z });
  const center = chunkCenter(key);
  const layout = layoutOf(key);
  const live = liveColliderPatch(key);
  const ignore = opts?.ignoreIds;
  const staticColliders = layout.colliders.filter((c) =>
    live.skipFootprints.every((foot) => Math.hypot(c.x - foot.x, c.z - foot.z) > foot.r));
  const extras = live.extras
    .filter((c) => !c.id || !ignore?.has(c.id))
    .map((c) => ({ ...c, x: c.x - center.x, z: c.z - center.z }));
  const colliders = [...staticColliders, ...extras, ...wallsNear(key, x - center.x, z - center.z, feet)];
  let px = x - center.x;
  let pz = z - center.z;
  for (let iter = 0; iter < 3; iter += 1) {
    const beforeX = px;
    const beforeZ = pz;
    for (const c of colliders) {
      [px, pz] = pushOut(px, pz, c, radius);
    }
    if (Math.hypot(px - beforeX, pz - beforeZ) < 1e-4) break;
  }
  return { x: clampWorld(px + center.x), z: clampWorld(pz + center.z) };
};

/** Garden plots may sit on plaza lawn, but never inside buildings, trees, or the fountain. */
export const isPlantableGround = (x: number, z: number, radius = 0.45): boolean => {
  const key = chunkAt({ x, z });
  const { footprints } = layoutOf(key);
  const center = chunkCenter(key);
  const lx = x - center.x;
  const lz = z - center.z;
  if (Math.hypot(lx, lz) < 4.2 + radius) return false;
  return footprints.every((c) => {
    const [px, pz] = pushOut(lx, lz, c, radius);
    return px === lx && pz === lz;
  });
};

/** 可建造：不压住建筑、道路与广场 */
export const isBuildable = (x: number, z: number, radius: number): boolean => {
  const key = chunkAt({ x, z });
  const { footprints, plazaRadius } = layoutOf(key);
  const center = chunkCenter(key);
  const lx = x - center.x;
  const lz = z - center.z;
  if (Math.hypot(lx, lz) < plazaRadius + radius) return false;
  if (Math.min(Math.abs(lx), Math.abs(lz)) < ROAD_HALF_WIDTH + radius) return false;
  return footprints.every((c) => {
    const [px, pz] = pushOut(lx, lz, c, radius);
    return px === lx && pz === lz;
  });
};

/** 世界坐标所在的房间；不在屋里返回 null */
export const roomAt = (x: number, z: number): Slab | null => {
  const key = chunkAt({ x, z });
  const center = chunkCenter(key);
  const room = layoutOf(key).rooms.find((r) => Math.abs(x - center.x - r.x) < r.hx && Math.abs(z - center.z - r.z) < r.hz);
  return room ? { ...room, x: room.x + center.x, z: room.z + center.z } : null;
};
