import { beforeEach, describe, expect, test, vi } from 'vitest';
import { craftFromBook, gatherHint, nearestStation, stationKindFor, type CraftingTown } from '../src/app/recipeCrafting';
import { addSlotToInventory, emptyInventory, ITEM_IDS, type ActorInventory, type ItemId } from '../packages/core/src/protocol/items';
import { RECIPE_BOOK, recipesFor } from '../packages/core/src/protocol/recipeBook';
import { useTownStore } from '../src/state/useTownStore';
import type { SemanticArtifact } from '../src/types/protocol';

const pack = (items: Partial<Record<ItemId, number>>): ActorInventory =>
  Object.entries(items).reduce((inv, [itemId, qty]) =>
    addSlotToInventory(inv, { kind: 'item', itemId: itemId as ItemId, qty: qty! }).inventory, emptyInventory());
const entry = (key: string) => RECIPE_BOOK.find((e) => e.key === key)!;
const station = (artifactId: string, catalogId: string, x: number) => ({ artifactId, catalogId, pos: { x, y: 0, z: 0 } }) as unknown as SemanticArtifact;
const fakeTown = () => ({
  self: { pos: { x: 0, y: 0, z: 0 } },
  craftItem: vi.fn(() => null), craftRecipe: vi.fn(() => null), stationInsert: vi.fn(() => null), bakeBread: vi.fn(() => null),
});
const run = (town: ReturnType<typeof fakeTown>, key: string, count = 1, openedId?: string) => craftFromBook(town as unknown as CraftingTown, entry(key), count, openedId);

describe('recipe book crafting', () => {
  beforeEach(() => useTownStore.setState({ inventory: pack({}), artifacts: [station('far', 'craft_workbench', 30), station('bench', 'craft_workbench', 1), station('stove', 'cooking_stove', 1)] }));

  test('runs intermediates and the target at the nearest bench', () => {
    useTownStore.setState({ inventory: pack({ herb: 2, wool: 2 }) });
    const town = fakeTown();
    expect(run(town, 'workbench:bandage_cloth')).toBeNull();
    expect(town.craftRecipe.mock.calls).toEqual([['bench', 'cloth', 1], ['bench', 'bandage_cloth', 1]]);
  });

  test('stops at the first failing step', () => {
    useTownStore.setState({ inventory: pack({ herb: 2, wool: 2 }) });
    const town = fakeTown();
    town.craftRecipe.mockReturnValueOnce('失败' as never);
    expect(run(town, 'workbench:bandage_cloth')).toBeTruthy();
    expect(town.craftRecipe).toHaveBeenCalledTimes(1);
  });

  test('refuses bench work out of reach, but hand recipes work anywhere', () => {
    useTownStore.setState({ inventory: pack({ herb: 3, timber: 6 }), artifacts: [station('far', 'craft_workbench', 30)] });
    const town = fakeTown();
    expect(run(town, 'workbench:bandage_herbs')).toBe('要站在工作台旁边');
    expect(town.craftRecipe).not.toHaveBeenCalled();
    expect(run(town, 'hand:crate', 2)).toBeNull();
    expect(town.craftItem).toHaveBeenCalledTimes(2);
  });

  test('an opened station wins over a nearer one', () => {
    expect(nearestStation(useTownStore.getState().artifacts, { x: 0, z: 0 }, 'workbench')?.artifactId).toBe('bench');
    expect(nearestStation(useTownStore.getState().artifacts, { x: 0, z: 0 }, 'workbench', 'far')).toMatchObject({ artifactId: 'far', isInReach: false });
    expect(nearestStation([], { x: 0, z: 0 }, 'smelter')).toBeNull();
  });

  test('loads the stove with the ingredient and enough fuel; flour bakes without fuel', () => {
    useTownStore.setState({ inventory: pack({ wheat: 4, timber: 5, flour: 1 }) });
    const town = fakeTown();
    expect(run(town, 'smelter:wheat', 4)).toBeNull();
    expect(town.stationInsert.mock.calls).toEqual([['stove', 'input', 'wheat', 4], ['stove', 'fuel', 'timber', 2]]);
    expect(run(town, 'oven:bake_bread')).toBeNull();
    expect(town.bakeBread).toHaveBeenCalledWith('stove');
  });

  test('explains missing materials and a full backpack', () => {
    const town = fakeTown();
    expect(run(town, 'workbench:bread')).toBe('材料不足');
    expect(run(town, 'smelter:wheat')).toBeTruthy();
    useTownStore.setState({ inventory: pack({ timber: 16, stone: 16, clay: 16, egg: 16, wool: 16, berry: 16, herb: 16, wheat: 16 }) });
    expect(run(town, 'workbench:bread')).toBe('背包已满');
  });

  test('every ingredient either has a recipe or says where it comes from', () => {
    const used = new Set(RECIPE_BOOK.flatMap((e) => Object.keys(e.ingredients) as ItemId[]));
    for (const id of ITEM_IDS.filter((x) => used.has(x))) expect(recipesFor(id).length > 0 || gatherHint(id) !== null, id).toBe(true);
    expect(stationKindFor(pack({}), entry('hand:crate'))).toBeNull();
  });
});
