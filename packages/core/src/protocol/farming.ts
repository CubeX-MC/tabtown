import type { ChunkKey, PeerId } from '../adapters/index.js';
import type { ItemId } from './items.js';
import { WORLD_COORD_LIMIT } from './world.js';
import { REACH } from './reach.js';
import { isRecentOps } from './sharedOps.js';

/**
 * Pure-timestamp crop farming. Growth is never ticked onto the wire:
 * callers evaluate `{ plantedAt, wateredAt, lastHarvestedAt }` at `nowMs`.
 * Zero DOM.
 */

export const CROP_TYPES = ['wheat', 'herb', 'berry'] as const;
export type CropType = (typeof CROP_TYPES)[number];

export const WATER_BONUS_MS = 120_000;
export const WATER_SPEED = 1.6;
export const PLANT_RANGE_M = 3.2;
export const CROP_REACH_M = REACH.crop;
export const MAX_CROPS_PER_CHUNK = 32;
export const FOUNTAIN_BLOCK_R = 4.2;
export const SYSTEM_FARM_PEER: PeerId = '0'.repeat(64);

export interface CropConfig {
  type: CropType;
  growthMs: number;
  perennial: boolean;
  regrowMs: number;
  seedItem: ItemId;
  yieldItems: ReadonlyArray<{ itemId: ItemId; qty: number }>;
  labelEn: string;
  labelZh: string;
}

export const CROP_CONFIGS: Record<CropType, CropConfig> = {
  wheat: {
    type: 'wheat',
    growthMs: 180_000,
    perennial: false,
    regrowMs: 0,
    seedItem: 'wheat_seed',
    yieldItems: [{ itemId: 'wheat', qty: 2 }, { itemId: 'wheat_seed', qty: 2 }],
    labelEn: 'Wheat',
    labelZh: '小麦',
  },
  herb: {
    type: 'herb',
    growthMs: 210_000,
    perennial: false,
    regrowMs: 0,
    seedItem: 'herb_seed',
    yieldItems: [{ itemId: 'herb', qty: 2 }, { itemId: 'herb_seed', qty: 1 }],
    labelEn: 'Herb',
    labelZh: '药草',
  },
  berry: {
    type: 'berry',
    growthMs: 240_000,
    perennial: true,
    regrowMs: 120_000,
    seedItem: 'berry',
    yieldItems: [{ itemId: 'berry', qty: 3 }],
    labelEn: 'Berry Bush',
    labelZh: '浆果丛',
  },
};

export interface CropPlotRecord {
  id: string;
  chunkKey: ChunkKey;
  x: number;
  z: number;
  cropType: CropType;
  plantedAt: number;
  wateredAt?: number;
  lastHarvestedAt?: number;
  plantedBy: PeerId;
  /** Empty tilled soil after a non-perennial harvest. Seeds stay hidden. */
  cleared?: boolean;
  createdAt: number;
  authorPeerId: PeerId;
  /** Receipts of the latest writes (see sharedOps.ts). */
  recentOps?: string[];
}

export interface CropStageView {
  stage: 0 | 1 | 2 | 3;
  progress01: number;
  isRipe: boolean;
  isWatered: boolean;
}

export const isCropType = (v: unknown): v is CropType =>
  typeof v === 'string' && (CROP_TYPES as readonly string[]).includes(v);

export const seedItemForCrop = (cropType: CropType): ItemId => CROP_CONFIGS[cropType].seedItem;

export const cropTypeForSeed = (itemId: string): CropType | null => {
  if (itemId === 'wheat_seed') return 'wheat';
  if (itemId === 'herb_seed') return 'herb';
  if (itemId === 'berry') return 'berry';
  return null;
};

const isChunk = (v: unknown): v is ChunkKey => typeof v === 'string' && /^-?\d{1,3}_-?\d{1,3}$/.test(v);
const isId = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= 64 && !/[\s\0]/.test(v);
const isPeer = (v: unknown): v is PeerId => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export const isCropPlotRecord = (v: unknown): v is CropPlotRecord => {
  const p = v as Partial<CropPlotRecord> | null;
  return !!p && isId(p.id) && isChunk(p.chunkKey) && isFiniteNum(p.x) && isFiniteNum(p.z) &&
    isCropType(p.cropType) && isFiniteNum(p.plantedAt) && isPeer(p.plantedBy) &&
    isFiniteNum(p.createdAt) && isPeer(p.authorPeerId) &&
    (p.wateredAt === undefined || isFiniteNum(p.wateredAt)) &&
    (p.lastHarvestedAt === undefined || isFiniteNum(p.lastHarvestedAt)) &&
    (p.cleared === undefined || typeof p.cleared === 'boolean') &&
    isRecentOps(p.recentOps);
};

/** Integrate 1.0× dry time and 1.6× watered time from `fromMs` to `toMs`. */
export const wateredGrowthMs = (fromMs: number, toMs: number, wateredAt?: number): number => {
  if (toMs <= fromMs) return 0;
  if (wateredAt === undefined) return toMs - fromMs;
  const waterStart = Math.max(fromMs, wateredAt);
  const waterEnd = Math.min(toMs, wateredAt + WATER_BONUS_MS);
  const watered = Math.max(0, waterEnd - waterStart);
  const dry = (toMs - fromMs) - watered;
  return dry + watered * WATER_SPEED;
};

export const isCropWatered = (plot: Pick<CropPlotRecord, 'wateredAt'>, nowMs: number): boolean =>
  typeof plot.wateredAt === 'number' && nowMs >= plot.wateredAt && nowMs < plot.wateredAt + WATER_BONUS_MS;

const stageOfProgress = (progress01: number): 0 | 1 | 2 | 3 => {
  if (progress01 >= 1) return 3;
  if (progress01 >= 0.66) return 2;
  if (progress01 >= 0.33) return 1;
  return 0;
};

export const evaluateCropStage = (plot: CropPlotRecord, nowMs: number): CropStageView => {
  const isWatered = isCropWatered(plot, nowMs);
  if (plot.cleared) return { stage: 0, progress01: 0, isRipe: false, isWatered };

  const cfg = CROP_CONFIGS[plot.cropType];
  if (cfg.perennial && typeof plot.lastHarvestedAt === 'number') {
    const grown = wateredGrowthMs(plot.lastHarvestedAt, nowMs, plot.wateredAt);
    const progress01 = Math.max(0, Math.min(1, grown / cfg.regrowMs));
    if (progress01 >= 1) return { stage: 3, progress01: 1, isRipe: true, isWatered };
    return { stage: 2, progress01: 0.66 + progress01 * 0.33, isRipe: false, isWatered };
  }

  const grown = wateredGrowthMs(plot.plantedAt, nowMs, plot.wateredAt);
  const progress01 = Math.max(0, Math.min(1, grown / cfg.growthMs));
  const stage = stageOfProgress(progress01);
  return { stage, progress01, isRipe: stage === 3, isWatered };
};

export const isCorePlantable = (chunkKey: ChunkKey, x: number, z: number): boolean => {
  if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > WORLD_COORD_LIMIT || Math.abs(z) > WORLD_COORD_LIMIT) return false;
  if (chunkKey === '0_0' && Math.hypot(x, z) < FOUNTAIN_BLOCK_R) return false;
  return true;
};

export const makeCropPlotId = (chunkKey: ChunkKey, cropType: CropType, planter: string, plantedAt: number, x: number, z: number): string =>
  `farm_${chunkKey}_${cropType}_${planter.slice(0, 8)}_${Math.round(plantedAt)}_${Math.round(x * 10)}_${Math.round(z * 10)}`.slice(0, 64);

/** Deterministic community garden in `0_0`, south-east of the Smallville garden_bed. */
export const SEED_CROP_SPOTS: ReadonlyArray<{ id: string; cropType: CropType; x: number; z: number }> = [
  { id: 'farm_0_0_wheat_1', cropType: 'wheat', x: 8.6, z: 13.4 },
  { id: 'farm_0_0_wheat_2', cropType: 'wheat', x: 10.0, z: 13.4 },
  { id: 'farm_0_0_wheat_3', cropType: 'wheat', x: 11.4, z: 13.4 },
  { id: 'farm_0_0_wheat_4', cropType: 'wheat', x: 8.6, z: 14.8 },
  { id: 'farm_0_0_herb_1', cropType: 'herb', x: 10.0, z: 14.8 },
  { id: 'farm_0_0_herb_2', cropType: 'herb', x: 11.4, z: 14.8 },
  { id: 'farm_0_0_berry_1', cropType: 'berry', x: 12.8, z: 13.4 },
  { id: 'farm_0_0_berry_2', cropType: 'berry', x: 12.8, z: 14.8 },
];

/**
 * Virtual starter plots. `plantedAt` is chosen so a freshly loaded town sees
 * mixed stages, while two peers still share the same deterministic IDs.
 */
export const generateSeedCrops = (chunkKey: ChunkKey, _nowMs = 0, existingIds: ReadonlySet<string> = new Set()): CropPlotRecord[] => {
  if (chunkKey !== '0_0') return [];
  const plantedAt = 1;
  return SEED_CROP_SPOTS.filter((s) => !existingIds.has(s.id)).map((s) => ({
    id: s.id,
    chunkKey,
    x: s.x,
    z: s.z,
    cropType: s.cropType,
    plantedAt,
    plantedBy: SYSTEM_FARM_PEER,
    createdAt: plantedAt,
    authorPeerId: SYSTEM_FARM_PEER,
  }));
};

export const composeCropPlots = (
  stored: readonly CropPlotRecord[],
  chunkKey: ChunkKey,
  nowMs = Date.now(),
): CropPlotRecord[] => {
  const byId = new Map<string, CropPlotRecord>();
  for (const seed of generateSeedCrops(chunkKey, nowMs)) byId.set(seed.id, seed);
  for (const rec of stored) {
    if (rec.chunkKey !== chunkKey) continue;
    const prev = byId.get(rec.id);
    if (!prev || rec.createdAt >= prev.createdAt) byId.set(rec.id, rec);
  }
  return [...byId.values()].filter((p) => !p.cleared).slice(0, MAX_CROPS_PER_CHUNK);
};

export const harvestYieldsOf = (plot: CropPlotRecord): ReadonlyArray<{ itemId: ItemId; qty: number }> =>
  CROP_CONFIGS[plot.cropType].yieldItems;

export const applyHarvestPlot = (plot: CropPlotRecord, nowMs: number, actorPeerId: PeerId): CropPlotRecord => {
  const cfg = CROP_CONFIGS[plot.cropType];
  if (cfg.perennial) {
    return {
      ...plot,
      lastHarvestedAt: nowMs,
      wateredAt: undefined,
      createdAt: nowMs,
      authorPeerId: actorPeerId,
    };
  }
  return {
    ...plot,
    cleared: true,
    lastHarvestedAt: nowMs,
    createdAt: nowMs,
    authorPeerId: actorPeerId,
  };
};

export const canHarvestPlot = (plot: CropPlotRecord, nowMs: number): { ok: true } | { ok: false; error: string } => {
  if (plot.cleared) return { ok: false, error: 'empty_plot' };
  if (!evaluateCropStage(plot, nowMs).isRipe) return { ok: false, error: 'unripe' };
  return { ok: true };
};
