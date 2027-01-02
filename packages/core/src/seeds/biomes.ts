import { parseChunkKey, TOWN_SEED } from '../protocol/world.js';
import type { ChunkKey } from '../adapters/index.js';
import { choose, hashSeed, mulberry32, type Rng } from './random.js';
import { BoundedLruCache, MAX_CHUNK_CACHE_ENTRIES } from './boundedCache.js';

/**
 * 区域特征：整个世界只由种子和坐标算出来，每个人看到的都一样，不经过网络。
 * 先按散布的“区域中心”划分群落，再让每个区域在群落的基调上各自偏移，两片雪原也不会雷同。
 */
export type Rgb = readonly [number, number, number];
export type BiomeId = 'meadow' | 'maple' | 'blossom' | 'dune' | 'frost' | 'fungal' | 'crystal' | 'tropic' | 'ash' | 'lavender';
export type Species = 'oak' | 'pine' | 'palm' | 'cactus' | 'mushroom' | 'crystal' | 'deadtree' | 'acacia' | 'birch';
export type RoofStyle = 'gable' | 'snowy' | 'flat' | 'dome' | 'cap' | 'thatch' | 'tall';
export type MoteKind = 'pollen' | 'leaf' | 'petal' | 'snow' | 'dust' | 'spore' | 'spark' | 'ember';
export type Wonder = 'pond' | 'monolith' | 'ruins' | 'arch' | 'ribs' | 'windmill' | 'elder' | 'spire';

export interface Biome {
  /** 草地的暗处与亮处，线性颜色 */
  low: Rgb;
  high: Rgb;
  /** 石板路 */
  stone: Rgb;
  /** 沙纹与雪光的强度 */
  sand: number;
  snow: number;
  /** 草丛的疏密与高矮 */
  grass: number;
  grassHeight: number;
  relief: number;
  shape: 'soft' | 'dune' | 'crag';
  /** 阔叶与针叶位置各自换成什么 */
  broad: Species;
  needle: Species;
  leaves: readonly string[];
  needles: readonly string[];
  /** 保留多少棵 */
  density: number;
  flowers: readonly string[];
  rock: string;
  walls: readonly string[];
  roofs: readonly string[];
  roof: RoofStyle;
  sky: string;
  skyMix: number;
  mote: MoteKind;
  wonders: readonly Wonder[];
  /** 晶簇的颜色 */
  spire: string;
}

const HOME_WALLS = ['#f6ecdc', '#f2e4cd', '#f1eae0', '#ead6c1', '#efe6d8'] as const;
const HOME_ROOFS = ['#d18d7b', '#c99c80', '#8aa6ba', '#a190a0', '#d9b680'] as const;
const FLOWERS = ['#e07a5f', '#f2cc8f', '#d96c8a', '#f7f3e9'] as const;

export const BIOMES: Record<BiomeId, Biome> = {
  meadow: {
    low: [0.19, 0.35, 0.14], high: [0.45, 0.55, 0.23], stone: [0.68, 0.6, 0.47], sand: 0, snow: 0, grass: 1, grassHeight: 1, relief: 1.5, shape: 'soft',
    broad: 'oak', needle: 'pine', leaves: ['#6d9a4f', '#7fa855', '#5c8a52', '#94ad4e', '#c99a45'], needles: ['#4f7a5a'], density: 1, flowers: FLOWERS, rock: '#a39b8f',
    walls: HOME_WALLS, roofs: HOME_ROOFS, roof: 'gable', sky: '#cfe6ea', skyMix: 0, mote: 'pollen', wonders: ['pond', 'windmill', 'elder'], spire: '#8fd8f0',
  },
  maple: {
    low: [0.3, 0.26, 0.07], high: [0.55, 0.42, 0.12], stone: [0.5, 0.4, 0.3], sand: 0, snow: 0, grass: 0.85, grassHeight: 1.1, relief: 2.3, shape: 'soft',
    broad: 'oak', needle: 'birch', leaves: ['#d2622a', '#e08a2e', '#c23b2a', '#e0b03a', '#a8442c'], needles: ['#e3b23c', '#d99a2e'], density: 1, flowers: ['#e8b04a', '#f7f3e9', '#c8553d'], rock: '#9b8a7a',
    walls: ['#e6cfa8', '#d8b78c', '#c99f74'], roofs: ['#6b4a3a', '#8a4a34', '#5a5148'], roof: 'tall', sky: '#ffdcae', skyMix: 0.34, mote: 'leaf', wonders: ['elder', 'ruins', 'pond', 'windmill'], spire: '#8fd8f0',
  },
  blossom: {
    low: [0.17, 0.36, 0.14], high: [0.42, 0.56, 0.24], stone: [0.62, 0.58, 0.54], sand: 0, snow: 0, grass: 0.95, grassHeight: 0.85, relief: 1.7, shape: 'soft',
    broad: 'oak', needle: 'birch', leaves: ['#f3a9c0', '#f7c4d4', '#ea8fae', '#fbdde6'], needles: ['#9cc27a', '#f3b6c9'], density: 1, flowers: ['#ffffff', '#f7c4d4', '#d96c8a'], rock: '#a8a5a8',
    walls: ['#f5efe6', '#efe3d8', '#e9d7cf'], roofs: ['#3f4a5e', '#5a4a5c', '#46605f'], roof: 'tall', sky: '#ffdfe9', skyMix: 0.34, mote: 'petal', wonders: ['pond', 'elder', 'arch'], spire: '#8fd8f0',
  },
  dune: {
    low: [0.62, 0.42, 0.2], high: [0.83, 0.62, 0.34], stone: [0.64, 0.46, 0.28], sand: 1, snow: 0, grass: 0.07, grassHeight: 1.15, relief: 3, shape: 'dune',
    broad: 'acacia', needle: 'cactus', leaves: ['#8a9a4a', '#a3a850', '#7a8f4e'], needles: ['#5f8f56', '#4f7f52'], density: 0.42, flowers: ['#e0564a', '#f2a63c'], rock: '#c58f5e',
    walls: ['#e3bd86', '#d9ab70', '#eccf9f'], roofs: ['#c98a52', '#3f8a8b', '#b5653f'], roof: 'flat', sky: '#ffdfae', skyMix: 0.42, mote: 'dust', wonders: ['ribs', 'arch', 'ruins', 'pond'], spire: '#8fd8f0',
  },
  frost: {
    low: [0.56, 0.66, 0.8], high: [0.84, 0.89, 0.95], stone: [0.5, 0.53, 0.58], sand: 0, snow: 1, grass: 0.05, grassHeight: 0.8, relief: 2.8, shape: 'soft',
    broad: 'deadtree', needle: 'pine', leaves: ['#cfdbe6', '#b8c8d6'], needles: ['#5d8791', '#4c7480', '#e6eef4'], density: 0.8, flowers: ['#bfe0f5', '#e6eef4'], rock: '#8b97a5',
    walls: ['#b98d66', '#a67a55', '#8f6b4c'], roofs: ['#5b6f86', '#6b5560', '#46596b'], roof: 'snowy', sky: '#dcecff', skyMix: 0.5, mote: 'snow', wonders: ['spire', 'monolith', 'arch', 'ribs'], spire: '#7fd0f5',
  },
  fungal: {
    low: [0.07, 0.2, 0.17], high: [0.16, 0.36, 0.27], stone: [0.34, 0.36, 0.42], sand: 0, snow: 0, grass: 0.7, grassHeight: 0.8, relief: 2, shape: 'soft',
    broad: 'mushroom', needle: 'mushroom', leaves: ['#d2473f', '#8a5fc0', '#e08a3c', '#4f9bb5', '#c75a9a'], needles: ['#5fc0b0', '#b07ad0'], density: 0.9, flowers: ['#7fe8d0', '#c8a0ff'], rock: '#6d7480',
    walls: ['#eadcc8', '#d8cbb8', '#e6d3c6'], roofs: ['#b8403a', '#7a55a8', '#3f8a8b'], roof: 'cap', sky: '#b9e0d2', skyMix: 0.45, mote: 'spore', wonders: ['elder', 'pond', 'monolith'], spire: '#8fd8f0',
  },
  crystal: {
    low: [0.2, 0.18, 0.36], high: [0.38, 0.36, 0.58], stone: [0.48, 0.45, 0.6], sand: 0, snow: 0.35, grass: 0.35, grassHeight: 0.9, relief: 3, shape: 'crag',
    broad: 'crystal', needle: 'deadtree', leaves: ['#8fd8f0', '#b79af0', '#f0a0d8', '#7ff0d0'], needles: ['#6a6480'], density: 0.6, flowers: ['#9af0ff', '#e0b0ff'], rock: '#6d6890',
    walls: ['#d9d6ea', '#c9c6de', '#e6e0f0'], roofs: ['#5a4f8a', '#3f6f8f', '#8a4f7f'], roof: 'dome', sky: '#d9ccff', skyMix: 0.42, mote: 'spark', wonders: ['spire', 'monolith', 'arch'], spire: '#a98af0',
  },
  tropic: {
    low: [0.12, 0.4, 0.13], high: [0.36, 0.62, 0.2], stone: [0.78, 0.68, 0.48], sand: 0.25, snow: 0, grass: 0.8, grassHeight: 1.35, relief: 1.6, shape: 'soft',
    broad: 'palm', needle: 'palm', leaves: ['#4fa84a', '#66b84e', '#3f9860'], needles: ['#58ad4c'], density: 0.75, flowers: ['#ff6f61', '#ffd166', '#ff9ecf', '#ffffff'], rock: '#b8ad98',
    walls: ['#f3e6c8', '#dff0ea', '#fbe0d0'], roofs: ['#c9a45c', '#b8935a'], roof: 'thatch', sky: '#bfefff', skyMix: 0.35, mote: 'pollen', wonders: ['pond', 'ruins', 'ribs', 'arch'], spire: '#8fd8f0',
  },
  ash: {
    low: [0.075, 0.068, 0.072], high: [0.17, 0.145, 0.14], stone: [0.3, 0.26, 0.25], sand: 0.35, snow: 0, grass: 0.12, grassHeight: 0.9, relief: 3.2, shape: 'crag',
    broad: 'deadtree', needle: 'deadtree', leaves: ['#4a4040'], needles: ['#544844'], density: 0.6, flowers: ['#ff8a3c', '#ffb84d'], rock: '#4b4548',
    walls: ['#8f8078', '#7d7270', '#a08c80'], roofs: ['#3d3538', '#8a3a2c', '#54403c'], roof: 'flat', sky: '#ffb08a', skyMix: 0.4, mote: 'ember', wonders: ['spire', 'monolith', 'ribs', 'ruins'], spire: '#ff8f52',
  },
  lavender: {
    low: [0.22, 0.27, 0.2], high: [0.5, 0.42, 0.62], stone: [0.7, 0.62, 0.5], sand: 0, snow: 0, grass: 1, grassHeight: 1.2, relief: 2, shape: 'soft',
    broad: 'birch', needle: 'pine', leaves: ['#a9c26a', '#c0cf7a'], needles: ['#3f6f52', '#4d7d5a'], density: 0.55, flowers: ['#9a7fe0', '#b79af0', '#7d62c8'], rock: '#b0a79a',
    walls: ['#f3e9d8', '#e9dcc4'], roofs: ['#b5653f', '#a8745a', '#7a6a9a'], roof: 'gable', sky: '#ecdcff', skyMix: 0.3, mote: 'pollen', wonders: ['windmill', 'pond', 'elder'], spire: '#b79af0',
  },
};
/** 相邻的区域中心分属不同组，两片同样的群落不会挨在一起 */
const GROUPS: readonly (readonly BiomeId[])[] = [['blossom', 'ash', 'meadow'], ['dune', 'maple', 'fungal'], ['frost', 'tropic'], ['crystal', 'lavender']];

/** 区域大小，以区块计 */
const REGION_CHUNKS = 2.6;

export interface Region {
  id: BiomeId;
  biome: Biome;
  /** 同一区域共用的种子，名字与偏移都由它决定 */
  seed: number;
}
const HOME: Region = { id: 'meadow', biome: BIOMES.meadow, seed: 0 };

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const tint = (rgb: Rgb, warm: number, light: number): Rgb =>
  [clamp01(rgb[0] * light * (1 + warm)), clamp01(rgb[1] * light), clamp01(rgb[2] * light * (1 - warm))];

/** 群落只是基调：色温、明暗、起伏与疏密各偏一点 */
const vary = (base: Biome, rng: Rng): Biome => {
  const [warm, light, relief, dense] = [(rng() - 0.5) * 0.22, 0.9 + rng() * 0.22, 0.65 + rng() * 0.7, 0.7 + rng() * 0.45];
  return {
    ...base, low: tint(base.low, warm, light), high: tint(base.high, warm, light), stone: tint(base.stone, warm * 0.6, light),
    relief: base.relief * relief, density: Math.min(1, base.density * dense), grass: Math.min(1, base.grass * dense),
    leaves: base.leaves.length > 2 ? base.leaves.filter((_, i) => i !== Math.floor(rng() * base.leaves.length)) : base.leaves,
  };
};

interface Site { x: number; z: number; seed: number; group: readonly BiomeId[] }
const siteOf = (i: number, j: number): Site => {
  const seed = hashSeed(TOWN_SEED, 9001, i, j);
  const rng = mulberry32(seed);
  return { x: (i + 0.15 + rng() * 0.7) * REGION_CHUNKS, z: (j + 0.15 + rng() * 0.7) * REGION_CHUNKS, seed, group: GROUPS[(i & 1) + (j & 1) * 2]! };
};
const createRegion = ({ seed, group }: Site): Region => {
  const rng = mulberry32(hashSeed(seed, 7));
  const id = choose(rng, group);
  return { id, biome: vary(BIOMES[id], rng), seed };
};

const regions = new Map<number, Region>();
const byChunk = new BoundedLruCache<ChunkKey, Region>(MAX_CHUNK_CACHE_ENTRIES);
/** 中心小镇固定是最初的草地；其余区块归最近的区域中心 */
export const regionOf = (key: ChunkKey): Region => {
  if (key === '0_0') return HOME;
  const known = byChunk.get(key);
  if (known) return known;
  const [cx, cz] = parseChunkKey(key);
  const [i, j] = [Math.floor(cx / REGION_CHUNKS), Math.floor(cz / REGION_CHUNKS)];
  const near = [-1, 0, 1].flatMap((di) => [-1, 0, 1].map((dj) => siteOf(i + di, j + dj)));
  const site = near.reduce((a, b) => (Math.hypot(a.x - cx, a.z - cz) <= Math.hypot(b.x - cx, b.z - cz) ? a : b));
  const region = regions.get(site.seed) ?? createRegion(site);
  regions.set(site.seed, region);
  byChunk.set(key, region);
  return region;
};
