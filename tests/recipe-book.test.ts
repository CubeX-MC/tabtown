import { describe, expect, test } from 'vitest';
import { addSlotToInventory, emptyInventory, countItemInInventory, type ActorInventory, type ItemId } from '../packages/core/src/protocol/items';
import {
  MAX_CRAFT_BATCH, RECIPE_BOOK, ingredientStatus, isEntryReady, matchGridEntry, maxCraftable, pickFuel, planCraft, recipesFor, recipesUsing,
} from '../packages/core/src/protocol/recipeBook';
import { matchWorkbenchRecipe } from '../packages/core/src/protocol/stations';

const pack = (items: Partial<Record<ItemId, number>>): ActorInventory =>
  Object.entries(items).reduce((inv, [itemId, qty]) =>
    addSlotToInventory(inv, { kind: 'item', itemId: itemId as ItemId, qty: qty! }).inventory, emptyInventory());
const entry = (key: string) => RECIPE_BOOK.find((e) => e.key === key)!;

describe('recipe book index', () => {
  test('lists every way to make bread and bandages', () => {
    expect(recipesFor('bread').map((e) => e.key)).toEqual(['workbench:bread', 'smelter:wheat', 'oven:bake_bread']);
    expect(recipesFor('bandage').map((e) => e.key)).toEqual(['workbench:bandage_herbs', 'workbench:bandage_cloth']);
    expect(recipesUsing('wool').map((e) => e.output)).toEqual(['cloth']);
  });

  test('keys are unique and every workbench layout is accepted by the real matcher', () => {
    expect(new Set(RECIPE_BOOK.map((e) => e.key)).size).toBe(RECIPE_BOOK.length);
    for (const e of RECIPE_BOOK.filter((x) => x.source === 'workbench')) expect(matchWorkbenchRecipe(e.grid!)?.id).toBe(e.recipeId);
  });

  test('hand recipes are also recognised when laid out on the bench', () => {
    expect(matchGridEntry(entry('hand:hammer').grid!)?.key).toBe('hand:hammer');
    expect(matchGridEntry(entry('hand:crate').grid!)?.key).toBe('workbench:crate');
    expect(matchGridEntry(Array.from({ length: 9 }, () => null))).toBeNull();
    expect(matchGridEntry(['egg', null, null, null, null, null, null, null, null])).toBeNull();
  });
});

describe('craft planning', () => {
  test('makes missing intermediates first', () => {
    const res = planCraft(pack({ herb: 2, wool: 2 }), entry('workbench:bandage_cloth'));
    expect(res.ok && res.plan.steps.map((s) => [s.entry.key, s.count])).toEqual([['workbench:cloth', 1], ['workbench:bandage_cloth', 1]]);
    expect(res.ok && countItemInInventory(res.plan.inventory, 'bandage')).toBe(1);
  });

  test('rounds intermediates up to whole batches and keeps the leftovers', () => {
    const res = planCraft(pack({ timber: 2, stone: 3 }), entry('workbench:stone_axe'));
    expect(res.ok && res.plan.steps.map((s) => s.entry.key)).toEqual(['workbench:sticks', 'workbench:stone_axe']);
    expect(res.ok && countItemInInventory(res.plan.inventory, 'stick')).toBe(2);
  });

  test('uses what is already in the backpack before crafting more', () => {
    const res = planCraft(pack({ stick: 2, timber: 2, stone: 3 }), entry('workbench:stone_axe'));
    expect(res.ok && res.plan.steps).toHaveLength(1);
  });

  test('reports missing materials and a full backpack separately, and never touches the input', () => {
    const empty = pack({});
    expect(planCraft(empty, entry('workbench:bread'))).toEqual({ ok: false, error: 'insufficient_materials' });
    const full = pack({ timber: 16, stone: 16, clay: 16, egg: 16, wool: 16, berry: 16, herb: 16, wheat: 16 });
    const before = JSON.stringify(full);
    expect(planCraft(full, entry('workbench:bread'))).toEqual({ ok: false, error: 'backpack_full' });
    expect(JSON.stringify(full)).toBe(before);
    expect(planCraft(full, entry('smelter:wheat'))).toEqual({ ok: false, error: 'not_plannable' });
  });

  test('max batch counts intermediates and stays within the wire limit', () => {
    expect(maxCraftable(pack({ herb: 7 }), entry('workbench:bandage_herbs'))).toBe(2);
    expect(maxCraftable(pack({ herb: 6, cloth: 1, wool: 4 }), entry('workbench:bandage_cloth'))).toBe(3);
    expect(maxCraftable(pack({ timber: 64 }), entry('workbench:sticks'))).toBe(MAX_CRAFT_BATCH);
    expect(maxCraftable(pack({}), entry('hand:crate'))).toBe(0);
    expect(maxCraftable(pack({ timber: 9 }), entry('hand:crate'))).toBe(3);
  });
});

describe('stove recipes', () => {
  test('need fuel unless the stove already has some; flour needs none', () => {
    expect(isEntryReady(pack({ wheat: 1 }), entry('smelter:wheat'))).toBe(false);
    expect(isEntryReady(pack({ wheat: 1 }), entry('smelter:wheat'), true)).toBe(true);
    expect(isEntryReady(pack({ wheat: 1, stick: 1 }), entry('smelter:wheat'))).toBe(true);
    expect(isEntryReady(pack({ flour: 1 }), entry('oven:bake_bread'))).toBe(true);
    expect(isEntryReady(pack({ herb: 3 }), entry('workbench:bandage_herbs'))).toBe(true);
  });

  test('fuel choice never burns the ingredient and avoids waste', () => {
    expect(pickFuel(pack({ timber: 1 }), entry('smelter:timber'))).toBeNull();
    expect(pickFuel(pack({ timber: 2 }), entry('smelter:timber'))).toBe('timber');
    expect(pickFuel(pack({ charcoal: 1, stick: 1 }), entry('smelter:wheat'))).toBe('stick');
  });

  test('ingredient status shows need and have for a batch', () => {
    expect(ingredientStatus(pack({ herb: 3 }), entry('workbench:bandage_cloth'), 2)).toEqual([
      { itemId: 'herb', need: 4, have: 3 }, { itemId: 'cloth', need: 2, have: 0 },
    ]);
  });
});
