import { ITEM_SPECS, type ItemId } from '../../packages/core/src/protocol/items';
import { t } from '../i18n';

/**
 * P3-8: single human-facing vocabulary for every physical item.
 * Chinese source names live in `t(...)`; English comes from src/i18n/en.ts.
 * Never render a raw item id (`wheat`, `timber`, `flour`) in player-visible copy.
 */
const ITEM_NAMES: Record<ItemId, string> = {
  timber: t('木柴'),
  stone: t('石头'),
  clay: t('黏土'),
  prism_shard: t('棱镜碎片'),
  wild_pigment: t('野颜料'),
  iron_scrap: t('铁屑'),
  lantern: t('提灯'),
  hammer: t('锤子'),
  crowbar: t('撬棍'),
  sign_banner: t('标语旗'),
  crate: t('木箱'),
  lockbox: t('铁锁箱'),
  iron_key: t('铁钥匙'),
  bearer_token: t('持票凭证'),
  berry: t('浆果'),
  wheat: t('小麦'),
  wheat_seed: t('小麦种子'),
  herb: t('香草'),
  herb_seed: t('香草种子'),
  raw_meat: t('生肉'),
  egg: t('鸡蛋'),
  wool: t('羊毛'),
  flour: t('面粉'),
  bread: t('热面包'),
  cooked_meat: t('熟肉'),
  cooked_egg: t('熟蛋'),
  herb_tea: t('香草茶'),
  bandage: t('绷带'),
  charcoal: t('木炭'),
  stick: t('树枝'),
  cloth: t('布'),
  iron_ore: t('铁矿石'),
  iron_ingot: t('铁锭'),
  campfire_kit: t('营火工具包'),
  stone_axe: t('石斧'),
  book_relic: t('书'),
  disc_relic: t('黑胶唱片'),
  floppy_relic: t('软盘'),
};

/** Localized display name for an item id. Unknown ids degrade to the core spec label, never a bare key. */
export const itemName = (id: ItemId | string): string => {
  const known = (ITEM_NAMES as Record<string, string | undefined>)[id];
  if (known) return known;
  const spec = (ITEM_SPECS as Record<string, { label?: string } | undefined>)[id];
  return spec?.label ?? t('物品');
};
