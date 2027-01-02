import { describe, expect, test } from 'vitest';
import {
  addSlotToInventory,
  BACKPACK_SLOTS,
  buildCoreAffordances,
  consumeItemCount,
  emptyInventory,
  emptySmelter,
  evaluateSmelterState,
  FORAGE_HUNGER,
  FORAGE_OVERRIDE_HUNGER,
  insertSmelterSlot,
  planForageStep,
  summarizePackSlots,
  takeSmelterSlot,
  type AffordanceArtifact,
  type AffordanceKind,
  type AffordancePackSlot,
  type AffordancePerception,
  type CoreAffordanceOption,
  type ItemId,
  type StationSmelterState,
} from '../packages/core/src/index';

/**
 * v4.1A core forage state machine (tests A1–A20).
 * Fixtures use NOW = 1_000_000, hunger 40, HP 90, and a default pack of timber x4.
 * Every non-null expectation is checked through planForageStep and through the
 * planning menu so the survival option is also exercised through buildCoreAffordances.
 */
const NOW = 1_000_000;
const RNG = () => 0.5;
const MIND = { greeted: {}, readIds: [], answeredIds: [] };

const baseMe = (patch: Partial<AffordancePerception> = {}): AffordancePerception => ({
  name: '小满',
  chunk: '0_0',
  pos: { x: 0, y: 0, z: 0 },
  home: { x: 0, z: 0 },
  timeLabel: '10:00',
  isTownSquare: false,
  nearby: [],
  heard: [],
  artifacts: [],
  resources: [],
  ruins: [],
  notes: [],
  questions: [],
  furniture: [],
  packSlots: [{ slotIndex: 0, itemId: 'timber', qty: 4 }],
  hp: 90,
  hunger: 40,
  ...patch,
});

const art = (
  patch: Partial<AffordanceArtifact> & Pick<AffordanceArtifact, 'artifactId'>,
): AffordanceArtifact => ({
  name: patch.artifactId,
  accessRule: 'public',
  stateText: '',
  dist: 4,
  x: 4,
  z: 0,
  ...patch,
});

const packSlot = (
  slotIndex: number,
  itemId: string,
  qty: number,
  extra: Partial<AffordancePackSlot> = {},
): AffordancePackSlot => ({ slotIndex, itemId, qty, ...extra });

type ForageNode = {
  nodeId: string;
  itemId: string;
  pos: { x: number; z: number };
  ready: boolean;
  dist: number;
};

const node = (
  nodeId: string,
  itemId: string,
  dist: number,
  extra: Partial<ForageNode> = {},
): ForageNode => ({
  nodeId,
  itemId,
  pos: { x: dist, z: 0 },
  ready: true,
  dist,
  ...extra,
});

const smelter = (patch: Partial<StationSmelterState> = {}): StationSmelterState => ({
  ...emptySmelter(NOW),
  ...patch,
});

const stove = (
  artifactId: string,
  state: StationSmelterState,
  patch: Partial<AffordanceArtifact> = {},
): AffordanceArtifact => art({
  artifactId,
  name: '灶台',
  catalogId: 'cooking_stove',
  station: { kind: 'smelter', smelter: state },
  dist: 4,
  x: 4,
  z: 0,
  ...patch,
});

const cookedStove = (
  artifactId = 'stove_1',
  patch: Partial<AffordanceArtifact> = {},
): AffordanceArtifact => stove(
  artifactId,
  smelter({ output: { itemId: 'cooked_meat', qty: 1 } }),
  patch,
);

const planningMenu = (me: AffordancePerception): CoreAffordanceOption[] =>
  buildCoreAffordances(me, MIND, { now: NOW, rng: RNG, headless: true, planning: true });

const survivalOf = (me: AffordancePerception): CoreAffordanceOption[] =>
  planningMenu(me).filter((option) => option.survival === true);

const planOf = (me: AffordancePerception, headless = true) =>
  planForageStep(me, { now: NOW, headless });

const expectForageOption = (
  me: AffordancePerception,
  expected: { kind: AffordanceKind } & Record<string, unknown>,
): CoreAffordanceOption => {
  const option = planOf(me);
  expect(option, 'planForageStep').not.toBeNull();
  expect(option).toMatchObject(expected);
  expect(option?.survival).toBe(true);
  const menuOptions = survivalOf(me);
  expect(menuOptions, 'planning menu survival count').toHaveLength(1);
  expect(menuOptions[0]).toMatchObject(expected);
  expect(menuOptions[0]?.survival).toBe(true);
  return menuOptions[0]!;
};

const expectNoForage = (me: AffordancePerception): void => {
  expect(planOf(me), 'planForageStep').toBeNull();
  expect(survivalOf(me), 'planning menu survival count').toHaveLength(0);
};

describe('v4.1A forage state machine (A1–A20)', () => {
  test('A1 hunger undefined returns null', () => {
    expectNoForage(baseMe({ hunger: undefined }));
  });

  test('A1b non-finite hunger values are not treated as a valid hunger reading', () => {
    const berry = node('berry_1', 'berry', 10);
    for (const hunger of [null, Number.NaN, Number.POSITIVE_INFINITY]) {
      expectNoForage(baseMe({ hunger: hunger as unknown as number, forageNodes: [berry] }));
    }
  });

  test('A2 hunger threshold is strictly below 45', () => {
    expect(FORAGE_HUNGER).toBe(45);
    expect(FORAGE_OVERRIDE_HUNGER).toBe(10);
    const berry = node('berry_1', 'berry', 10);
    expectNoForage(baseMe({ hunger: 45, forageNodes: [berry] }));
    expectForageOption(
      baseMe({ hunger: 44.9, forageNodes: [berry] }),
      { kind: 'gather_resource', targetId: 'berry_1' },
    );
  });

  test('A3 packed food defers to the urgent consume_item layer', () => {
    const me = baseMe({
      packSlots: [packSlot(0, 'timber', 4), packSlot(1, 'berry', 1)],
      forageNodes: [node('berry_1', 'berry', 10)],
    });
    expectNoForage(me);
    const menu = planningMenu(me);
    expect(menu.some((option) => option.kind === 'consume_item' && option.itemId === 'berry')).toBe(true);
  });

  test('A4 takes cooked meat from stove output', () => {
    const option = expectForageOption(
      baseMe({ artifacts: [cookedStove('stove_1')] }),
      { kind: 'station_take', stationSlot: 'output' },
    );
    expect(option.artifact?.artifactId).toBe('stove_1');
  });

  test('A5 full backpack drops junk before taking cooked output', () => {
    const full = [
      packSlot(0, 'stone', 3),
      packSlot(1, 'stone', 3),
      packSlot(2, 'stone', 3),
      packSlot(3, 'stone', 3),
      packSlot(4, 'clay', 1),
      packSlot(5, 'stone', 3),
      packSlot(6, 'stone', 2),
      packSlot(7, 'stone', 2),
    ];
    const me = baseMe({ packSlots: full, artifacts: [cookedStove('stove_1')] });
    const option = expectForageOption(me, { kind: 'drop_item', slotIndex: 4 });
    expect(option.kind).not.toBe('station_take');
    expect(survivalOf(me).some((candidate) => candidate.kind === 'station_take')).toBe(false);
  });

  test('A6 already-cooking input is not fed again', () => {
    const burning = smelter({
      input: { itemId: 'raw_meat', qty: 1 },
      burnStartedAt: NOW - 1_000,
      burnDurationMs: 30_000,
      cookStartedAt: NOW - 1_000,
      cookDurationMs: 10_000,
    });
    expect(evaluateSmelterState(burning, NOW).isBurning).toBe(true);
    const me = baseMe({
      packSlots: [packSlot(0, 'raw_meat', 1), packSlot(1, 'timber', 4)],
      artifacts: [stove('stove_1', burning)],
    });
    expectNoForage(me);
  });

  test('A7 adds fuel first when input is present but fuel is empty and idle', () => {
    const me = baseMe({
      artifacts: [stove('stove_1', smelter({ input: { itemId: 'raw_meat', qty: 1 } }))],
    });
    const option = expectForageOption(me, {
      kind: 'station_insert',
      stationSlot: 'fuel',
      itemId: 'timber',
    });
    expect(option.artifact?.artifactId).toBe('stove_1');
  });

  test('A8 gathers a far timber node when no fuel is carried', () => {
    const me = baseMe({
      packSlots: [],
      artifacts: [stove('stove_1', smelter({ input: { itemId: 'raw_meat', qty: 1 } }))],
      forageNodes: [node('timber_far', 'timber', 30)],
    });
    expectForageOption(me, {
      kind: 'gather_resource',
      targetId: 'timber_far',
      x: 30,
      z: 0,
    });
  });

  test('A9 fuel writeback makes the next step feed input', () => {
    const me1 = baseMe({
      packSlots: [packSlot(0, 'raw_meat', 1), packSlot(1, 'timber', 4)],
      artifacts: [stove('stove_1', emptySmelter(NOW))],
    });
    expectForageOption(me1, {
      kind: 'station_insert',
      stationSlot: 'fuel',
      itemId: 'timber',
    });
    const put = insertSmelterSlot(emptySmelter(NOW), 'fuel', 'timber', 1, NOW);
    expect(put.ok).toBe(true);
    if (!put.ok) return;
    const me2 = baseMe({
      packSlots: me1.packSlots,
      artifacts: [stove('stove_1', put.state)],
    });
    expectForageOption(me2, {
      kind: 'station_insert',
      stationSlot: 'input',
      itemId: 'raw_meat',
    });
  });

  test('A10 foreign input blocks the stove and falls back to berries', () => {
    const me = baseMe({
      artifacts: [stove('stove_1', smelter({ input: { itemId: 'iron_ore', qty: 1 } }))],
      forageNodes: [node('berry_1', 'berry', 10)],
    });
    const option = expectForageOption(me, { kind: 'gather_resource', targetId: 'berry_1' });
    expect(option.kind).not.toBe('station_insert');
  });

  test('A11 berries outrank a much closer egg node when a stove exists', () => {
    const me = baseMe({
      artifacts: [stove('stove_1', emptySmelter(NOW))],
      forageNodes: [
        node('berry_far', 'berry', 24),
        node('egg_near', 'egg', 5),
      ],
    });
    expectForageOption(me, { kind: 'gather_resource', targetId: 'berry_far' });
  });

  test('A12 without a stove an egg node is not worth gathering', () => {
    expectNoForage(baseMe({
      artifacts: [],
      forageNodes: [node('egg_near', 'egg', 5)],
    }));
  });

  test('A13 a non-ready berry node is skipped in favor of the next category', () => {
    const me = baseMe({
      artifacts: [stove('stove_1', emptySmelter(NOW))],
      forageNodes: [
        node('berry_unready', 'berry', 2, { ready: false }),
        node('egg_ready', 'egg', 10),
      ],
    });
    expectForageOption(me, { kind: 'gather_resource', targetId: 'egg_ready' });
  });

  test('A14 equal-distance stoves always choose the lexicographically smaller artifactId', () => {
    const a = cookedStove('a', { dist: 5, x: 5 });
    const b = cookedStove('b', { dist: 5, x: 5 });
    const first = expectForageOption(
      baseMe({ artifacts: [b, a] }),
      { kind: 'station_take', stationSlot: 'output' },
    );
    expect(first.artifact?.artifactId).toBe('a');
    const second = expectForageOption(
      baseMe({ artifacts: [a, b] }),
      { kind: 'station_take', stationSlot: 'output' },
    );
    expect(second.artifact?.artifactId).toBe('a');
  });

  test('A15 holder_only or dismantled stoves are ignored', () => {
    expectNoForage(baseMe({
      artifacts: [cookedStove('stove_holder', { accessRule: 'holder_only', dist: 2, x: 2 })],
    }));
    expectNoForage(baseMe({
      artifacts: [cookedStove('stove_broken', { dismantled: true, dist: 2, x: 2 })],
    }));
  });

  test('A15b nearest unusable stove never blocks a farther usable stove', () => {
    const foreignInput = stove(
      'a_foreign',
      smelter({ input: { itemId: 'iron_ore', qty: 1 } }),
      { dist: 2, x: 2 },
    );
    const readyOutput = cookedStove('b_ready', { dist: 6, x: 6 });
    const take = expectForageOption(
      baseMe({ artifacts: [readyOutput, foreignInput] }),
      { kind: 'station_take', stationSlot: 'output' },
    );
    expect(take.artifact?.artifactId).toBe('b_ready');

    const charcoalOnly = stove(
      'a_charcoal',
      smelter({ output: { itemId: 'charcoal', qty: 1 } }),
      { dist: 1, x: 1 },
    );
    const emptyStove = stove('b_empty', emptySmelter(NOW), { dist: 5, x: 5 });
    const fuel = expectForageOption(
      baseMe({
        packSlots: [packSlot(0, 'raw_meat', 1), packSlot(1, 'timber', 4)],
        artifacts: [charcoalOnly, emptyStove],
      }),
      { kind: 'station_insert', stationSlot: 'fuel', itemId: 'timber' },
    );
    expect(fuel.artifact?.artifactId).toBe('b_empty');
  });

  test('A16 full backpack drops the least-qty junk slot and protects relics and tools', () => {
    const pack = [
      packSlot(0, 'disc_relic', 1, { relicId: 'relic_disc', relicTitle: '旧唱片', kind: 'midi' }),
      packSlot(1, 'hammer', 1),
      packSlot(2, 'stone', 3),
      packSlot(3, 'clay', 1),
      packSlot(4, 'stone', 2),
      packSlot(5, 'crowbar', 1),
      packSlot(6, 'book_relic', 1, { relicId: 'relic_book', relicTitle: '旧书', kind: 'text' }),
      packSlot(7, 'floppy_relic', 1, { relicId: 'relic_floppy', relicTitle: '旧盘', kind: 'pointer' }),
    ];
    const me = baseMe({ packSlots: pack, artifacts: [cookedStove('stove_1')] });
    expectForageOption(me, { kind: 'drop_item', slotIndex: 3 });
  });

  test('A17 a backpack of only relics and tools cannot drop anything', () => {
    const pack = [
      packSlot(0, 'book_relic', 1, { relicId: 'r_book', relicTitle: '旧书', kind: 'text' }),
      packSlot(1, 'disc_relic', 1, { relicId: 'r_disc', relicTitle: '旧唱片', kind: 'midi' }),
      packSlot(2, 'floppy_relic', 1, { relicId: 'r_floppy', relicTitle: '旧盘', kind: 'pointer' }),
      packSlot(3, 'hammer', 1),
      packSlot(4, 'crowbar', 1),
      packSlot(5, 'iron_key', 1),
      packSlot(6, 'bearer_token', 1),
      packSlot(7, 'lockbox', 1),
    ];
    const me = baseMe({ packSlots: pack, artifacts: [cookedStove('stove_1')] });
    expectNoForage(me);
    expect(planningMenu(me).some((option) => option.kind === 'drop_item')).toBe(false);
  });

  test('A18 emergency raw meat only when hunger <= 5 and HP > 30', () => {
    const rawMeatOnly = [packSlot(0, 'raw_meat', 1)];
    expectForageOption(
      baseMe({ hunger: 5, hp: 31, packSlots: rawMeatOnly }),
      { kind: 'consume_item', itemId: 'raw_meat' },
    );
    expectNoForage(baseMe({ hunger: 5, hp: 30, packSlots: rawMeatOnly }));
    expectNoForage(baseMe({ hunger: 6, hp: 90, packSlots: rawMeatOnly }));
  });

  test('A18b carried ingredient without reachable fuel falls back to the nearest edible berry', () => {
    const me = baseMe({
      packSlots: [packSlot(0, 'egg', 1)],
      artifacts: [stove('stove_1', smelter())],
      forageNodes: [
        node('berry_far', 'berry', 20),
        node('berry_near', 'berry', 10),
        node('timber_cooling', 'timber', 3, { ready: false }),
      ],
    });
    expect(planOf(me)).toMatchObject({ kind: 'gather_resource', targetId: 'berry_near', survival: true });
    expect(survivalOf(me).map((option) => option.targetId)).toEqual(['berry_near']);

    const timberReady = { ...me, forageNodes: [node('berry_near', 'berry', 10), node('timber_1', 'timber', 30)] };
    expect(planOf(timberReady)).toMatchObject({ kind: 'gather_resource', targetId: 'timber_1' });
  });

  test('A18c loaded but unfueled stove falls back to berries when no fuel is reachable', () => {
    const me = baseMe({
      packSlots: [],
      artifacts: [stove('stove_1', smelter({ input: { itemId: 'egg', qty: 1 } }))],
      forageNodes: [node('egg_1', 'egg', 2), node('berry_1', 'berry', 10)],
    });
    expect(planOf(me)).toMatchObject({ kind: 'gather_resource', targetId: 'berry_1', survival: true });
  });

  test('A18d unfueled cooking with no berries eats raw meat only under the emergency rule', () => {
    const starving = (hunger: number, hp: number) => baseMe({
      hunger,
      hp,
      packSlots: [packSlot(0, 'raw_meat', 1)],
      artifacts: [stove('stove_1', smelter())],
      forageNodes: [node('egg_1', 'egg', 2)],
    });
    expect(planOf(starving(5, 31))).toMatchObject({ kind: 'consume_item', itemId: 'raw_meat', survival: true });
    expect(planOf(starving(5, 30))).toBeNull();
    expect(planOf(starving(6, 90))).toBeNull();
  });

  test('A19 downed citizens are not given forage options', () => {
    expectNoForage(baseMe({
      hunger: 40,
      hp: 60,
      vitalState: 'downed',
      artifacts: [cookedStove('stove_1')],
      forageNodes: [node('berry_1', 'berry', 10)],
    }));
  });

  test('A20 full state-machine progression reaches cooked food within 8 steps without double-feeding input', () => {
    type ForageNodeItem = 'berry' | 'raw_meat' | 'timber';
    const nodes: Array<{
      nodeId: string;
      itemId: ForageNodeItem;
      pos: { x: number; z: number };
      ready: boolean;
      dist: number;
    }> = [
      { nodeId: 'berry_node', itemId: 'berry', pos: { x: 10, z: 0 }, ready: true, dist: 10 },
      { nodeId: 'raw_meat_node', itemId: 'raw_meat', pos: { x: 12, z: 0 }, ready: true, dist: 12 },
      { nodeId: 'timber_node', itemId: 'timber', pos: { x: 8, z: 0 }, ready: true, dist: 8 },
    ];
    let inventory = emptyInventory(BACKPACK_SLOTS);
    let smelterState = emptySmelter(NOW);
    let clock = NOW;
    const stoveBase = art({
      artifactId: 'stove_home',
      name: '灶台',
      catalogId: 'cooking_stove',
      dist: 4,
      x: 4,
      z: 0,
    });
    const meNow = (): AffordancePerception => baseMe({
      hunger: 40,
      hp: 90,
      packSlots: summarizePackSlots(inventory, clock),
      artifacts: [{ ...stoveBase, station: { kind: 'smelter', smelter: smelterState } }],
      forageNodes: nodes,
    });
    const steps: Array<{
      kind: AffordanceKind;
      stationSlot?: string;
      itemId?: string;
      targetId?: string;
    }> = [];
    let ateCooked = false;

    for (let step = 0; step < 8 && !ateCooked; step += 1) {
      const me = meNow();
      const packed = (me.packSlots ?? []).some((slot) =>
        ['berry', 'cooked_meat', 'bread', 'cooked_egg', 'herb_tea'].includes(slot.itemId));
      if (packed) {
        const eat = buildCoreAffordances(me, MIND, { now: clock, rng: RNG, headless: true, planning: true })
          .find((option) => option.kind === 'consume_item');
        expect(eat, `step ${step}: emergency consume_item`).toBeDefined();
        if (!eat?.itemId) break;
        const next = consumeItemCount(inventory, eat.itemId as ItemId, 1);
        expect(next, `step ${step}: consume ${eat.itemId}`).not.toBeNull();
        if (!next) break;
        inventory = next;
        steps.push({ kind: 'consume_item', itemId: eat.itemId });
        if (eat.itemId === 'cooked_meat') ateCooked = true;
      } else {
        const option = planForageStep(me, { now: clock, headless: true });
        expect(option, `step ${step}: planForageStep`).not.toBeNull();
        const menuOptions = buildCoreAffordances(me, MIND, { now: clock, rng: RNG, headless: true, planning: true })
          .filter((candidate) => candidate.survival === true);
        expect(menuOptions, `step ${step}: survival count`).toHaveLength(1);
        if (!option) break;
        steps.push({
          kind: option.kind,
          ...(option.stationSlot ? { stationSlot: option.stationSlot } : {}),
          ...(option.itemId ? { itemId: option.itemId } : {}),
          ...(option.targetId ? { targetId: option.targetId } : {}),
        });
        if (option.kind === 'gather_resource') {
          const found = nodes.find((candidate) => candidate.nodeId === option.targetId);
          expect(found, `step ${step}: gather node ${String(option.targetId)}`).toBeDefined();
          if (!found) break;
          found.ready = false;
          const added = addSlotToInventory(inventory, { kind: 'item', itemId: found.itemId, qty: 1 });
          expect(added.remainder, `step ${step}: add ${found.itemId}`).toBe(0);
          inventory = added.inventory;
        } else if (option.kind === 'station_insert') {
          if (!option.itemId) throw new Error(`step ${step}: station_insert without itemId`);
          const put = insertSmelterSlot(
            smelterState,
            option.stationSlot === 'fuel' ? 'fuel' : 'input',
            option.itemId,
            1,
            clock,
          );
          expect(put.ok, `step ${step}: insert ${option.itemId}`).toBe(true);
          if (!put.ok) break;
          smelterState = put.state;
          const next = consumeItemCount(inventory, option.itemId as ItemId, 1);
          expect(next, `step ${step}: consume inserted ${option.itemId}`).not.toBeNull();
          if (!next) break;
          inventory = next;
        } else if (option.kind === 'station_take') {
          const took = takeSmelterSlot(smelterState, 'output', clock);
          expect(took.ok, `step ${step}: take output`).toBe(true);
          if (!took.ok) break;
          smelterState = took.state;
          const added = addSlotToInventory(inventory, {
            kind: 'item',
            itemId: took.stack.itemId,
            qty: took.stack.qty,
          });
          expect(added.remainder, `step ${step}: add output`).toBe(0);
          inventory = added.inventory;
        } else {
          throw new Error(`step ${step}: unexpected forage kind ${option.kind}`);
        }
      }
      // Advance simulated time so the 30s timber fuel fully cooks the input before the next decision.
      clock += 31_000;
    }

    expect(ateCooked, 'ate cooked food').toBe(true);
    expect(steps.length).toBeLessThanOrEqual(8);
    expect(steps.map((step) => step.kind)).toEqual([
      'gather_resource',
      'consume_item',
      'gather_resource',
      'gather_resource',
      'station_insert',
      'station_insert',
      'station_take',
      'consume_item',
    ]);
    expect(steps[0]?.targetId).toBe('berry_node');
    expect(steps[2]?.targetId).toBe('raw_meat_node');
    expect(steps[3]?.targetId).toBe('timber_node');
    expect(steps[4]).toMatchObject({ kind: 'station_insert', stationSlot: 'fuel', itemId: 'timber' });
    expect(steps[5]).toMatchObject({ kind: 'station_insert', stationSlot: 'input', itemId: 'raw_meat' });
    expect(steps[6]).toMatchObject({ kind: 'station_take', stationSlot: 'output' });
    expect(steps[7]).toMatchObject({ kind: 'consume_item', itemId: 'cooked_meat' });
    for (let i = 1; i < steps.length; i += 1) {
      const prev = steps[i - 1]!;
      const cur = steps[i]!;
      const repeatedInput = prev.kind === 'station_insert' && prev.stationSlot === 'input'
        && cur.kind === 'station_insert' && cur.stationSlot === 'input'
        && prev.itemId === cur.itemId;
      expect(repeatedInput, `consecutive identical station_insert input at step ${i}`).toBe(false);
    }
  });
});
