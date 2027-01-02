import { lang, type Lang } from '../i18n';
import type { ChunkKey } from '../types/protocol';
import { CHUNK_SIZE, WORLD_RADIUS_CHUNKS } from '../types/world';
import { clamp01, regionOf, type Biome, type BiomeId, type Rgb } from '../../packages/core/src/seeds/biomes';
import { hashSeed, mulberry32 } from './random';

/** 区域数据在 `tabtown-core`；这里只留画面过渡与双语地名。 */
export * from '../../packages/core/src/seeds/biomes';

// ---------- 平滑过渡 ----------
const lattice = (x: number, z: number, seed: number) => (hashSeed(seed, x, z) & 0xffff) / 0xffff;
const fade = (t: number) => t * t * (3 - 2 * t);
/** 值噪声，0..1 */
export const noise = (x: number, z: number, seed = 1): number => {
  const [ix, iz] = [Math.floor(x), Math.floor(z)];
  const [fx, fz] = [fade(x - ix), fade(z - iz)];
  const top = lattice(ix, iz, seed) * (1 - fx) + lattice(ix + 1, iz, seed) * fx;
  const low = lattice(ix, iz + 1, seed) * (1 - fx) + lattice(ix + 1, iz + 1, seed) * fx;
  return top * (1 - fz) + low * fz;
};

const BORDER = 0.09;
const step = (t: number) => fade(clamp01((t - 0.5 + BORDER) / (2 * BORDER)));
const bound = (c: number) => Math.min(WORLD_RADIUS_CHUNKS, Math.max(-WORLD_RADIUS_CHUNKS, c));

export interface Share { biome: Biome; weight: number }
/** 某个位置受哪几片区域影响：区块内部只有一种，边界几米宽的地带交错过渡 */
export const sharesAt = (x: number, z: number): Share[] => {
  const wobble = 0.09;
  const u = x / CHUNK_SIZE + (noise(x * 0.09, z * 0.09, 5) - 0.5) * wobble;
  const v = z / CHUNK_SIZE + (noise(x * 0.09, z * 0.09, 6) - 0.5) * wobble;
  const [cx, cz] = [Math.floor(u), Math.floor(v)];
  const [kx, kz] = [step(u - cx), step(v - cz)];
  const corners = [[0, 0, (1 - kx) * (1 - kz)], [1, 0, kx * (1 - kz)], [0, 1, (1 - kx) * kz], [1, 1, kx * kz]] as const;
  return corners.filter(([, , w]) => w > 0).map(([dx, dz, weight]) => ({ biome: regionOf(`${bound(cx + dx)}_${bound(cz + dz)}`).biome, weight }));
};
export const blend = (shares: readonly Share[], pick: (b: Biome) => number): number => shares.reduce((sum, s) => sum + pick(s.biome) * s.weight, 0);
export const blendRgb = (shares: readonly Share[], pick: (b: Biome) => Rgb): Rgb =>
  [0, 1, 2].map((i) => blend(shares, (b) => pick(b)[i]!)) as unknown as Rgb;

// ---------- 名字 ----------
const PLACES: Record<BiomeId, { zh: readonly string[]; en: readonly string[] }> = {
  meadow: { zh: ['青野', '草甸', '牧坡'], en: ['Meadow', 'Green', 'Pasture'] },
  maple: { zh: ['枫丘', '红林', '秋岭'], en: ['Maplewood', 'Redgrove', 'Amber Hills'] },
  blossom: { zh: ['樱原', '花坞', '落英谷'], en: ['Blossom Vale', 'Petalfield', 'Cherry Dell'] },
  dune: { zh: ['沙海', '流沙地', '金漠'], en: ['Dunes', 'Sandsea', 'Golden Waste'] },
  frost: { zh: ['雪原', '霜野', '冰坡'], en: ['Snowfield', 'Frostland', 'Icemoor'] },
  fungal: { zh: ['菌林', '蕈谷', '孢子地'], en: ['Capwood', 'Sporefen', 'Mushroom Hollow'] },
  crystal: { zh: ['晶丘', '棱光地', '紫晶原'], en: ['Crystal Rise', 'Prism Flats', 'Amethyst Fields'] },
  tropic: { zh: ['椰岸', '暖汀', '棕榈湾'], en: ['Palm Shore', 'Warm Strand', 'Coconut Bay'] },
  ash: { zh: ['灰烬地', '焦岩', '余火原'], en: ['Ashlands', 'Cinder Crags', 'Emberfield'] },
  lavender: { zh: ['紫花坡', '薰衣原', '香草野'], en: ['Lavender Slopes', 'Violet Field', 'Heather Down'] },
};
const EPITHETS = {
  zh: ['静语', '远星', '微风', '长歌', '初雾', '半梦', '回声', '拾光', '归雁', '听雨', '无名', '晚钟'],
  en: ['Quiet', 'Farstar', 'Breezy', 'Longsong', 'Mistborn', 'Halfdream', 'Echoing', 'Gleaming', 'Homing', 'Rainlit', 'Nameless', 'Evenbell'],
} as const;
export const regionName = (key: ChunkKey, as: Lang = lang): string => {
  if (key === '0_0') return as === 'zh' ? '中心小镇' : 'Town Center';
  const { id, seed } = regionOf(key);
  const rng = mulberry32(hashSeed(seed, 11));
  const [a, b] = [Math.floor(rng() * EPITHETS.zh.length), Math.floor(rng() * PLACES[id].zh.length)];
  return as === 'zh' ? `${EPITHETS.zh[a]}${PLACES[id].zh[b]}` : `${EPITHETS.en[a]} ${PLACES[id].en[b]}`;
};
