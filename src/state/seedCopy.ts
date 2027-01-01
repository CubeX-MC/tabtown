import { SMALLVILLE_CATALOG } from '../../packages/core/src/protocol/smallvilleCatalog';
import { t } from '../i18n';

/**
 * P3-1/P3-2: deterministic seed names are authored in core with English defaults
 * (`Lamp`, `Bench`, `Stall`, `Portal Arch`, `Canteen`, …). They are not player
 * custom names, so every surface must show them through `t()` rather than raw.
 *
 * Each tuple is `[core/default English name, Chinese t() key]`. Lookup accepts
 * either side plus the current locale's translation so a Chinese/English host
 * still renders the same seed object consistently on the other locale.
 */
const SEED_NAMES: ReadonlyArray<readonly [string, string]> = [
  // Starter prefabs
  ['Bench', '长椅'],
  ['Lamp', '路灯'],
  ['Tree', '树'],
  ['Signpost', '告示牌'],
  ['Stall', '摊位'],
  ['Cube Block', '方块'],
  ['Lighthouse', '灯塔'],
  ['Knowledge Pavilion', '知识亭'],
  ['Portal Gate', '传送门'],
  ['Sculpture', '雕塑'],
  ['Native Cradle', '原住民摇篮'],
  // Starter buildings
  ['Library', '图书馆'],
  ['Cafe', '花房咖啡馆'],
  ['Market', '独立市集'],
  ['Workshop', '工坊'],
  ['Canteen', '公共食堂'],
  ['Town Hall', '议事厅'],
  ['House', '住宅'],
  ['Cottage', '小屋'],
  ['Clinic', '诊所'],
  // Starter plaza furniture
  ['Fountain', '喷泉'],
  ['Notice Board', '布告板'],
  ['Resonance Bell', '共鸣钟'],
  ['Note Box', '音符盒'],
  ['Portal Arch', '传送门拱门'],
  ['Fence', '栅栏'],
  // Archive corner
  ['Archive Desk', '档案桌'],
  ['Gramophone', '留声机'],
  ['Lectern', '讲台'],
  ['Bookshelf', '书架'],
  // Natural wonders
  ['Pond', '池塘'],
  ['Monolith', '独石'],
  ['Ruins', '遗迹'],
  ['Natural Arch', '天然石拱'],
  ['Rib Arch', '巨骨拱廊'],
  ['Windmill', '风车'],
  ['Elder Tree', '古树'],
  ['Crystal Spire', '晶塔'],
  ['Pavilion', '凉亭'],
  ['Oasis', '绿洲'],
];

const lookup = new Map<string, string>();
for (const [raw, key] of SEED_NAMES) {
  lookup.set(raw, key);
  lookup.set(key, key);
  // Also accept the current locale translation so an English-named seed prop on a
  // Chinese client (and vice versa) still resolves back to the shared key.
  lookup.set(t(key), key);
}
// Smallville fixtures are seeded with English `nameEn` canonical names; register
// both language variants plus the catalog's own localized display name.
for (const template of SMALLVILLE_CATALOG) {
  const localized = t(template.nameZh);
  lookup.set(template.nameEn, template.nameZh);
  lookup.set(template.nameZh, template.nameZh);
  lookup.set(localized, template.nameZh);
}

const HOUSE_ZH = /^(\d+)\s*号住宅$/;
const HOUSE_EN = /^Cottage\s*#\s*(\d+)$/i;

/** Returns the localized display name when `name` is a known seed/default name, else null. */
export const seedDisplayName = (name: string | null | undefined): string | null => {
  if (!name) return null;
  const trimmed = name.trim();
  if (!trimmed) return null;
  const house = HOUSE_ZH.exec(trimmed) ?? HOUSE_EN.exec(trimmed);
  if (house) return t('{0}号住宅', house[1]);
  const key = lookup.get(trimmed);
  return key ? t(key) : null;
};
