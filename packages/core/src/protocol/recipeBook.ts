/**
 * Recipe book: one read-only index over every way to make an item (by hand, at a
 * workbench, in a stove), plus a planner that also makes missing intermediates.
 * Recipes stay defined in items.ts / stations.ts / production.ts; nothing here is wire data.
 */
import {
  CRAFT_RECIPES,
  ITEM_SPECS,
  countItemInInventory,
  craftItemInInventory,
  type ActorInventory,
  type CraftableItemId,
  type ItemId,
} from './items.js';
import { BAKE_BREAD_RECIPE } from './production.js';
import { SMELT_RECIPES, WORKBENCH_RECIPES, craftWorkbenchRecipe, matchWorkbenchRecipe, type WorkbenchRecipe } from './stations.js';

/** `oven` is the fuel-free flour bake on a stove; `smelter` is timed cooking that burns fuel. */
export type RecipeSource = 'hand' | 'workbench' | 'smelter' | 'oven';
export type Ingredients = Partial<Record<ItemId, number>>;

export interface RecipeEntry {
  /** Stable key, e.g. `workbench:bread`. */
  key: string;
  source: RecipeSource;
  /** Id the source's own craft call expects. */
  recipeId: string;
  output: ItemId;
  outputQty: number;
  ingredients: Ingredients;
  /** 3×3 row-major layout for hand and workbench recipes. */
  grid?: ReadonlyArray<ItemId | null>;
  cookMs?: number;
}

export interface CraftStep {
  entry: RecipeEntry;
  count: number;
}

export interface CraftPlan {
  /** Intermediates first, the requested recipe last. */
  steps: CraftStep[];
  inventory: ActorInventory;
}

export type CraftPlanResult = { ok: true; plan: CraftPlan } | { ok: false; error: 'insufficient_materials' | 'backpack_full' | 'not_plannable' };

/** One craft call accepts at most this many batches (see the `craft_recipe` validator). */
export const MAX_CRAFT_BATCH = 8;
const GRID_CELLS = 9;
const MAX_CHAIN_DEPTH = 4;

const pairs = (need: Ingredients): Array<[ItemId, number]> => Object.entries(need) as Array<[ItemId, number]>;

const layOut = (need: Ingredients): Array<ItemId | null> => {
  const cells = pairs(need).flatMap(([id, n]) => Array.from({ length: n }, () => id));
  return Array.from({ length: GRID_CELLS }, (_, i) => cells[i] ?? null);
};

const countCells = (cells: ReadonlyArray<ItemId | null>): Ingredients =>
  cells.reduce<Ingredients>((acc, id) => (id ? { ...acc, [id]: (acc[id] ?? 0) + 1 } : acc), {});

const workbenchEntry = (r: WorkbenchRecipe): RecipeEntry => {
  const ingredients = r.shapeless ?? countCells(r.shaped ?? []);
  return {
    key: `workbench:${r.id}`, source: 'workbench', recipeId: r.id, output: r.output, outputQty: r.outputQty,
    ingredients, grid: r.shaped ?? layOut(ingredients),
  };
};

export const RECIPE_BOOK: readonly RecipeEntry[] = [
  ...Object.values(CRAFT_RECIPES).map((r): RecipeEntry => ({
    key: `hand:${r.output}`, source: 'hand', recipeId: r.output, output: r.output, outputQty: 1,
    ingredients: r.ingredients, grid: layOut(r.ingredients),
  })),
  ...WORKBENCH_RECIPES.map(workbenchEntry),
  ...SMELT_RECIPES.map((r): RecipeEntry => ({
    key: `smelter:${r.input}`, source: 'smelter', recipeId: r.input, output: r.output, outputQty: 1,
    ingredients: { [r.input]: 1 }, cookMs: r.cookDurationMs,
  })),
  {
    key: 'oven:bake_bread', source: 'oven', recipeId: 'bake_bread',
    output: BAKE_BREAD_RECIPE.output.itemId, outputQty: BAKE_BREAD_RECIPE.output.qty,
    ingredients: { [BAKE_BREAD_RECIPE.input.itemId]: BAKE_BREAD_RECIPE.input.qty },
  },
];

/** Every way to make an item, in book order. */
export const recipesFor = (itemId: ItemId): RecipeEntry[] => RECIPE_BOOK.filter((e) => e.output === itemId);

/** Every recipe that consumes an item. */
export const recipesUsing = (itemId: ItemId): RecipeEntry[] => RECIPE_BOOK.filter((e) => (e.ingredients[itemId] ?? 0) > 0);

/** What a free-form 3×3 grid makes: workbench recipes first, then hand recipes laid out on the bench. */
export const matchGridEntry = (grid: ReadonlyArray<ItemId | null>): RecipeEntry | null => {
  const bench = matchWorkbenchRecipe(grid);
  if (bench) return RECIPE_BOOK.find((e) => e.key === `workbench:${bench.id}`) ?? null;
  const placed = pairs(countCells(grid));
  if (placed.length === 0) return null;
  return RECIPE_BOOK.find((e) => e.source === 'hand'
    && pairs(e.ingredients).length === placed.length
    && placed.every(([id, n]) => e.ingredients[id] === n)) ?? null;
};

export interface IngredientStatus { itemId: ItemId; need: number; have: number }

export const ingredientStatus = (inv: ActorInventory, entry: RecipeEntry, count = 1): IngredientStatus[] =>
  pairs(entry.ingredients).map(([itemId, n]) => ({ itemId, need: n * count, have: countItemInInventory(inv, itemId) }));

const isInstant = (entry: RecipeEntry): boolean => entry.source === 'hand' || entry.source === 'workbench';

const applyOnce = (inv: ActorInventory, entry: RecipeEntry, count: number): ReturnType<typeof craftWorkbenchRecipe> | { ok: boolean; inventory: ActorInventory; error?: string } => {
  if (entry.source === 'workbench') return craftWorkbenchRecipe(inv, entry.recipeId, count);
  let working = inv;
  for (let i = 0; i < count; i += 1) {
    const made = craftItemInInventory(working, entry.recipeId as CraftableItemId);
    if (!made.ok) return { ok: false, inventory: inv, error: made.error };
    working = made.inventory;
  }
  return { ok: true, inventory: working };
};

const failOf = (error: string | undefined): CraftPlanResult =>
  ({ ok: false, error: error === 'backpack_full' ? 'backpack_full' : 'insufficient_materials' });

const planStep = (inv: ActorInventory, entry: RecipeEntry, count: number, making: readonly ItemId[]): CraftPlanResult => {
  if (making.includes(entry.output) || making.length >= MAX_CHAIN_DEPTH || count > MAX_CRAFT_BATCH) return failOf(undefined);
  let plan: CraftPlan = { steps: [], inventory: inv };
  for (const { itemId, need, have } of ingredientStatus(inv, entry, count)) {
    if (have >= need) continue;
    const made = planIntermediate(plan.inventory, itemId, need, [...making, entry.output]);
    if (!made.ok) return made;
    plan = { steps: [...plan.steps, ...made.plan.steps], inventory: made.plan.inventory };
  }
  // The final craft re-checks everything, so an intermediate that ate a shared ingredient fails here.
  const done = applyOnce(plan.inventory, entry, count);
  if (!done.ok) return failOf('error' in done ? done.error : undefined);
  return { ok: true, plan: { steps: [...plan.steps, { entry, count }], inventory: done.inventory } };
};

const planIntermediate = (inv: ActorInventory, itemId: ItemId, need: number, making: readonly ItemId[]): CraftPlanResult => {
  let firstError: CraftPlanResult = failOf(undefined);
  for (const sub of recipesFor(itemId).filter(isInstant)) {
    const missing = need - countItemInInventory(inv, itemId);
    const res = planStep(inv, sub, Math.ceil(missing / sub.outputQty), making);
    if (res.ok) return res;
    if (res.error === 'backpack_full') firstError = res;
  }
  return firstError;
};

/** Ordered crafts that end in `count` batches of `entry`, making missing intermediates on the way. Pure simulation. */
export const planCraft = (inv: ActorInventory, entry: RecipeEntry, count = 1): CraftPlanResult => {
  if (!isInstant(entry)) return { ok: false, error: 'not_plannable' };
  return planStep(inv, entry, Math.max(1, Math.floor(count)), []);
};

/** Largest batch `planCraft` accepts right now, 0 when not even one works. */
export const maxCraftable = (inv: ActorInventory, entry: RecipeEntry): number => {
  for (let n = MAX_CRAFT_BATCH; n >= 1; n -= 1) if (planCraft(inv, entry, n).ok) return n;
  return 0;
};

/** Whether the backpack alone covers a recipe; `hasFuel` covers a stove that is already lit or loaded. */
export const isEntryReady = (inv: ActorInventory, entry: RecipeEntry, hasFuel = false): boolean => {
  if (isInstant(entry)) return planCraft(inv, entry).ok;
  if (ingredientStatus(inv, entry).some((s) => s.have < s.need)) return false;
  return entry.source === 'oven' || hasFuel || pickFuel(inv, entry) !== null;
};

/** Best fuel in the backpack for a timed recipe: shortest burn that finishes one item, never the last ingredient itself. */
export const pickFuel = (inv: ActorInventory, entry: RecipeEntry): ItemId | null => {
  const spare = (id: ItemId) => countItemInInventory(inv, id) - (entry.ingredients[id] ?? 0);
  const fuels = (Object.keys(ITEM_SPECS) as ItemId[])
    .filter((id) => (ITEM_SPECS[id].fuelMs ?? 0) > 0 && spare(id) > 0)
    .sort((a, b) => (ITEM_SPECS[a].fuelMs ?? 0) - (ITEM_SPECS[b].fuelMs ?? 0));
  return fuels.find((id) => (ITEM_SPECS[id].fuelMs ?? 0) >= (entry.cookMs ?? 0)) ?? fuels[0] ?? null;
};
