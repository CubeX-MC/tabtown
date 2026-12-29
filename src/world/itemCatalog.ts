import type { ItemId } from '../../packages/core/src/protocol/items';
import { COZY_PALETTE } from './palette';

export interface ItemVisualSpec {
  id: ItemId;
  label: string;
  primary: string;
  secondary: string;
  outline: string;
  silhouette: 'log' | 'block' | 'lump' | 'crystal' | 'pouch' | 'scrap' | 'lantern' | 'hammer' | 'crowbar' | 'banner' | 'crate' | 'lockbox' | 'key' | 'token';
  emissive?: boolean;
  glow?: string;
  ringColor: string;
}

const { accent, outline } = COZY_PALETTE;

export const ITEM_VISUALS: Record<ItemId, ItemVisualSpec> = {
  timber: { id: 'timber', label: 'Timber', primary: accent.timber, secondary: '#cfa074', outline: outline.warmUmber, silhouette: 'log', ringColor: '#c9a679' },
  stone: { id: 'stone', label: 'Stone', primary: accent.stone, secondary: '#b9c2c9', outline: outline.deepNavy, silhouette: 'block', ringColor: '#a6b1ba' },
  clay: { id: 'clay', label: 'Clay', primary: accent.clay, secondary: '#e8a287', outline: outline.warmUmber, silhouette: 'lump', ringColor: '#de9a80' },
  prism_shard: { id: 'prism_shard', label: 'Prism Shard', primary: accent.prismShard, secondary: '#bff5ff', outline: outline.deepNavy, silhouette: 'crystal', emissive: true, glow: COZY_PALETTE.lighting.prismGlow, ringColor: '#6be6f7' },
  wild_pigment: { id: 'wild_pigment', label: 'Wild Pigment', primary: accent.wildPigment, secondary: '#ebadd3', outline: outline.deepPlum, silhouette: 'pouch', ringColor: '#db91bf' },
  iron_scrap: { id: 'iron_scrap', label: 'Iron Scrap', primary: accent.ironScrap, secondary: '#9eaab8', outline: outline.deepNavy, silhouette: 'scrap', ringColor: '#8d9aa8' },
  lantern: { id: 'lantern', label: 'Lantern', primary: accent.lantern, secondary: '#fff0bd', outline: outline.warmUmber, silhouette: 'lantern', emissive: true, glow: COZY_PALETTE.lighting.lanternGlow, ringColor: '#ffc86b' },
  hammer: { id: 'hammer', label: 'Hammer', primary: accent.hammer, secondary: '#8b98a6', outline: outline.warmUmber, silhouette: 'hammer', ringColor: '#d9a45f' },
  crowbar: { id: 'crowbar', label: 'Crowbar', primary: accent.crowbar, secondary: '#f29e94', outline: outline.deepNavy, silhouette: 'crowbar', ringColor: '#e07a6e' },
  sign_banner: { id: 'sign_banner', label: 'Sign Banner', primary: accent.signBanner, secondary: '#97dbd2', outline: outline.deepForest, silhouette: 'banner', ringColor: '#67bdb3' },
  crate: { id: 'crate', label: 'Crate', primary: accent.crate, secondary: '#dfc092', outline: outline.warmUmber, silhouette: 'crate', ringColor: '#cc9d62' },
  lockbox: { id: 'lockbox', label: 'Lockbox', primary: accent.lockbox, secondary: '#a4b2bf', outline: outline.deepNavy, silhouette: 'lockbox', ringColor: '#8091a1' },
  iron_key: { id: 'iron_key', label: 'Iron Key', primary: accent.ironKey, secondary: '#fff2ba', outline: outline.warmUmber, silhouette: 'key', ringColor: '#f0ce6e' },
  bearer_token: { id: 'bearer_token', label: 'Bearer Token', primary: accent.bearerToken, secondary: '#ffebb0', outline: outline.warmUmber, silhouette: 'token', emissive: true, glow: '#ffe082', ringColor: '#f5c762' },
};
