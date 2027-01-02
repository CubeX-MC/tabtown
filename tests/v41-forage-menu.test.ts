import { describe, expect, test } from 'vitest';
import {
  buildCoreAffordances,
  createStandardBrain,
  silentWorkFallback,
  type AffordanceKind,
  type AffordancePackSlot,
  type AffordancePerception,
  type BrainTickInput,
  type CoreAffordanceOption,
} from '../packages/core/src/index';

/**
 * v4.1A planning-menu, fallback, and standard-brain integration (tests A21–A29).
 * Base scene mirrors the acceptance fixture: hunger 40, HP 90, timber x4,
 * resources and forageNodes both carrying berry_far at 13m, one addressed human line.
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
  packSlots: [],
  hp: 90,
  hunger: 40,
  ...patch,
});

const menuOf = (me: AffordancePerception, planning: boolean): CoreAffordanceOption[] =>
  buildCoreAffordances(me, MIND, { now: NOW, rng: RNG, headless: true, planning });

const normalize = <T>(value: T): unknown => JSON.parse(JSON.stringify(value)) as unknown;

const sceneHeard = {
  id: 'h1',
  fromId: 'human_1',
  fromKind: 'human',
  fromName: '阿青',
  text: '有人吗？',
  isAddressed: true,
};

// The legacy gather option spreads resource.pos verbatim, so the resource keeps y: 0.
const berryResource = {
  nodeId: 'berry_far',
  itemId: 'berry',
  pos: { x: 13, y: 0, z: 0 },
  ready: true,
  dist: 13,
};

const berryForageNode = {
  nodeId: 'berry_far',
  itemId: 'berry',
  pos: { x: 13, z: 0 },
  ready: true,
  dist: 13,
};

const sceneMe = (opts: { hunger?: number; withForageNodes?: boolean } = {}): AffordancePerception => {
  const base = baseMe({
    hunger: opts.hunger ?? 40,
    hp: 90,
    packSlots: [{ slotIndex: 0, itemId: 'timber', qty: 4 }],
    resources: [berryResource] as unknown as AffordancePerception['resources'],
    heard: [sceneHeard],
  });
  return opts.withForageNodes === false ? base : { ...base, forageNodes: [berryForageNode] };
};

const NON_PLANNING_BASELINE = [
  {
    kind: 'reply',
    label: 'Reply to 阿青: "有人吗？"',
    requiresSpeech: true,
    targetName: '阿青',
    targetId: 'human_1',
    line: { id: 'h1', fromId: 'human_1', fromKind: 'human', fromName: '阿青', text: '有人吗？', isAddressed: true },
    index: 0,
  },
  {
    kind: 'gather_resource',
    label: 'Gather berry',
    targetId: 'berry_far',
    x: 13,
    y: 0,
    z: 0,
    index: 1,
  },
  {
    kind: 'build_blueprint',
    label: 'Build blueprint "plaza_arch" nearby',
    blueprintId: 'plaza_arch',
    index: 2,
  },
  {
    kind: 'create_artifact',
    label: 'Create a small interactive artifact nearby',
    requiresSpeech: true,
    index: 3,
  },
  {
    kind: 'place_voxel',
    label: 'Place a voxel block at (8, 0, 8)',
    voxelPos: { x: 8, y: 0, z: 8, material: 4 },
    index: 4,
  },
  {
    kind: 'wander',
    label: 'Stroll around and observe the plaza',
    index: 5,
  },
];

type FallbackOption = { kind: AffordanceKind; available?: boolean; survival?: true };

const brainMenu = (): CoreAffordanceOption[] => buildCoreAffordances(
  baseMe({
    hunger: 40,
    hp: 90,
    packSlots: [{ slotIndex: 0, itemId: 'timber', qty: 4 }],
    forageNodes: [{ nodeId: 'berry_far', itemId: 'berry', pos: { x: 20, z: 0 }, ready: true, dist: 20 }],
  }),
  MIND,
  { now: NOW, rng: RNG, headless: true, planning: true },
);

const brainInput = (trigger: BrainTickInput['trigger']): BrainTickInput => ({
  displayName: '小满',
  persona: '居民',
  worldState: {
    self: {
      name: '小满',
      chunk: '0_0',
      pos: { x: 0, y: 0, z: 0 },
      hp: 90,
      hunger: 40,
      vitalState: 'healthy',
      pose: 'stand',
      heldItemId: null,
    },
    timeLabel: '10:00',
    packSlots: [{ slotIndex: 0, itemId: 'timber', qty: 4 }],
    nearbyActors: [],
    salientArtifacts: [],
  },
  episodic: { recalled: [], recentChat: [] },
  repertoire: {
    socialSummary: '',
    activePlanBlock: null,
    affordances: brainMenu(),
  },
  trigger,
  home: { x: 0, z: 0 },
  now: NOW,
  rng: RNG,
});

describe('v4.1A planning menu, fallback, and brain integration (A21–A29)', () => {
  test('A21 planning inserts one survival gather after the head and dedupes the legacy gather', () => {
    const menu = menuOf(sceneMe(), true);
    const survival = menu.filter((option) => option.survival === true);
    expect(survival).toHaveLength(1);
    expect(menu[0]?.kind).toBe('reply');
    expect(menu[1]).toBe(survival[0]);
    expect(survival[0]).toMatchObject({ kind: 'gather_resource', targetId: 'berry_far', survival: true });
    expect(menu.filter((option) =>
      option.targetId === 'berry_far' && (option.kind === 'gather_resource' || option.kind === 'harvest_crop')))
      .toHaveLength(1);
    expect(menu.length).toBeLessThanOrEqual(8);
    expect(menu.map((option) => option.index)).toEqual(menu.map((_, index) => index));
    expect(menu.at(-1)?.kind).toBe('wander');
  });

  test('A22 non-planning menu deep-equals the pre-change baseline with no survival field', () => {
    const menu = menuOf(sceneMe(), false);
    expect(normalize(menu)).toEqual(NON_PLANNING_BASELINE);
    expect(menu.some((option) => 'survival' in option)).toBe(false);
  });

  test('A23 at hunger 80 menus with and without forageNodes are deeply equal', () => {
    const withNodes = menuOf(sceneMe({ hunger: 80 }), true);
    const withoutNodes = menuOf(sceneMe({ hunger: 80, withForageNodes: false }), true);
    expect(normalize(withNodes)).toEqual(normalize(withoutNodes));
    expect(withNodes.some((option) => option.survival === true)).toBe(false);
    expect(withoutNodes.some((option) => option.survival === true)).toBe(false);
  });

  test('A24 planning resource pick avoids filling the backpack when at most 2 slots remain', () => {
    const resources = [
      { nodeId: 'stone', itemId: 'stone', pos: { x: 3, z: 0 }, ready: true, dist: 3 },
      { nodeId: 'timber', itemId: 'timber', pos: { x: 10, z: 0 }, ready: true, dist: 10 },
    ];
    const fullStonePack = (count: number): AffordancePackSlot[] =>
      Array.from({ length: count }, (_, slotIndex) => ({ slotIndex, itemId: 'stone', qty: 16 }));
    const pick = (me: AffordancePerception) =>
      menuOf(me, true).find((option) => option.kind === 'gather_resource')?.targetId;

    const twoFree = baseMe({ hunger: 80, hp: 90, resources, packSlots: fullStonePack(6) });
    expect(pick(twoFree)).toBe('timber');

    const threeFree = baseMe({ hunger: 80, hp: 90, resources, packSlots: fullStonePack(5) });
    expect(pick(threeFree)).toBe('stone');
  });

  test('A25 silentWorkFallback never picks ordinary station work over wander', () => {
    const station: FallbackOption = { kind: 'station_insert', available: true };
    const wander: FallbackOption = { kind: 'wander' };
    expect(silentWorkFallback([station, wander])?.kind).toBe('wander');
  });

  test('A26 silentWorkFallback treats survival station work as an exception', () => {
    const wander: FallbackOption = { kind: 'wander' };
    const survival: FallbackOption = { kind: 'station_insert', available: true, survival: true };
    const picked = silentWorkFallback([wander, survival]);
    expect(picked).toBe(survival);
    expect(picked?.kind).toBe('station_insert');
  });

  test('A27 silentWorkFallback still prefers consume_item over a survival option', () => {
    const meal: FallbackOption = { kind: 'consume_item', available: true };
    const survival: FallbackOption = { kind: 'station_insert', available: true, survival: true };
    expect(silentWorkFallback([meal, survival])?.kind).toBe('consume_item');
  });

  test('A28 empty, thought-only, and garbled replies all fall back to the distant survival target', async () => {
    const brain = createStandardBrain();
    const replies = ['', '{"thought":"嗯"}', '乱码'];
    const thoughts: Array<string | undefined> = [];
    for (const reply of replies) {
      const decision = await brain.tick(brainInput('autonomous'), { generate: async () => reply });
      expect(decision.action?.tool, `reply=${JSON.stringify(reply)}`).toBe('move_to');
      expect(decision.errand?.tool, `reply=${JSON.stringify(reply)}`).toBe('gather_resource');
      expect(decision.errand?.targetId).toBe('berry_far');
      expect(decision.action?.args).toEqual({ x: 20, z: 0 });
      thoughts.push(decision.epistemicUpdate?.thought);
    }
    expect(thoughts[1]).toBe('嗯');
  });

  test('A29 human_direct never triggers survival fallback', async () => {
    const brain = createStandardBrain();

    const empty = await brain.tick(brainInput('human_direct'), { generate: async () => '' });
    expect(empty.action).toBeUndefined();
    expect(empty.errand).toBeUndefined();

    const thought = await brain.tick(brainInput('human_direct'), { generate: async () => '{"thought":"嗯"}' });
    expect(thought.action).toBeUndefined();
    expect(thought.errand).toBeUndefined();
    expect(thought.epistemicUpdate?.thought).toBe('嗯');

    // Plain prose on a direct human turn keeps the existing conversational fallback;
    // it must never become the survival move_to/errand.
    const garbled = await brain.tick(brainInput('human_direct'), { generate: async () => '乱码' });
    expect(garbled.errand).toBeUndefined();
    expect(garbled.rawReason ?? '').not.toMatch(/survival/i);
    expect(garbled.action?.tool).not.toBe('move_to');
    expect(garbled.action?.tool).not.toBe('gather_resource');
    expect(garbled.action).toEqual({ tool: 'say', args: { text: '乱码' } });
  });
});
