import {
  BACKPACK_SLOTS,
  ITEM_SPECS,
  type ItemId,
} from '../protocol/items.js';
import {
  evaluateSmelterState,
  resolveArtifactStation,
  SMELT_RECIPES,
  type StationSmelterState,
} from '../protocol/stations.js';
import type {
  AffordanceArtifact,
  AffordanceCrop,
  AffordancePackSlot,
  AffordancePerception,
  CoreAffordanceOption,
} from './affordances.js';

export const FORAGE_HUNGER = 45;
export const FORAGE_OVERRIDE_HUNGER = 10;

type ForageOption = Omit<CoreAffordanceOption, 'index'>;
type ForageNode = NonNullable<AffordancePerception['forageNodes']>[number];
type IngredientId = 'raw_meat' | 'egg' | 'wheat';

const FOOD_ITEMS = ['cooked_meat', 'bread', 'cooked_egg', 'herb_tea', 'berry'] as const;
const INGREDIENTS: readonly IngredientId[] = ['raw_meat', 'egg', 'wheat'];
const FUEL_ORDER = ['stick', 'timber', 'charcoal'] as const;
const NODE_CATEGORY: Readonly<Record<string, number>> = { berry: 0, egg: 1, raw_meat: 2, wheat: 3 };
const PROTECTED_TOOLS = new Set(['hammer', 'crowbar', 'iron_key', 'bearer_token', 'lockbox', 'crate', 'lantern', 'sign_banner', 'campfire_kit', 'stone_axe']);
const PROTECTED_CATEGORIES = new Set(['tool', 'token', 'key', 'container', 'banner', 'light', 'media', 'food', 'medical']);
const SMELT_OUTPUT = new Map<string, ItemId>(SMELT_RECIPES.map((recipe) => [recipe.input, recipe.output]));

interface StoveContext {
  artifact: AffordanceArtifact;
  state: StationSmelterState;
}

interface FoodCandidate {
  category: number;
  dist: number;
  id: string;
  itemId: IngredientId | 'berry';
  option: ForageOption;
}

const compareIds = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

const compareNodes = (left: ForageNode, right: ForageNode): number =>
  left.dist - right.dist || compareIds(left.nodeId, right.nodeId);

const packSlotsOf = (me: AffordancePerception): readonly AffordancePackSlot[] =>
  me.packSlots?.length
    ? me.packSlots
    : (me.pack ?? []).map((itemId, slotIndex) => ({ slotIndex, itemId, qty: 1 }));

const countItem = (me: AffordancePerception, itemId: string): number =>
  packSlotsOf(me).reduce((total, slot) => total + (slot.itemId === itemId ? slot.qty : 0), 0);

const hasFood = (me: AffordancePerception): boolean =>
  packSlotsOf(me).some((slot) => (FOOD_ITEMS as readonly string[]).includes(slot.itemId));

const canFitItem = (me: AffordancePerception, itemId: string, qty = 1): boolean => {
  const spec = ITEM_SPECS[itemId as ItemId];
  if (!spec) return false;
  const slots = packSlotsOf(me);
  const free = Math.max(0, BACKPACK_SLOTS - slots.length);
  if (spec.nonStackable) return free >= qty;
  const max = spec.maxStack;
  const mergeSpace = slots.reduce((total, slot) =>
    slot.itemId === itemId && !slot.relicId && !slot.relicTitle
      ? total + Math.max(0, max - slot.qty)
      : total, 0);
  return mergeSpace + free * max >= qty;
};

const smeltOutputOf = (itemId: string): ItemId | undefined => SMELT_OUTPUT.get(itemId);

const isBurningNow = (state: StationSmelterState, now: number): boolean =>
  state.burnStartedAt !== null && state.burnDurationMs > 0 && now < state.burnStartedAt + state.burnDurationMs;

const hasStoveFuel = (state: StationSmelterState): boolean => Boolean(state.fuel && state.fuel.qty > 0);

const stoveAcceptsIngredient = (stove: StoveContext, itemId: IngredientId): boolean => {
  const output = stove.state.output;
  return !output || output.itemId === smeltOutputOf(itemId);
};

const stoveIsUsable = (stove: StoveContext): boolean => {
  const { input, output } = stove.state;
  if (input) {
    if (!(INGREDIENTS as readonly string[]).includes(input.itemId)) return false;
    return !output || output.itemId === smeltOutputOf(input.itemId);
  }
  // With no input, only a ready-to-eat output gives this stove a forage action.
  return !output || (FOOD_ITEMS as readonly string[]).includes(output.itemId);
};

const selectStove = (me: AffordancePerception, now: number): StoveContext | null => {
  const candidates = (me.artifacts ?? [])
    .filter((artifact) => !artifact.dismantled && artifact.accessRule === 'public'
      && (artifact.catalogId === 'cooking_stove' || artifact.station?.kind === 'smelter'))
    .map((artifact) => {
      const station = resolveArtifactStation(artifact, now);
      if (station?.kind !== 'smelter') return null;
      return { artifact, state: evaluateSmelterState(station.smelter, now).nextState };
    })
    .filter((stove): stove is StoveContext => stove !== null && stoveIsUsable(stove))
    .sort((left, right) => left.artifact.dist - right.artifact.dist || compareIds(left.artifact.artifactId, right.artifact.artifactId));
  return candidates[0] ?? null;
};

const nodesOf = (me: AffordancePerception): readonly ForageNode[] => me.forageNodes ?? me.resources ?? [];

const gatherOption = (node: ForageNode): ForageOption => ({
  kind: 'gather_resource',
  label: `Gather ${node.itemId}`,
  targetId: node.nodeId,
  itemId: node.itemId,
  x: node.pos.x,
  z: node.pos.z,
  survival: true,
});

const harvestOption = (crop: AffordanceCrop): ForageOption => ({
  kind: 'harvest_crop',
  label: `Harvest ripe ${crop.cropType}`,
  targetId: crop.id,
  itemId: crop.cropType,
  x: crop.x,
  z: crop.z,
  survival: true,
});

const planDirectFood = (me: AffordancePerception, ignoreCapacity: boolean): ForageOption | null => {
  const berry = nodesOf(me).filter((node) => node.ready && node.itemId === 'berry').sort(compareNodes)[0];
  if (!berry) return null;
  if (!ignoreCapacity && !canFitItem(me, 'berry')) return null;
  return gatherOption(berry);
};

const makeFuelInsert = (stove: StoveContext, itemId: string): ForageOption => ({
  kind: 'station_insert',
  label: `Load ${itemId} into stove fuel`,
  artifact: stove.artifact,
  itemId,
  stationSlot: 'fuel',
  survival: true,
});

const makeInputInsert = (stove: StoveContext, itemId: IngredientId): ForageOption => ({
  kind: 'station_insert',
  label: `Load ${itemId} into cooking stove`,
  artifact: stove.artifact,
  itemId,
  stationSlot: 'input',
  survival: true,
});

const planFuel = (me: AffordancePerception, stove: StoveContext, ignoreCapacity: boolean): ForageOption | null => {
  const carried = FUEL_ORDER.find((itemId) => countItem(me, itemId) > 0);
  if (carried) return makeFuelInsert(stove, carried);
  const timber = nodesOf(me).filter((node) => node.ready && node.itemId === 'timber').sort(compareNodes)[0];
  if (!timber) return null;
  if (!ignoreCapacity && !canFitItem(me, 'timber')) return null;
  return gatherOption(timber);
};

const pickPackIngredient = (me: AffordancePerception, stove: StoveContext): IngredientId | undefined =>
  INGREDIENTS.find((itemId) => countItem(me, itemId) > 0 && stoveAcceptsIngredient(stove, itemId));

const planWithInput = (me: AffordancePerception, stove: StoveContext, now: number, ignoreCapacity: boolean): ForageOption | null => {
  if (isBurningNow(stove.state, now) || hasStoveFuel(stove.state)) return planDirectFood(me, ignoreCapacity);
  return planFuelOrFallback(me, stove, ignoreCapacity);
};

const planIngredient = (
  me: AffordancePerception,
  stove: StoveContext,
  ingredient: IngredientId,
  now: number,
  ignoreCapacity: boolean,
): ForageOption | null => {
  if (!hasStoveFuel(stove.state) && !isBurningNow(stove.state, now)) return planFuelOrFallback(me, stove, ignoreCapacity);
  return makeInputInsert(stove, ingredient);
};

const foodCandidates = (me: AffordancePerception, stove: StoveContext | null): FoodCandidate[] => {
  const list: FoodCandidate[] = [];
  for (const node of nodesOf(me)) {
    const category = NODE_CATEGORY[node.itemId];
    if (!node.ready || category === undefined) continue;
    if (node.itemId !== 'berry' && !(stove && stoveAcceptsIngredient(stove, node.itemId as IngredientId))) continue;
    list.push({ category, dist: node.dist, id: node.nodeId, itemId: node.itemId as IngredientId | 'berry', option: gatherOption(node) });
  }
  for (const crop of me.crops ?? []) {
    if (!crop.ripe || (crop.cropType !== 'berry' && crop.cropType !== 'wheat')) continue;
    if (crop.cropType === 'wheat' && !(stove && stoveAcceptsIngredient(stove, 'wheat'))) continue;
    list.push({
      category: NODE_CATEGORY[crop.cropType]!,
      dist: crop.dist,
      id: crop.id,
      itemId: crop.cropType,
      option: harvestOption(crop),
    });
  }
  return list.sort((left, right) => left.category - right.category || left.dist - right.dist || compareIds(left.id, right.id));
};

const planGather = (me: AffordancePerception, stove: StoveContext | null, ignoreCapacity: boolean): ForageOption | null => {
  const best = foodCandidates(me, stove)[0];
  if (!best) return null;
  if (!ignoreCapacity && !canFitItem(me, best.itemId)) return null;
  return best.option;
};

const planRawMeat = (me: AffordancePerception): ForageOption | null => {
  if ((me.hunger ?? 100) > 5 || (me.hp ?? 100) <= 30 || countItem(me, 'raw_meat') === 0) return null;
  return { kind: 'consume_item', label: 'Eat raw meat', itemId: 'raw_meat', survival: true };
};

/** Cooking stalls without reachable fuel: never ignore ready-to-eat food nearby, then the raw-meat emergency. */
const planFuelOrFallback = (me: AffordancePerception, stove: StoveContext, ignoreCapacity: boolean): ForageOption | null =>
  planFuel(me, stove, ignoreCapacity) ?? planGather(me, null, ignoreCapacity) ?? planRawMeat(me);

const planTakeOutput = (me: AffordancePerception, stove: StoveContext, ignoreCapacity: boolean): ForageOption | null => {
  const output = stove.state.output;
  if (!output || !(FOOD_ITEMS as readonly string[]).includes(output.itemId)) return null;
  if (!ignoreCapacity && !canFitItem(me, output.itemId, output.qty)) return null;
  return {
    kind: 'station_take',
    label: 'Take cooked output from stove',
    artifact: stove.artifact,
    itemId: output.itemId,
    stationSlot: 'output',
    survival: true,
  };
};

const planForageAction = (
  me: AffordancePerception,
  stove: StoveContext | null,
  now: number,
  ignoreCapacity: boolean,
): ForageOption | null => {
  if (!stove) return planGather(me, null, ignoreCapacity) ?? planRawMeat(me);
  const take = planTakeOutput(me, stove, ignoreCapacity);
  if (take) return take;
  if (stove.state.input) return planWithInput(me, stove, now, ignoreCapacity);
  const ingredient = pickPackIngredient(me, stove);
  if (ingredient) return planIngredient(me, stove, ingredient, now, ignoreCapacity);
  return planGather(me, stove, ignoreCapacity) ?? planRawMeat(me);
};

const isAcquisition = (option: ForageOption | null): option is ForageOption =>
  option !== null && ['station_take', 'gather_resource', 'harvest_crop'].includes(option.kind);

const isAcquisitionBlocked = (me: AffordancePerception, option: ForageOption | null, stove: StoveContext | null): boolean => {
  if (!isAcquisition(option) || !option.itemId) return false;
  const qty = option.kind === 'station_take' ? (stove?.state.output?.qty ?? 1) : 1;
  return !canFitItem(me, option.itemId, qty);
};

const isClutterSlot = (slot: AffordancePackSlot): boolean => {
  if (slot.kind !== undefined && slot.kind !== 'item') return false;
  if (slot.relicId || slot.relicTitle || slot.cid) return false;
  const spec = ITEM_SPECS[slot.itemId as ItemId];
  if (!spec) return false;
  if (PROTECTED_TOOLS.has(slot.itemId) || PROTECTED_CATEGORIES.has(spec.category)) return false;
  if ((spec.foodValue ?? 0) !== 0 || (spec.healValue ?? 0) !== 0 || spec.canRevive) return false;
  if ((INGREDIENTS as readonly string[]).includes(slot.itemId)) return false;
  if ((spec.fuelMs ?? 0) > 0) return false;
  return true;
};

const dropClutter = (me: AffordancePerception): ForageOption | null => {
  const junk = packSlotsOf(me)
    .filter(isClutterSlot)
    .sort((left, right) => left.qty - right.qty || left.slotIndex - right.slotIndex)[0];
  if (!junk) return null;
  return {
    kind: 'drop_item',
    label: `Drop ${junk.itemId} to make room`,
    itemId: junk.itemId,
    slotIndex: junk.slotIndex,
    survival: true,
  };
};

const foragePrecondition = (me: AffordancePerception): boolean =>
  typeof me.hunger === 'number' && Number.isFinite(me.hunger) && me.hunger < FORAGE_HUNGER
  && me.vitalState !== 'downed' && (me.hp ?? 100) > 0 && !hasFood(me);

export const planForageStep = (
  me: AffordancePerception,
  opts: { now: number; headless: boolean },
): Omit<CoreAffordanceOption, 'index'> | null => {
  if (!foragePrecondition(me)) return null;
  const stove = selectStove(me, opts.now);
  const desired = planForageAction(me, stove, opts.now, true);
  if (isAcquisitionBlocked(me, desired, stove)) {
    return opts.headless ? dropClutter(me) : planForageAction(me, stove, opts.now, false);
  }
  return planForageAction(me, stove, opts.now, false);
};
