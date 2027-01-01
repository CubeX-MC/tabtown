import type { ChunkKey, PeerId } from '../adapters/index.js';
import type { ItemId } from './items.js';
import { MAX_ANIMALS_PER_CHUNK } from './limits.js';
import { REACH } from './reach.js';
import { isRecentOps } from './sharedOps.js';

export { MAX_ANIMALS_PER_CHUNK };

/**
 * Low-frequency animal ecology: breeding, shepherd election, carrying capacity.
 * Wander waypoints stay off Yjs. Zero DOM.
 */

export const ANIMAL_SPECIES = ['chicken', 'sheep', 'rabbit', 'boar'] as const;
export type AnimalSpecies = (typeof ANIMAL_SPECIES)[number];

export const FEED_RANGE_M = REACH.animal;
export const HUNT_RANGE_M = REACH.animal;
export const COLLECT_RANGE_M = REACH.animal;
export const LOVE_MS = 45_000;
export const BREED_COOLDOWN_MS = 180_000;
export const BREED_RANGE_M = 3.2;
export const HUNT_DAMAGE = 15;
export const BOAR_RETALIATION = 8;
export const WAYPOINT_INTERVAL_MS = 4_000;
export const RECOVERY_WAIT_MS = 300_000;
export const RECOVERY_POP_BELOW = 3;
export const BABY_FEED_GROWTH_CUT = 0.2;

export interface AnimalSpec {
  species: AnimalSpecies;
  hp: number;
  favoriteFood: readonly ItemId[];
  peacefulYield?: { itemId: ItemId; qty: number; cooldownMs: number };
  huntDrop: { itemId: ItemId; qty: number };
  babyGrowthMs: number;
  retaliate: number;
  wanderM: number;
  labelEn: string;
  labelZh: string;
}

export const ANIMAL_SPECS: Record<AnimalSpecies, AnimalSpec> = {
  chicken: {
    species: 'chicken', hp: 20, favoriteFood: ['wheat_seed'],
    peacefulYield: { itemId: 'egg', qty: 1, cooldownMs: 150_000 },
    huntDrop: { itemId: 'raw_meat', qty: 1 }, babyGrowthMs: 180_000, retaliate: 0, wanderM: 4.5,
    labelEn: 'Chicken', labelZh: '小鸡',
  },
  sheep: {
    species: 'sheep', hp: 40, favoriteFood: ['wheat'],
    peacefulYield: { itemId: 'wool', qty: 2, cooldownMs: 180_000 },
    huntDrop: { itemId: 'raw_meat', qty: 2 }, babyGrowthMs: 240_000, retaliate: 0, wanderM: 5.2,
    labelEn: 'Sheep', labelZh: '绵羊',
  },
  rabbit: {
    species: 'rabbit', hp: 15, favoriteFood: ['berry', 'herb'],
    huntDrop: { itemId: 'raw_meat', qty: 1 }, babyGrowthMs: 150_000, retaliate: 0, wanderM: 6.4,
    labelEn: 'Rabbit', labelZh: '兔子',
  },
  boar: {
    species: 'boar', hp: 55, favoriteFood: ['berry'],
    huntDrop: { itemId: 'raw_meat', qty: 3 }, babyGrowthMs: 240_000, retaliate: BOAR_RETALIATION, wanderM: 5.8,
    labelEn: 'Boar', labelZh: '野猪',
  },
};

export interface AnimalRecord {
  id: string;
  chunkKey: ChunkKey;
  species: AnimalSpecies;
  x: number;
  z: number;
  homeX: number;
  homeZ: number;
  hp: number;
  maxHp: number;
  bornAt: number;
  adultAt: number;
  lastFedAt?: number;
  loveUntil?: number;
  lastBredAt?: number;
  lastYieldAt?: number;
  woolReady?: boolean;
  alive: boolean;
  createdAt: number;
  authorPeerId: PeerId;
  /** Receipts of the latest writes (see sharedOps.ts). */
  recentOps?: string[];
}

export interface ShepherdPeer {
  peerId: PeerId;
  isDaemon?: boolean;
}

export interface AnimalWaypoint {
  id: string;
  x: number;
  z: number;
}

const isChunk = (v: unknown): v is ChunkKey => typeof v === 'string' && /^-?\d{1,3}_-?\d{1,3}$/.test(v);
const isId = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= 64 && !/[\s\0]/.test(v);
const isPeer = (v: unknown): v is PeerId => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export const isAnimalSpecies = (v: unknown): v is AnimalSpecies =>
  typeof v === 'string' && (ANIMAL_SPECIES as readonly string[]).includes(v);

export const isAnimalRecord = (v: unknown): v is AnimalRecord => {
  const a = v as Partial<AnimalRecord> | null;
  if (!a || !isId(a.id) || !isChunk(a.chunkKey) || !isAnimalSpecies(a.species)) return false;
  if (!isFiniteNum(a.x) || !isFiniteNum(a.z) || !isFiniteNum(a.homeX) || !isFiniteNum(a.homeZ)) return false;
  if (!isFiniteNum(a.hp) || !isFiniteNum(a.maxHp) || a.maxHp <= 0 || a.hp < 0 || a.hp > a.maxHp + 1) return false;
  if (!isFiniteNum(a.bornAt) || !isFiniteNum(a.adultAt) || typeof a.alive !== 'boolean') return false;
  if (!isFiniteNum(a.createdAt) || !isPeer(a.authorPeerId)) return false;
  const opt = (n: unknown) => n === undefined || isFiniteNum(n);
  return opt(a.lastFedAt) && opt(a.loveUntil) && opt(a.lastBredAt) && opt(a.lastYieldAt) &&
    (a.woolReady === undefined || typeof a.woolReady === 'boolean') &&
    isRecentOps(a.recentOps);
};

export const isAnimalAdult = (animal: Pick<AnimalRecord, 'adultAt' | 'alive'>, nowMs: number): boolean =>
  animal.alive && nowMs >= animal.adultAt;

export const babyScaleAt = (animal: Pick<AnimalRecord, 'bornAt' | 'adultAt'>, nowMs: number): { body: number; head: number } => {
  if (nowMs >= animal.adultAt) return { body: 1, head: 1 };
  const span = Math.max(1, animal.adultAt - animal.bornAt);
  const t = Math.max(0, Math.min(1, (nowMs - animal.bornAt) / span));
  return { body: 0.58 + 0.42 * t, head: 0.78 + 0.22 * t };
};

export const isFavoriteFood = (species: AnimalSpecies, itemId: string): boolean =>
  (ANIMAL_SPECS[species].favoriteFood as readonly string[]).includes(itemId);

export const livingCount = (animals: readonly AnimalRecord[]): number =>
  animals.filter((a) => a.alive).length;

export const canCarryMore = (animals: readonly AnimalRecord[]): boolean =>
  livingCount(animals) < MAX_ANIMALS_PER_CHUNK;

export const capAnimals = (animals: readonly AnimalRecord[]): AnimalRecord[] => {
  const living = animals.filter((a) => a.alive).sort((a, b) => a.bornAt - b.bornAt || a.id.localeCompare(b.id));
  const dead = animals.filter((a) => !a.alive);
  return [...living.slice(0, MAX_ANIMALS_PER_CHUNK), ...dead.slice(-8)];
};

const SYSTEM_PEER: PeerId = '0'.repeat(64);

export const generateSeedAnimals = (chunkKey: ChunkKey, _nowMs = 0, existingIds: ReadonlySet<string> = new Set()): AnimalRecord[] => {
  if (chunkKey !== '0_0') return [];
  const bornAt = 1;
  const adultAt = 1;
  const spots: Array<{ id: string; species: AnimalSpecies; x: number; z: number }> = [
    { id: 'animal_0_0_chicken_1', species: 'chicken', x: 16.2, z: 16.4 },
    { id: 'animal_0_0_chicken_2', species: 'chicken', x: 17.8, z: 17.1 },
    { id: 'animal_0_0_sheep_1', species: 'sheep', x: 20.4, z: 15.6 },
    { id: 'animal_0_0_sheep_2', species: 'sheep', x: 22.0, z: 16.8 },
    { id: 'animal_0_0_rabbit_1', species: 'rabbit', x: -17.2, z: 18.4 },
    { id: 'animal_0_0_rabbit_2', species: 'rabbit', x: -18.6, z: 20.1 },
    { id: 'animal_0_0_boar_1', species: 'boar', x: 26.4, z: 22.2 },
    { id: 'animal_0_0_boar_2', species: 'boar', x: 27.8, z: -22.6 },
  ];
  return spots.filter((s) => !existingIds.has(s.id)).map((s) => {
    const spec = ANIMAL_SPECS[s.species];
    return {
      id: s.id,
      chunkKey,
      species: s.species,
      x: s.x,
      z: s.z,
      homeX: s.x,
      homeZ: s.z,
      hp: spec.hp,
      maxHp: spec.hp,
      bornAt,
      adultAt,
      woolReady: s.species === 'sheep',
      alive: true,
      createdAt: bornAt,
      authorPeerId: SYSTEM_PEER,
    };
  });
};

export const composeAnimals = (
  stored: readonly AnimalRecord[],
  chunkKey: ChunkKey,
  nowMs = Date.now(),
): AnimalRecord[] => {
  const byId = new Map<string, AnimalRecord>();
  for (const seed of generateSeedAnimals(chunkKey, nowMs)) byId.set(seed.id, seed);
  for (const rec of stored) {
    if (rec.chunkKey !== chunkKey) continue;
    const prev = byId.get(rec.id);
    if (!prev || rec.createdAt >= prev.createdAt) byId.set(rec.id, rec);
  }
  return capAnimals([...byId.values()]);
};

export const canBreedPair = (
  a: AnimalRecord,
  b: AnimalRecord,
  animals: readonly AnimalRecord[],
  nowMs: number,
): boolean => {
  if (a.id === b.id || a.species !== b.species || a.chunkKey !== b.chunkKey) return false;
  if (!isAnimalAdult(a, nowMs) || !isAnimalAdult(b, nowMs)) return false;
  if ((a.loveUntil ?? 0) <= nowMs || (b.loveUntil ?? 0) <= nowMs) return false;
  if (Math.hypot(a.x - b.x, a.z - b.z) > BREED_RANGE_M) return false;
  return canCarryMore(animals);
};

export const offspringId = (chunkKey: ChunkKey, species: AnimalSpecies, parentA: string, parentB: string, bornAt: number): string => {
  const [p, q] = parentA < parentB ? [parentA, parentB] : [parentB, parentA];
  return `animal_${chunkKey}_${species}_${p.slice(-6)}_${q.slice(-6)}_${Math.round(bornAt)}`.slice(0, 64);
};

export const createOffspring = (
  a: AnimalRecord,
  b: AnimalRecord,
  nowMs: number,
  authorPeerId: PeerId,
): { baby: AnimalRecord; parentA: AnimalRecord; parentB: AnimalRecord } => {
  const spec = ANIMAL_SPECS[a.species];
  const x = (a.x + b.x) / 2;
  const z = (a.z + b.z) / 2;
  const baby: AnimalRecord = {
    id: offspringId(a.chunkKey, a.species, a.id, b.id, nowMs),
    chunkKey: a.chunkKey,
    species: a.species,
    x, z, homeX: x, homeZ: z,
    hp: Math.max(8, Math.round(spec.hp * 0.5)),
    maxHp: spec.hp,
    bornAt: nowMs,
    adultAt: nowMs + spec.babyGrowthMs,
    woolReady: false,
    alive: true,
    createdAt: nowMs,
    authorPeerId,
  };
  const reset = (p: AnimalRecord): AnimalRecord => ({
    ...p,
    loveUntil: undefined,
    lastBredAt: nowMs,
    createdAt: nowMs,
    authorPeerId,
  });
  return { baby, parentA: reset(a), parentB: reset(b) };
};

export const applyFeedAnimal = (
  animal: AnimalRecord,
  itemId: string,
  nowMs: number,
  authorPeerId: PeerId,
): { ok: true; animal: AnimalRecord } | { ok: false; error: string } => {
  if (!animal.alive) return { ok: false, error: 'dead' };
  if (!isFavoriteFood(animal.species, itemId)) return { ok: false, error: 'wrong_food' };
  if (!isAnimalAdult(animal, nowMs)) {
    const remain = Math.max(0, animal.adultAt - nowMs);
    return {
      ok: true,
      animal: {
        ...animal,
        lastFedAt: nowMs,
        adultAt: nowMs + remain * (1 - BABY_FEED_GROWTH_CUT),
        createdAt: nowMs,
        authorPeerId,
      },
    };
  }
  const cooled = !animal.lastBredAt || nowMs - animal.lastBredAt > BREED_COOLDOWN_MS;
  return {
    ok: true,
    animal: {
      ...animal,
      lastFedAt: nowMs,
      loveUntil: cooled ? nowMs + LOVE_MS : animal.loveUntil,
      createdAt: nowMs,
      authorPeerId,
    },
  };
};

export const yieldReady = (animal: AnimalRecord, nowMs: number): boolean => {
  if (!animal.alive || !isAnimalAdult(animal, nowMs)) return false;
  const spec = ANIMAL_SPECS[animal.species];
  if (!spec.peacefulYield) return false;
  if (animal.species === 'sheep' && animal.woolReady === false) {
    return !!animal.lastYieldAt && nowMs - animal.lastYieldAt >= spec.peacefulYield.cooldownMs;
  }
  if (animal.species === 'chicken') {
    const fedRecently = !!animal.lastFedAt && nowMs - animal.lastFedAt <= spec.peacefulYield.cooldownMs * 2;
    if (!fedRecently && animal.lastYieldAt === undefined) return false;
    if (!animal.lastYieldAt) return fedRecently;
    return nowMs - animal.lastYieldAt >= spec.peacefulYield.cooldownMs;
  }
  if (animal.species === 'sheep' && animal.woolReady !== false) return true;
  if (!animal.lastYieldAt) return false;
  return nowMs - animal.lastYieldAt >= spec.peacefulYield.cooldownMs;
};

export const applyCollectAnimal = (
  animal: AnimalRecord,
  nowMs: number,
  authorPeerId: PeerId,
): { ok: true; animal: AnimalRecord; itemId: ItemId; qty: number } | { ok: false; error: string } => {
  if (!yieldReady(animal, nowMs)) return { ok: false, error: 'not_ready' };
  const spec = ANIMAL_SPECS[animal.species].peacefulYield;
  if (!spec) return { ok: false, error: 'no_yield' };
  return {
    ok: true,
    itemId: spec.itemId,
    qty: spec.qty,
    animal: {
      ...animal,
      lastYieldAt: nowMs,
      woolReady: animal.species === 'sheep' ? false : animal.woolReady,
      createdAt: nowMs,
      authorPeerId,
    },
  };
};

export const applyHuntAnimal = (
  animal: AnimalRecord,
  nowMs: number,
  authorPeerId: PeerId,
): { ok: true; animal: AnimalRecord; died: boolean; drop?: { itemId: ItemId; qty: number }; retaliation: number } | { ok: false; error: string } => {
  if (!animal.alive) return { ok: false, error: 'dead' };
  const hp = animal.hp - HUNT_DAMAGE;
  const died = hp <= 0;
  const spec = ANIMAL_SPECS[animal.species];
  return {
    ok: true,
    died,
    retaliation: spec.retaliate,
    drop: died ? spec.huntDrop : undefined,
    animal: {
      ...animal,
      hp: Math.max(0, hp),
      alive: !died,
      createdAt: nowMs,
      authorPeerId,
    },
  };
};

/** Prefer a tagged daemon peer, otherwise the lexicographically smallest peerId. */
export const electChunkShepherd = (online: readonly (PeerId | ShepherdPeer)[]): PeerId | null => {
  const peers: ShepherdPeer[] = online.map((p) => (typeof p === 'string' ? { peerId: p } : p)).filter((p) => isPeer(p.peerId));
  if (!peers.length) return null;
  const daemons = peers.filter((p) => p.isDaemon).map((p) => p.peerId).sort();
  if (daemons[0]) return daemons[0];
  return [...peers.map((p) => p.peerId)].sort()[0] ?? null;
};

const hash01 = (seed: string, n: number): number => {
  let h = 2166136261;
  const s = `${seed}:${n}`;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10_000) / 10_000;
};

export const nextWanderWaypoint = (
  animal: AnimalRecord,
  nowMs: number,
  mates: readonly AnimalRecord[] = [],
): AnimalWaypoint => {
  const spec = ANIMAL_SPECS[animal.species];
  if ((animal.loveUntil ?? 0) > nowMs) {
    const mate = mates.find((m) => m.id !== animal.id && m.species === animal.species && m.alive && (m.loveUntil ?? 0) > nowMs);
    if (mate) {
      return { id: animal.id, x: (animal.x + mate.x) / 2, z: (animal.z + mate.z) / 2 };
    }
  }
  const tick = Math.floor(nowMs / WAYPOINT_INTERVAL_MS);
  const ang = hash01(animal.id, tick) * Math.PI * 2;
  const dist = 1.2 + hash01(animal.id, tick + 17) * spec.wanderM;
  return {
    id: animal.id,
    x: Math.round((animal.homeX + Math.cos(ang) * dist) * 10) / 10,
    z: Math.round((animal.homeZ + Math.sin(ang) * dist) * 10) / 10,
  };
};

export const recoverySpawn = (
  chunkKey: ChunkKey,
  animals: readonly AnimalRecord[],
  nowMs: number,
  lastEmptyAt: number | undefined,
  authorPeerId: PeerId,
): AnimalRecord | null => {
  if (livingCount(animals) >= RECOVERY_POP_BELOW) return null;
  if (!lastEmptyAt || nowMs - lastEmptyAt < RECOVERY_WAIT_MS) return null;
  if (!canCarryMore(animals)) return null;
  const species: AnimalSpecies = 'rabbit';
  const spec = ANIMAL_SPECS[species];
  const [cx, cz] = chunkKey.split('_').map(Number);
  const edgeX = (cx ?? 0) * 64 + 28;
  const edgeZ = (cz ?? 0) * 64 + 4;
  return {
    id: `animal_${chunkKey}_recover_${Math.floor(nowMs / RECOVERY_WAIT_MS)}`,
    chunkKey,
    species,
    x: edgeX,
    z: edgeZ,
    homeX: edgeX,
    homeZ: edgeZ,
    hp: spec.hp,
    maxHp: spec.hp,
    bornAt: nowMs,
    adultAt: nowMs,
    alive: true,
    createdAt: nowMs,
    authorPeerId,
  };
};

export const findBreedingPairs = (animals: readonly AnimalRecord[], nowMs: number): Array<[AnimalRecord, AnimalRecord]> => {
  const live = animals.filter((a) => a.alive);
  const used = new Set<string>();
  const pairs: Array<[AnimalRecord, AnimalRecord]> = [];
  const sorted = [...live].sort((a, b) => a.id.localeCompare(b.id));
  for (let i = 0; i < sorted.length; i += 1) {
    const a = sorted[i]!;
    if (used.has(a.id)) continue;
    for (let j = i + 1; j < sorted.length; j += 1) {
      const b = sorted[j]!;
      if (used.has(b.id)) continue;
      if (!canBreedPair(a, b, live, nowMs)) continue;
      pairs.push([a, b]);
      used.add(a.id);
      used.add(b.id);
      break;
    }
  }
  return pairs;
};
