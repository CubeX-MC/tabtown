import type { BiomeId } from '../biomes';
import type { Mbti } from '../../state/looks';
import { COZY_PALETTE } from '../palette';

/**
 * 2D 像素风色彩体系（由 shared `src/world/palette.ts` 派生，与 2.5D/3D 共享同一套 Color Script）。
 * 统一使用温润深褐勾边（而非纯黑）与柔和冷暖明暗，保证长时间观看依然舒适。
 */
export const OUTLINE = COZY_PALETTE.outline.warmUmber;
export const SHADOW_RGBA = COZY_PALETTE.outline.shadowRgba;

export interface BiomePixelPalette {
  grassA: string;
  grassB: string;
  grassLight: string;
  grassDark: string;
  roadA: string;
  roadB: string;
  roadEdge: string;
  plazaA: string;
  plazaB: string;
  plazaRim: string;
  mosaicTeal: string;
  mosaicGold: string;
  waterDeep: string;
  waterMid: string;
  waterLight: string;
  waterFoam: string;
  flowers: readonly string[];
}

export const DEFAULT_BIOME_PALETTE: BiomePixelPalette = {
  grassA: COZY_PALETTE.terrain.sageBase,
  grassB: COZY_PALETTE.terrain.sageMid,
  grassLight: COZY_PALETTE.terrain.sageLight,
  grassDark: COZY_PALETTE.terrain.sageDark,
  roadA: COZY_PALETTE.terrain.roadSand,
  roadB: '#b9a684',
  roadEdge: COZY_PALETTE.terrain.roadEdge,
  plazaA: COZY_PALETTE.terrain.plazaCream,
  plazaB: COZY_PALETTE.terrain.plazaWarm,
  plazaRim: COZY_PALETTE.terrain.plazaRim,
  mosaicTeal: '#50827d',
  mosaicGold: '#d8b468',
  waterDeep: COZY_PALETTE.terrain.waterDeep,
  waterMid: COZY_PALETTE.terrain.waterMid,
  waterLight: COZY_PALETTE.terrain.waterLight,
  waterFoam: COZY_PALETTE.terrain.waterFoam,
  flowers: COZY_PALETTE.terrain.flowers,
};

const BIOME_PALETTES: Partial<Record<BiomeId, Partial<BiomePixelPalette>>> = {
  maple: {
    grassA: '#8da456', grassB: '#81974d', grassLight: '#adc068', grassDark: '#637539',
    flowers: ['#d96b43', '#e8a848', '#f5e1b8'],
  },
  blossom: {
    grassA: '#85b368', grassB: '#7aa75e', grassLight: '#a1ca7c', grassDark: '#5b8447',
    mosaicTeal: '#d98aa4', flowers: ['#f5b0c7', '#ffdbe7', '#fff8f2'],
  },
  dune: {
    grassA: '#d9be82', grassB: '#cfb174', grassLight: '#e6cf98', grassDark: '#b2945a',
    roadA: '#ccb07d', roadB: '#bfa26e', plazaA: '#e3cfa4', plazaB: '#d8c296',
    flowers: ['#d97b5f', '#f0cf65'],
  },
  frost: {
    grassA: '#dbe6ed', grassB: '#cedce6', grassLight: '#f0f6fa', grassDark: '#adc0d0',
    roadA: '#b8c4cf', roadB: '#a9b6c2', plazaA: '#d0d9e0', plazaB: '#c3ced6',
    mosaicTeal: '#5b8fb8', flowers: ['#9cc7f0', '#ffffff'],
  },
  fungal: {
    grassA: '#5f8b75', grassB: '#537e69', grassLight: '#77a88e', grassDark: '#3f6252',
    mosaicTeal: '#7fe0cb', flowers: ['#9ef2dd', '#c78df2'],
  },
  crystal: {
    grassA: '#6f8ea6', grassB: '#628099', grassLight: '#88a8c2', grassDark: '#4d6780',
    mosaicTeal: '#7ddbf5', flowers: ['#9ee8ff', '#d6b3ff'],
  },
  tropic: {
    grassA: '#6db05e', grassB: '#61a352', grassLight: '#8ac774', grassDark: '#4b8242',
    flowers: ['#ff8866', '#ffd24d', '#ff66a3'],
  },
  ash: {
    grassA: '#807a72', grassB: '#736d66', grassLight: '#968f86', grassDark: '#59544e',
    roadA: '#998e82', roadB: '#8a8074', flowers: ['#e67a45', '#d9a441'],
  },
  lavender: {
    grassA: '#8c83b3', grassB: '#8076a6', grassLight: '#a69ec9', grassDark: '#645c8a',
    mosaicTeal: '#b399e6', flowers: ['#e6b8ff', '#f7e6ff', '#ffd1a3'],
  },
};

export const pixelPaletteForBiome = (id: BiomeId): BiomePixelPalette => ({
  ...DEFAULT_BIOME_PALETTE,
  ...(BIOME_PALETTES[id] ?? {}),
});

export interface MbtiPixelStyle {
  coat: string;
  shirt: string;
  pants: string;
  hair: string;
  skin: string;
  accent?: string;
  hat?: 'none' | 'cap' | 'beret' | 'bun' | 'wizard' | 'crown';
  glasses?: boolean;
  cape?: string;
  backpack?: string;
}

export const MBTI_PIXEL_STYLES: Record<Mbti, MbtiPixelStyle> = {
  // 分析家（紫系）
  INTJ: { coat: '#4f3378', shirt: '#e6ddf2', pants: '#2a2038', hair: '#2e2438', skin: '#f0cbb0', glasses: true, accent: '#a783d9' },
  INTP: { coat: '#6b4d96', shirt: '#e8e4f0', pants: '#3b334f', hair: '#5c416e', skin: '#f2d3bc', glasses: true, accent: '#b7a0e0' },
  ENTJ: { coat: '#5c2d73', shirt: '#f0e2c6', pants: '#291c33', hair: '#3b2421', skin: '#ebbda0', cape: '#b88b3d', accent: '#f0c45d' },
  ENTP: { coat: '#7349a3', shirt: '#fffaf0', pants: '#322547', hair: '#523426', skin: '#f0cbb0', accent: '#d99ef5' },
  // 外交家（绿系）
  INFJ: { coat: '#3c8566', shirt: '#eef7f0', pants: '#2e4a40', hair: '#362e29', skin: '#f4d6be', cape: '#7cc49b', hat: 'bun' },
  INFP: { coat: '#5fa86c', shirt: '#fff6de', pants: '#45614a', hair: '#6e4e37', skin: '#f5d8c2', accent: '#f2a29d' },
  ENFJ: { coat: '#2b9470', shirt: '#f7f2dc', pants: '#2c5448', hair: '#2b221e', skin: '#d9a482', cape: '#e6b842', hat: 'bun' },
  ENFP: { coat: '#49a87a', shirt: '#f7eedc', pants: '#395a63', hair: '#4d3324', skin: '#f0c8ab', hat: 'cap', backpack: '#d9783b' },
  // 守护者（青蓝系）
  ISTJ: { coat: '#3e6d8a', shirt: '#eef3f7', pants: '#293e4d', hair: '#3b3430', skin: '#edd0b8', glasses: true },
  ISFJ: { coat: '#538da6', shirt: '#fff8ec', pants: '#385866', hair: '#614232', skin: '#f2d3bc', hat: 'bun', accent: '#f2c879' },
  ESTJ: { coat: '#2e6385', shirt: '#f7f1e1', pants: '#263947', hair: '#2c2928', skin: '#e8c2a5', accent: '#e0ad48' },
  ESFJ: { coat: '#4a99ad', shirt: '#fff5e6', pants: '#345a66', hair: '#7a4b32', skin: '#f0ccb1', accent: '#e87f7f' },
  // 探险家（琥珀黄系）
  ISTP: { coat: '#c48f35', shirt: '#3a4a52', pants: '#3d3630', hair: '#302924', skin: '#ebc4a6', glasses: true },
  ISFP: { coat: '#d9a13b', shirt: '#fff6e0', pants: '#5e4835', hair: '#6e3d2c', skin: '#f2d0b4', hat: 'beret', accent: '#c94c4c' },
  ESTP: { coat: '#d47c32', shirt: '#fff8e8', pants: '#2f3d4d', hair: '#4a3122', skin: '#e8bc99', accent: '#36877f' },
  ESFP: { coat: '#e09f2b', shirt: '#fff3d6', pants: '#4d3a4f', hair: '#593326', skin: '#e8b691', hat: 'cap', accent: '#e85d75' },
};

export const darkenHex = (hex: string, factor = 0.72): string => {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return hex;
  const r = Math.max(0, Math.min(255, Math.round(parseInt(m[1]!, 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(m[2]!, 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(m[3]!, 16) * factor)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
};

export const lightenHex = (hex: string, amount = 0.24): string => {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return hex;
  const mix = (v: number) => Math.max(0, Math.min(255, Math.round(v + (255 - v) * amount)));
  return `#${mix(parseInt(m[1]!, 16)).toString(16).padStart(2, '0')}${mix(parseInt(m[2]!, 16)).toString(16).padStart(2, '0')}${mix(parseInt(m[3]!, 16)).toString(16).padStart(2, '0')}`;
};
