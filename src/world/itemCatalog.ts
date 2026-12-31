import type { ItemId } from '../../packages/core/src/protocol/items';
import { COZY_PALETTE } from './palette';

export interface ItemVisualSpec {
  id: ItemId;
  label: string;
  primary: string;
  secondary: string;
  outline: string;
  silhouette: 'log' | 'block' | 'lump' | 'crystal' | 'pouch' | 'scrap' | 'lantern' | 'hammer' | 'crowbar' | 'banner' | 'crate' | 'lockbox' | 'key' | 'token' | 'food' | 'leaf' | 'cloth';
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
  berry: { id: 'berry', label: 'Berry', primary: '#c4495a', secondary: '#f0a0aa', outline: outline.deepPlum, silhouette: 'food', ringColor: '#e07a86' },
  wheat: { id: 'wheat', label: 'Wheat', primary: '#e0b153', secondary: '#f3dd9a', outline: outline.warmUmber, silhouette: 'leaf', ringColor: '#e6c56e' },
  flour: { id: 'flour', label: 'Flour', primary: '#efe6d2', secondary: '#fffaf0', outline: outline.warmUmber, silhouette: 'pouch', ringColor: '#e6dcc8' },
  wheat_seed: { id: 'wheat_seed', label: 'Wheat Seed', primary: '#c9a15a', secondary: '#ead7a0', outline: outline.warmUmber, silhouette: 'leaf', ringColor: '#d4b46a' },
  herb: { id: 'herb', label: 'Herb', primary: '#5f9a62', secondary: '#b7ddb4', outline: outline.deepForest, silhouette: 'leaf', ringColor: '#7fb882' },
  herb_seed: { id: 'herb_seed', label: 'Herb Seed', primary: '#6b8a58', secondary: '#c5ddb0', outline: outline.deepForest, silhouette: 'leaf', ringColor: '#88a874' },
  raw_meat: { id: 'raw_meat', label: 'Raw Meat', primary: '#c46a62', secondary: '#f0c2bc', outline: outline.warmUmber, silhouette: 'food', ringColor: '#d98982' },
  egg: { id: 'egg', label: 'Egg', primary: '#f4efe4', secondary: '#fffaf0', outline: outline.warmUmber, silhouette: 'food', ringColor: '#efe4cc' },
  wool: { id: 'wool', label: 'Wool', primary: '#f2efe8', secondary: '#ffffff', outline: outline.deepNavy, silhouette: 'cloth', ringColor: '#ddd6c8' },
  bread: { id: 'bread', label: 'Bread', primary: '#d7a15a', secondary: '#f0d2a0', outline: outline.warmUmber, silhouette: 'food', ringColor: '#e0b56e' },
  cooked_meat: { id: 'cooked_meat', label: 'Cooked Meat', primary: '#a85a3a', secondary: '#e0a888', outline: outline.warmUmber, silhouette: 'food', ringColor: '#c47a58' },
  cooked_egg: { id: 'cooked_egg', label: 'Cooked Egg', primary: '#f0d48a', secondary: '#fff4cc', outline: outline.warmUmber, silhouette: 'food', ringColor: '#e6c878' },
  herb_tea: { id: 'herb_tea', label: 'Herb Tea', primary: '#7eae78', secondary: '#d5efd0', outline: outline.deepForest, silhouette: 'food', ringColor: '#96c490' },
  bandage: { id: 'bandage', label: 'Bandage', primary: '#f4efe6', secondary: '#ffffff', outline: outline.warmUmber, silhouette: 'cloth', ringColor: '#e7dccb' },
  charcoal: { id: 'charcoal', label: 'Charcoal', primary: '#3d3a38', secondary: '#6a6560', outline: outline.deepNavy, silhouette: 'lump', ringColor: '#5c5854' },
  stick: { id: 'stick', label: 'Stick', primary: '#b88858', secondary: '#e0c09a', outline: outline.warmUmber, silhouette: 'log', ringColor: '#c9a070' },
  cloth: { id: 'cloth', label: 'Cloth', primary: '#d9c7b0', secondary: '#f6efe4', outline: outline.warmUmber, silhouette: 'cloth', ringColor: '#e4d3be' },
  iron_ore: { id: 'iron_ore', label: 'Iron Ore', primary: '#8a6a58', secondary: '#c4a090', outline: outline.deepNavy, silhouette: 'block', ringColor: '#a08070' },
  iron_ingot: { id: 'iron_ingot', label: 'Iron Ingot', primary: '#b7c0c8', secondary: '#e8eef2', outline: outline.deepNavy, silhouette: 'block', ringColor: '#c5ced6' },
  campfire_kit: { id: 'campfire_kit', label: 'Campfire Kit', primary: '#c4783a', secondary: '#f0c090', outline: outline.warmUmber, silhouette: 'log', ringColor: '#d49258' },
  stone_axe: { id: 'stone_axe', label: 'Stone Axe', primary: '#8d99a6', secondary: '#d5dde4', outline: outline.deepNavy, silhouette: 'hammer', ringColor: '#a8b4c0' },
  book_relic: { id: 'book_relic', label: 'Book', primary: '#9b4d3f', secondary: '#f5edd9', outline: outline.warmUmber, silhouette: 'block', ringColor: '#c97b63' },
  disc_relic: { id: 'disc_relic', label: 'Vinyl Disc', primary: '#2c2725', secondary: '#e0a43b', outline: outline.deepNavy, silhouette: 'token', ringColor: '#e0a43b' },
  floppy_relic: { id: 'floppy_relic', label: 'Floppy Disk', primary: '#456b8c', secondary: '#d5dde4', outline: outline.deepNavy, silhouette: 'block', ringColor: '#6d94b8' },
};
