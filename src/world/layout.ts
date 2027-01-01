import { resolveCircleVsCircle, resolveCircleVsOBB } from '../../packages/core/src/protocol/collision';
import { ROAD_HALF_WIDTH } from '../../packages/core/src/protocol/world';
import type { ChunkKey, Vec3 } from '../types/protocol';
import { CHUNK_SIZE, chunkAt, chunkCenter, parseChunkKey, PLOT_SIZE, TOWN_SEED, WORLD_LIMIT } from '../types/world';
import { regionOf, type Biome, type RoofStyle, type Wonder } from './biomes';
import { furnitureSlabs, roomSeats, roomStoolSlabs, turnSeat, turnSlab, wallSlabs, type RoomSeat, type Slab } from './rooms';
import { wallsNear } from './blockWalls';
import { between, choose, hashSeed, mulberry32, type Rng } from './random';
import { BoundedLruCache, MAX_CHUNK_CACHE_ENTRIES } from './boundedCache';

export type LayoutKind =
  | 'house' | 'library' | 'fountain' | 'board' | 'portal' | 'tree' | 'pine' | 'bush' | 'rock' | 'lamp' | 'flowers' | 'fence' | 'bell' | 'stall' | 'notebox'
  | 'palm' | 'cactus' | 'mushroom' | 'crystal' | 'deadtree' | 'acacia' | 'birch' | 'wonder';

export interface LayoutItem {
  kind: LayoutKind;
  x: number;
  z: number;
  rotY: number;
  /** 建筑为 [宽, 高, 深]；植物等只用第一个分量作缩放 */
  size: readonly [number, number, number];
  color: string;
  accent: string;
  roof?: RoofStyle;
  wonder?: Wonder;
}

export type Collider =
  | { type: 'circle'; x: number; z: number; r: number; id?: string; ownerId?: string; destructible?: boolean; kind?: string; door?: boolean }
  | { type: 'box'; x: number; z: number; hx: number; hz: number; id?: string; ownerId?: string; destructible?: boolean; kind?: string; door?: boolean }
  | { type: 'obb'; x: number; z: number; hx: number; hz: number; rot: number; id?: string; ownerId?: string; destructible?: boolean; kind?: string; door?: boolean };

export interface ChunkLayout {
  key: ChunkKey;
  items: LayoutItem[];
  /** 走路会撞上的东西；房屋只算墙与家具，门洞可以进出 */
  colliders: Collider[];
  /** 整栋占地，用来判断能不能在此建造 */
  footprints: Collider[];
  rooms: Slab[];
  seats: RoomSeat[];
  plazaRadius: number;
  /** 稀有景观，局部坐标；多数区块没有 */
  wonder: WonderSite | null;
  /** 方块地块的最小角（局部坐标） */
  plot: PlotCorner;
}

export interface WonderSite {
  kind: Wonder;
  x: number;
  z: number;
  r: number;
}
export interface PlotCorner {
  x: number;
  z: number;
}
export { PLOT_SIZE, ROAD_HALF_WIDTH };
const TOWN_PLAZA_RADIUS = 13;
const SMALL_PLAZA_RADIUS = 6.5;

export const LANDMARKS = {
  fountain: { x: 0, z: 0 },
  spawn: { x: 0, z: 8 },
  board: { x: 8.5, z: -8.5 },
  library: { x: -19, z: -17.5 },
  libraryDoor: { x: -17, z: -10.5 },
  portal: { x: 0, z: -19 },
  bell: { x: -8.5, z: 7.5 },
  /** 广场西北角的图灵摊位，与公告板、钟楼隔喷泉相望 */
  stall: { x: -8.5, z: -7.5 },
  /** 广场东南角的音符盒，补齐广场四角 */
  noteBox: { x: 8.5, z: 7.5 },
  lawn: { x: 19, z: 18, half: 10.5 },
} as const;

const WALLS = ['#f0dfc0', '#e8cfa4', '#eadfcf', '#d9b38c', '#e3d3bd'] as const;
const ROOFS = ['#c8553d', '#b5653f', '#5b7a8c', '#7a5c61', '#cf9240'] as const;
const PLAYER_RADIUS = 0.45;

export const portalPosition = (key: ChunkKey): Vec3 => {
  const c = chunkCenter(key);
  const offset = key === '0_0' ? LANDMARKS.portal : { x: 0, z: -3.5 };
  return { x: c.x + offset.x, y: 0, z: c.z + offset.z };
};

/** 传送落点：门前 3 米，避免一落地就再次触发 */
export const portalArrival = (key: ChunkKey): Vec3 => {
  const p = portalPosition(key);
  return { x: p.x, y: 0, z: p.z + 3 };
};

const item = (
  kind: LayoutKind, x: number, z: number, size: readonly [number, number, number],
  color = '#ffffff', accent = '#ffffff', rotY = 0,
): LayoutItem => ({ kind, x, z, rotY, size, color, accent });

/** 景观中央走不进去的半径；0 表示可以穿过 */
const WONDER_SOLID: Record<Wonder, number> = { pond: 4.6, monolith: 1.4, ruins: 0, arch: 0, ribs: 0, windmill: 2, elder: 1.7, spire: 2.3 };
const WONDER_CHANCE = 0.42;
const WONDER_RADIUS = 7.5;
const POND_RADIUS = 5;

const colliderOf = (it: LayoutItem): Collider | null => {
  const [w, , d] = it.size;
  switch (it.kind) {
    case 'house':
    case 'library': {
      const isTurned = Math.abs(Math.sin(it.rotY)) > 0.5;
      return { type: 'box', x: it.x, z: it.z, hx: (isTurned ? d : w) / 2, hz: (isTurned ? w : d) / 2 };
    }
    case 'fountain': return { type: 'circle', x: it.x, z: it.z, r: 3.6 };
    case 'board': return { type: 'circle', x: it.x, z: it.z, r: 1 };
    case 'bell': return { type: 'circle', x: it.x, z: it.z, r: 1.35 };
    case 'stall': return { type: 'circle', x: it.x, z: it.z, r: 1.3 };
    case 'notebox': return { type: 'circle', x: it.x, z: it.z, r: 1.1 };
    case 'tree':
    case 'pine':
    case 'birch':
    case 'acacia':
    case 'palm':
    case 'cactus':
    case 'mushroom':
    case 'crystal':
    case 'deadtree': return { type: 'circle', x: it.x, z: it.z, r: 0.45 * w };
    case 'wonder': return WONDER_SOLID[it.wonder!] ? { type: 'circle', x: it.x, z: it.z, r: WONDER_SOLID[it.wonder!] } : null;
    case 'rock': return { type: 'circle', x: it.x, z: it.z, r: 0.7 * w };
    case 'lamp': return { type: 'circle', x: it.x, z: it.z, r: 0.2 };
    default: return null;
  }
};

const isRoom = (it: LayoutItem): it is LayoutItem & { kind: 'house' | 'library' } => it.kind === 'house' || it.kind === 'library';
const obstaclesOf = (it: LayoutItem): Collider[] => {
  if (!isRoom(it)) return [colliderOf(it)].filter((c) => c !== null);
  const slabs = [
    ...wallSlabs(it.kind, it.size),
    ...Object.values(furnitureSlabs(it.kind, it.size)),
    // 室内圆凳：BuildingsLayer 的 stools() 与这里共用 roomStoolSlabs 的数据来源
    ...roomStoolSlabs(it.kind, it.size),
  ];
  return slabs.map((s) => ({ type: 'box', ...turnSlab(s, it.x, it.z, it.rotY), kind: 'room_furniture' }));
};

const house = (rng: Rng, x: number, z: number): LayoutItem => {
  const size = [between(rng, 5.5, 8), between(rng, 3, 5), between(rng, 5, 6.5)] as const;
  // 门朝向最近的道路
  const isFacingX = Math.abs(x) < Math.abs(z);
  const rotY = isFacingX ? (x > 0 ? -Math.PI / 2 : Math.PI / 2) : z > 0 ? Math.PI : 0;
  return item('house', x, z, size, choose(rng, WALLS), choose(rng, ROOFS), rotY);
};

const lampRing = (radius: number, count: number, phase: number): LayoutItem[] =>
  Array.from({ length: count }, (_, i) => {
    const a = phase + (i / count) * Math.PI * 2;
    return item('lamp', Math.cos(a) * radius, Math.sin(a) * radius, [1, 1, 1]);
  });

const townItems = (rng: Rng): LayoutItem[] => [
  item('fountain', 0, 0, [1, 1, 1]),
  item('board', LANDMARKS.board.x, LANDMARKS.board.z, [1, 1, 1], '#a8683f', '#f0dfc0', -Math.PI / 4),
  item('library', LANDMARKS.library.x, LANDMARKS.library.z, [12, 6, 9], '#eadfcf', '#5b7a8c'),
  item('bell', LANDMARKS.bell.x, LANDMARKS.bell.z, [1, 1, 1], '#9a6a43', '#c8553d'),
  item('stall', LANDMARKS.stall.x, LANDMARKS.stall.z, [1, 1, 1], '#a8683f', '#5b7a8c', Math.atan2(-LANDMARKS.stall.x, -LANDMARKS.stall.z)),
  item('notebox', LANDMARKS.noteBox.x, LANDMARKS.noteBox.z, [1, 1, 1], '#8a5f3e', '#c8553d', Math.atan2(-LANDMARKS.noteBox.x, -LANDMARKS.noteBox.z)),
  item('portal', LANDMARKS.portal.x, LANDMARKS.portal.z, [1, 1, 1], '#d2cabd', '#ffcf8a'),
  house(rng, 14, -24), house(rng, 25, -15), house(rng, -14, 20), house(rng, -24.5, 12), house(rng, -25, 24),
  ...lampRing(TOWN_PLAZA_RADIUS - 0.6, 8, Math.PI / 8),
  ...[-1, 1].flatMap((s) => [
    item('fence', LANDMARKS.lawn.x, LANDMARKS.lawn.z + s * LANDMARKS.lawn.half, [21, 1, 1], '#c9a77a'),
    item('fence', LANDMARKS.lawn.x + LANDMARKS.lawn.half, LANDMARKS.lawn.z + s * 5.6, [9.8, 1, 1], '#c9a77a', '', Math.PI / 2),
  ]),
];

const HOUSE_SLOTS: readonly (readonly [number, number])[] = [
  [13, 13], [25, 12], [13, 25], [-13, 13], [-25, 12], [-13, 25],
  [13, -13], [25, -12], [13, -25], [-13, -13], [-25, -12], [-13, -25],
];

const countrysideItems = (rng: Rng): LayoutItem[] => {
  const density = between(rng, 0.15, 0.7);
  return [
    item('portal', 0, -3.5, [1, 1, 1], '#d2cabd', '#ffcf8a'),
    ...lampRing(SMALL_PLAZA_RADIUS - 0.4, 4, Math.PI / 4),
    ...HOUSE_SLOTS.filter(() => rng() < density).map(([x, z]) =>
      house(rng, x + between(rng, -1, 1), z + between(rng, -1, 1))),
  ];
};

/** 四个象限里各有一处能放下地块的位置；中心区块固定用东南草坪 */
const PLOT_CORNERS: readonly PlotCorner[] = [{ x: 11, z: 10 }, { x: -27, z: 10 }, { x: 11, z: -26 }, { x: -27, z: -26 }];
const PLOT_MARGIN = 0.8;
const isOnPlot = (it: LayoutItem, plot: PlotCorner, margin: number): boolean => {
  const c = colliderOf(it);
  const [hx, hz] = c?.type === 'box' || c?.type === 'obb' ? [c.hx, c.hz] : [c?.type === 'circle' ? c.r : 0, c?.type === 'circle' ? c.r : 0];
  return it.x + hx > plot.x - margin && it.x - hx < plot.x + PLOT_SIZE + margin && it.z + hz > plot.z - margin && it.z - hz < plot.z + PLOT_SIZE + margin;
};
/** 选房子最少的一角留作地块，尽量不动原有街景 */
const choosePlot = (base: readonly LayoutItem[], isTown: boolean): PlotCorner => {
  if (isTown) return PLOT_CORNERS[0]!;
  const crowding = (plot: PlotCorner) => base.filter((it) => isOnPlot(it, plot, PLOT_MARGIN)).length;
  return PLOT_CORNERS.reduce((best, plot) => (crowding(plot) < crowding(best) ? plot : best));
};

const isBlocked = (x: number, z: number, margin: number, plaza: number, isTown: boolean, colliders: Collider[]) => {
  if (Math.abs(x) < ROAD_HALF_WIDTH + margin || Math.abs(z) < ROAD_HALF_WIDTH + margin) return true;
  if (Math.hypot(x, z) < plaza + margin) return true;
  const { lawn, libraryDoor } = LANDMARKS;
  if (isTown && Math.abs(x - lawn.x) < lawn.half + 1 && Math.abs(z - lawn.z) < lawn.half + 1) return true;
  if (isTown && Math.hypot(x - libraryDoor.x, z - libraryDoor.z) < 4) return true;
  return colliders.some((c) =>
    c.type === 'circle'
      ? Math.hypot(x - c.x, z - c.z) < c.r + margin
      : Math.abs(x - c.x) < c.hx + margin && Math.abs(z - c.z) < c.hz + margin);
};

const SCATTER: readonly { kind: 'tree' | 'pine' | 'bush' | 'rock' | 'flowers'; count: number; margin: number; min: number; max: number }[] = [
  { kind: 'tree', count: 22, margin: 1.6, min: 0.8, max: 1.5 },
  { kind: 'pine', count: 12, margin: 1.4, min: 0.8, max: 1.6 },
  { kind: 'bush', count: 18, margin: 0.9, min: 0.6, max: 1.2 },
  { kind: 'rock', count: 6, margin: 1, min: 0.4, max: 1.1 },
  { kind: 'flowers', count: 20, margin: 0.4, min: 0.7, max: 1.2 },
];

/** 位置沿用统一的撒点，品种、颜色与疏密由所在区域决定 */
const localize = (rng: Rng, biome: Biome, it: LayoutItem): LayoutItem[] => {
  const [roll, isKept] = [rng(), rng() < biome.density];
  const from = (list: readonly string[]) => list[Math.floor(roll * list.length)]!;
  switch (it.kind) {
    case 'tree': return isKept ? [{ ...it, kind: biome.broad === 'oak' ? 'tree' : biome.broad, color: from(biome.leaves) }] : [];
    case 'pine': return isKept ? [{ ...it, kind: biome.needle === 'oak' ? 'tree' : biome.needle, color: from(biome.needles) }] : [];
    case 'bush': return isKept && biome.grass > 0.3 ? [{ ...it, color: from(biome.leaves) }] : [];
    case 'rock': return [{ ...it, color: biome.rock }];
    case 'flowers': return isKept ? [{ ...it, color: from(biome.flowers) }] : [];
    case 'house': return [{ ...it, color: from(biome.walls), accent: biome.roofs[Math.floor(rng() * biome.roofs.length)]!, roof: biome.roof }];
    default: return [it];
  }
};

/** 稀有景观占用一整个象限的中央，那里原有的房子让位；不会占用方块地块 */
const wonderFor = (rng: Rng, biome: Biome, plot: PlotCorner): WonderSite | null => {
  if (rng() > WONDER_CHANCE) return null;
  const corner = choose(rng, PLOT_CORNERS.filter((c) => c !== plot));
  const kind = choose(rng, biome.wonders);
  return { kind, x: corner.x + PLOT_SIZE / 2, z: corner.z + PLOT_SIZE / 2, r: kind === 'pond' ? POND_RADIUS : WONDER_RADIUS };
};

/** 以区块中心为原点的局部坐标布局 */
export const generateLayout = (key: ChunkKey): ChunkLayout => {
  const [cx, cz] = parseChunkKey(key);
  const rng = mulberry32(hashSeed(TOWN_SEED, cx, cz));
  const isTown = key === '0_0';
  const plazaRadius = isTown ? TOWN_PLAZA_RADIUS : SMALL_PLAZA_RADIUS;
  const planned = isTown ? townItems(rng) : countrysideItems(rng);
  const plot = choosePlot(planned, isTown);
  const { biome } = regionOf(key);
  const local = mulberry32(hashSeed(TOWN_SEED, cx, cz, 404));
  const wonder = isTown ? null : wonderFor(local, biome, plot);
  const isInWonder = (it: LayoutItem) => !!wonder && Math.hypot(it.x - wonder.x, it.z - wonder.z) < wonder.r + (it.kind === 'house' ? 4.5 : 0.8);
  const base = isTown ? planned : planned.filter((it) => !isOnPlot(it, plot, PLOT_MARGIN) && !isInWonder(it));
  const blockers = base.map(colliderOf).filter((c) => c !== null);
  const half = CHUNK_SIZE / 2 - 1;
  const scattered = SCATTER.flatMap(({ kind, count, margin, min, max }) =>
    Array.from({ length: count }, () => {
      const x = between(rng, -half, half);
      const z = between(rng, -half, half);
      const s = between(rng, min, max);
      if (kind !== 'pine' && kind !== 'rock') rng(); // 保持撒点次序不变
      return item(kind, x, z, [s, s, s], '#ffffff', '#ffffff', rng() * Math.PI * 2);
    }).filter((it) => !isBlocked(it.x, it.z, margin, plazaRadius, isTown, blockers) && !isOnPlot(it, plot, margin) && !isInWonder(it)));
  const items = [
    ...(isTown ? base : base.flatMap((it) => localize(local, biome, it))),
    ...scattered.flatMap((it) => localize(local, biome, it)),
    ...(wonder ? [{ ...item('wonder', wonder.x, wonder.z, [1, 1, 1], wonder.kind === 'spire' ? biome.spire : choose(local, biome.leaves), biome.rock), wonder: wonder.kind }] : []),
  ];
  const homes = items.filter(isRoom);
  return {
    key, items, plazaRadius, plot, wonder,
    colliders: items.flatMap(obstaclesOf),
    footprints: items.map(colliderOf).filter((c) => c !== null),
    rooms: homes.map((it) => turnSlab({ x: 0, z: 0, hx: it.size[0] / 2, hz: it.size[2] / 2 }, it.x, it.z, it.rotY)),
    seats: homes.flatMap((it) => roomSeats(it.kind, it.size).map((s) => turnSeat(s, it.x, it.z, it.rotY))),
  };
};

export { setPlotWalls } from './blockWalls';

const cache = new BoundedLruCache<ChunkKey, ChunkLayout>(MAX_CHUNK_CACHE_ENTRIES);
export const layoutCacheSize = (): number => cache.size;
export const layoutOf = (key: ChunkKey): ChunkLayout => {
  const cached = cache.get(key);
  if (cached) return cached;
  const layout = generateLayout(key);
  cache.set(key, layout);
  return layout;
};

export const plotOf = (key: ChunkKey): PlotCorner => layoutOf(key).plot;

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
