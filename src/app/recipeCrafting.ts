import { countItemInInventory, ITEM_SPECS, type ActorInventory, type CraftableItemId, type ItemId } from '../../packages/core/src/protocol/items';
import { isEntryReady, pickFuel, planCraft, type CraftStep, type RecipeEntry, type RecipeSource } from '../../packages/core/src/protocol/recipeBook';
import { evaluateSmelterState } from '../../packages/core/src/protocol/stations';
import { resolveInteractionRadius } from '../../packages/core/src/protocol/traits';
import { t } from '../i18n';
import { showToast, useTownStore } from '../state/useTownStore';
import type { SemanticArtifact } from '../types/protocol';
import { describeCommandError } from './commandCopy';
import { itemName } from './itemCopy';
import { stationOf } from './survival';
import type { TownClient } from './townClient';

export type BookStationKind = 'workbench' | 'smelter';
export interface BookStation { artifactId: string; distanceM: number; isInReach: boolean; hasFuel: boolean }

/** 合成书只用到的那部分镇子接口 */
export type CraftingTown = Pick<TownClient, 'craftItem' | 'craftRecipe' | 'stationInsert' | 'bakeBread' | 'self'>;

const STATION_OF_SOURCE: Record<RecipeSource, BookStationKind | null> = {
  hand: null, workbench: 'workbench', smelter: 'smelter', oven: 'smelter',
};
const CATALOG_OF_KIND: Record<BookStationKind, string> = { workbench: 'craft_workbench', smelter: 'cooking_stove' };

const isStation = (a: SemanticArtifact, kind: BookStationKind): boolean =>
  !a.dismantled && (a.station?.kind === kind || a.catalogId === CATALOG_OF_KIND[kind]);

const smelterHasFuel = (artifact: SemanticArtifact): boolean => {
  const { station } = stationOf(artifact, Date.now());
  if (station?.kind !== 'smelter') return false;
  const view = evaluateSmelterState(station.smelter, Date.now());
  return view.isBurning || view.nextState.fuel !== null;
};

export const nearestStation = (
  artifacts: readonly SemanticArtifact[],
  from: { x: number; z: number },
  kind: BookStationKind,
  /** 已经打开着某台设施时只认它 */
  openedId?: string,
): BookStation | null => {
  let best: { artifact: SemanticArtifact; distanceM: number } | null = null;
  for (const artifact of artifacts) {
    if (!artifact.pos || !isStation(artifact, kind) || (openedId && artifact.artifactId !== openedId)) continue;
    const distanceM = Math.hypot(artifact.pos.x - from.x, artifact.pos.z - from.z);
    if (!best || distanceM < best.distanceM) best = { artifact, distanceM };
  }
  if (!best) return null;
  return {
    artifactId: best.artifact.artifactId,
    distanceM: best.distanceM,
    isInReach: best.distanceM <= resolveInteractionRadius(best.artifact),
    hasFuel: kind === 'smelter' && smelterHasFuel(best.artifact),
  };
};

/** 做这一份要站到哪种设施旁；中间材料要上工作台时也算。 */
export const stationKindFor = (inv: ActorInventory, entry: RecipeEntry, count = 1): BookStationKind | null => {
  const own = STATION_OF_SOURCE[entry.source];
  if (own) return own;
  const res = planCraft(inv, entry, count);
  return res.ok && res.plan.steps.some((s) => s.entry.source === 'workbench') ? 'workbench' : null;
};

const runStep = (town: CraftingTown, { entry, count }: CraftStep, benchId: string | null): string | null => {
  if (entry.source === 'workbench') {
    return benchId ? town.craftRecipe(benchId, entry.recipeId, count) : t('附近没有工作台');
  }
  for (let i = 0; i < count; i += 1) {
    const err = town.craftItem(entry.recipeId as CraftableItemId);
    if (err) return err;
  }
  return null;
};

const loadStove = (town: CraftingTown, entry: RecipeEntry, count: number, stove: BookStation): string | null => {
  if (entry.source === 'oven') return town.bakeBread(stove.artifactId);
  const inv = useTownStore.getState().inventory;
  if (!isEntryReady(inv, entry, stove.hasFuel)) return t('缺少材料或燃料');
  const input = entry.recipeId as ItemId;
  const fuel = stove.hasFuel ? null : pickFuel(inv, entry);
  const err = town.stationInsert(stove.artifactId, 'input', input, count);
  if (err || !fuel) return err;
  const wanted = Math.ceil(((entry.cookMs ?? 0) * count) / (ITEM_SPECS[fuel].fuelMs ?? 1));
  const spare = countItemInInventory(useTownStore.getState().inventory, fuel);
  return spare > 0 ? town.stationInsert(stove.artifactId, 'fuel', fuel, Math.min(wanted, spare)) : null;
};

/** 按合成书制作：先做缺的中间材料，再做目标。返回错误文案；成功时自己弹提示并返回 null。 */
export const craftFromBook = (town: CraftingTown, entry: RecipeEntry, count: number, openedId?: string): string | null => {
  const { inventory, artifacts } = useTownStore.getState();
  const kind = stationKindFor(inventory, entry, count);
  const station = kind ? nearestStation(artifacts, town.self.pos, kind, openedId) : null;
  if (kind && !station?.isInReach) return kind === 'workbench' ? t('要站在工作台旁边') : t('要站在炉灶旁边');
  if (kind === 'smelter' && station) {
    const err = loadStove(town, entry, count, station);
    if (err) return describeCommandError(err, t('放入'));
    if (entry.source === 'smelter') showToast(t('{0} 已放进炉灶，{1} 秒一份', itemName(entry.recipeId), Math.round((entry.cookMs ?? 0) / 1000)));
    return null;
  }
  const res = planCraft(inventory, entry, count);
  if (!res.ok) return res.error === 'backpack_full' ? t('背包已满') : t('材料不足');
  for (const step of res.plan.steps) {
    const err = runStep(town, step, station?.artifactId ?? null);
    if (err) return describeCommandError(err, t('制作'));
  }
  showToast(t('已合成 {0} ×{1}', itemName(entry.output), entry.outputQty * count));
  return null;
};

/** 没有配方的原料从哪里来；有配方的物品返回 null（合成书直接跳到它的做法）。 */
export const gatherHint = (itemId: ItemId): string | null => {
  switch (itemId) {
    case 'timber': case 'stone': case 'clay': case 'prism_shard': case 'wild_pigment': case 'iron_scrap': case 'iron_ore':
      return t('在野外的资源点采集');
    case 'wheat': return t('收割成熟的小麦田，或在野外采集');
    case 'herb': return t('收割成熟的香草田，或在野外采集');
    case 'berry': return t('采摘成熟的浆果丛，或在野外采集');
    case 'wool': return t('从绵羊身上收取，或在野外采集');
    case 'egg': return t('从鸡那里收取，或在野外采集');
    case 'raw_meat': return t('打猎获得，或在野外采集');
    default: return null;
  }
};
