import { actors } from '../state/actors';
import type { ChunkKey, PlacedProp } from '../types/protocol';
import { chunkAt, chunkCenter, parseChunkKey, TOWN_SEED } from '../types/world';
import { layoutOf } from './layout';
import { between, hashSeed, mulberry32, type Rng } from './random';
import { isClear } from './route';

/**
 * 环境生物的行为。只在各人本机运行：不是角色、不占网络、不说话。
 * 落脚点由公共时钟与区块种子决定，所以大家看到的猫大致在同一个地方。
 */
export interface Spot {
  x: number;
  z: number;
}
const dist = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);

const CAT_EPOCH_S = 45;
const NEW_BUILD_MS = 24 * 3_600_000;
const CIRCLE_RADIUS_M = 5;
const TRIES = 12;

export const rngFor = (chunk: ChunkKey, epoch: number, salt: number): Rng => {
  const [cx, cz] = parseChunkKey(chunk);
  return mulberry32(hashSeed(TOWN_SEED, cx, cz, epoch, salt));
};
/** 附近一处站得下的空地 */
const clearNear = (at: Spot, min: number, max: number, rng: Rng): Spot | null => {
  for (let i = 0; i < TRIES; i += 1) {
    const angle = rng() * Math.PI * 2;
    const r = between(rng, min, max);
    const spot = { x: at.x + Math.sin(angle) * r, z: at.z + Math.cos(angle) * r };
    if (isClear(spot.x, spot.z)) return spot;
  }
  return null;
};

/** 正有两人以上在聊天的地方 */
export const chatCircle = (now: number): Spot | null => {
  const talking = [...actors.values()].filter((a) => a.kind !== 'sprite' && a.bubble && now < a.bubbleUntil);
  const speaker = talking.find((t) => [...actors.values()].some((a) => a !== t && a.kind !== 'sprite' && dist(a.pos, t.pos) < CIRCLE_RADIUS_M));
  return speaker ? { x: speaker.pos.x, z: speaker.pos.z } : null;
};

export interface CatSeat extends Spot {
  /** 朝着什么坐下 */
  look: Spot;
}
/** 猫去哪儿坐：聊得热闹的人堆边，其次新盖好的东西旁，否则在广场上换着地方晒太阳 */
export const catSeat = (chunk: ChunkKey, props: readonly PlacedProp[], seconds: number, circle: Spot | null, now: number): CatSeat => {
  const rng = rngFor(chunk, Math.floor(seconds / CAT_EPOCH_S), 11);
  const center = chunkCenter(chunk);
  const newest = props
    .filter((p) => chunkAt(p.pos) === chunk && now - p.createdAt < NEW_BUILD_MS)
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  const isBored = rng() < 0.3; // 猫嘛
  const look = circle ?? (newest && !isBored ? { x: newest.pos.x, z: newest.pos.z } : null);
  const spot = look && clearNear(look, 1.4, 2.4, rng);
  if (look && spot) return { ...spot, look };
  const radius = layoutOf(chunk).plazaRadius;
  return { ...(clearNear(center, radius * 0.45, radius - 1.5, rng) ?? center), look: center };
};

// ---------- 鸟 ----------
export const BIRD_COUNT = 7;
const STARTLE_M = 3.2;
const FLIGHT_S = 2.6;
const FLIGHT_HEIGHT = 5.5;
const FLOCK_RADIUS_M = 2.2;

export interface Bird extends Spot {
  y: number;
  rotY: number;
  /** 翅膀张开的程度与拍动 */
  wing: number;
  flight: { from: Spot; to: Spot; at: number } | null;
}
/** 一群鸟落在广场的哪一处；换地方时整群一起飞 */
export const flockSpot = (chunk: ChunkKey, turn: number): Spot => {
  const radius = layoutOf(chunk).plazaRadius;
  const center = chunkCenter(chunk);
  return clearNear(center, radius * 0.4, radius + 3, rngFor(chunk, turn, 23)) ?? center;
};
export const perchOf = (flock: Spot, index: number): Spot => {
  const angle = index * 2.4;
  const r = FLOCK_RADIUS_M * Math.sqrt((index + 0.5) / BIRD_COUNT);
  return { x: flock.x + Math.cos(angle) * r, z: flock.z + Math.sin(angle) * r };
};
export const createBird = (flock: Spot, index: number): Bird => ({ ...perchOf(flock, index), y: 0, rotY: index * 1.7, wing: 0, flight: null });

/** 有人走得太近，或者群里别的鸟已经飞了 */
export const isStartled = (birds: readonly Bird[], walkers: readonly Spot[]): boolean =>
  birds.some((b) => !b.flight && walkers.some((w) => dist(w, b) < STARTLE_M));

export const takeOff = (birds: readonly Bird[], flock: Spot, t: number): Bird[] =>
  birds.map((b, i) => ({ ...b, flight: { from: { x: b.x, z: b.z }, to: perchOf(flock, i), at: t + i * 0.05 } }));

/** 推进到时刻 t；原地时低头啄食、偶尔蹦一下 */
export const poseBird = (bird: Bird, index: number, t: number): Bird => {
  const { flight } = bird;
  if (!flight || t < flight.at) {
    const beat = (t * 0.6 + index * 0.37) % 1;
    return { ...bird, y: beat > 0.93 ? Math.sin(((beat - 0.93) / 0.07) * Math.PI) * 0.12 : 0, wing: 0 };
  }
  const k = Math.min(1, (t - flight.at) / FLIGHT_S);
  const eased = k * k * (3 - 2 * k);
  const dx = flight.to.x - flight.from.x;
  const dz = flight.to.z - flight.from.z;
  return {
    x: flight.from.x + dx * eased, z: flight.from.z + dz * eased, y: Math.sin(k * Math.PI) ** 0.7 * FLIGHT_HEIGHT,
    rotY: Math.atan2(dx, dz), wing: k < 1 ? 0.35 + Math.sin(t * 26 + index) * 0.95 : 0, flight: k < 1 ? flight : null,
  };
};
