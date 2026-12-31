import type { PrefabId } from './protocol';
import { t } from '../i18n';

/** Re-export all pure world constants and chunk math from `tabtown-core`. */
export * from '../../packages/core/src/protocol/world';

/** Localized browser prefab labels/metadata. */
export const PREFABS: Record<PrefabId, { name: string; defaultColor: string; radius: number; isExclusive?: boolean }> = {
  bench: { name: t('长椅'), defaultColor: '#a8683f', radius: 0.9 },
  lamp: { name: t('路灯'), defaultColor: '#3f4a4a', radius: 0.3 },
  tree: { name: t('树'), defaultColor: '#6d9a4f', radius: 0.5 },
  signpost: { name: t('告示牌'), defaultColor: '#b98a52', radius: 0.3 },
  stall: { name: t('摊位'), defaultColor: '#c8553d', radius: 1.4 },
  cube_block: { name: t('方块'), defaultColor: '#d9a441', radius: 0.6 },
  lighthouse: { name: t('灯塔'), defaultColor: '#c8553d', radius: 1.5, isExclusive: true },
  knowledge_pavilion: { name: t('知识亭'), defaultColor: '#4f8a8b', radius: 1.9, isExclusive: true },
  portal_gate: { name: t('传送门'), defaultColor: '#6fb7b0', radius: 1.5 },
  sculpture: { name: t('雕塑'), defaultColor: '#d9a441', radius: 1.5 },
  native_cradle: { name: t('原住民摇篮'), defaultColor: '#9a86ff', radius: 1.4 },
};
