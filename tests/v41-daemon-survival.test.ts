import { describe, expect, test } from 'vitest';
import {
  createSigner,
  createStandardBrain,
  generateSecretKeyHex,
  inventoryFromPackSlots,
  resourceNodesForChunk,
  type ActorInventory,
  type ActorVitals,
  type AgentBrain,
  type BrainTickInput,
  type PromptMessage,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen, type DaemonCitizen } from '../packages/daemon/src/daemon';
import { createAutonomousAgentLoop } from '../packages/daemon/src/fleet/agentLoop';
import { createConcurrencyQueue } from '../packages/daemon/src/fleet/llmQueue';

const START = 1_800_000_213_000;
const STEP_MS = 30_000;
const STOVE_POS = { x: 8.8, z: -4.2 } as const;
const CONSUME_OK = /consume_item ok/;

type SeedVitals = Pick<ActorVitals, 'hp' | 'hunger' | 'state'>;
type TestGenerate = (messages: PromptMessage[], maxTokens: number) => Promise<string>;
type SmelterStack = { itemId: string; qty: number } | null;
type ArtifactRow = {
  artifactId: string;
  catalogId?: string;
  station?: { kind?: string; smelter?: { input?: SmelterStack; fuel?: SmelterStack; output?: SmelterStack } };
};

const bootCitizen = async (
  now: () => number,
  opts: { vitals?: SeedVitals; inventory?: ActorInventory } = {},
): Promise<DaemonCitizen> => {
  const secretKeyHex = generateSecretKeyHex();
  const signer = createSigner(secretKeyHex);
  const storage = createMemoryStorage();
  await storage.set('state:citizen', {
    pos: { x: 0, y: 0, z: 8 },
    chunkKey: '0_0',
    pose: 'stand',
    ...(opts.vitals ? { vitals: { ...opts.vitals, lastVitalSyncAt: now() } } : {}),
    ...(opts.inventory ? { inventory: opts.inventory } : {}),
  });
  const citizen = await createDaemonCitizen({
    secretKeyHex,
    displayName: '觅食者',
    chunks: ['0_0'],
    storage,
    transport: createLoopbackBus().connect(signer.peerId),
    nativeStepMs: 0,
    antiEntropyMs: 0,
    now,
  });
  await citizen.start();
  return citizen;
};

const makeLoop = (
  citizen: DaemonCitizen,
  opts: { generate: TestGenerate; onLog: (line: string) => void; brain?: AgentBrain },
) =>
  createAutonomousAgentLoop({
    citizen,
    persona: '在镇上自己找食物、生火做饭的居民',
    intervalSec: 3600,
    enableConsolidation: false,
    llmQueue: createConcurrencyQueue(1),
    generate: opts.generate,
    onLog: opts.onLog,
    ...(opts.brain ? { brain: opts.brain } : {}),
  });

const readSelf = (citizen: DaemonCitizen) =>
  citizen.readResource('town://self') as { vitals: ActorVitals; inventory: ActorInventory };

const readInventory = (citizen: DaemonCitizen) =>
  citizen.readResource('town://inventory') as ActorInventory;

const readArtifacts = (citizen: DaemonCitizen) =>
  citizen.readResource('town://artifacts') as ArtifactRow[];

const itemIds = (inventory: ActorInventory): string[] =>
  inventory.slots.flatMap((slot) => (slot?.kind === 'item' ? [slot.itemId] : []));

const cookedCount = (inventory: ActorInventory): number =>
  inventory.slots.reduce(
    (total, slot) => total + (slot?.kind === 'item' && slot.itemId.startsWith('cooked_') ? slot.qty : 0),
    0,
  );

describe('v4.1A daemon survival loop (A30-A37)', () => {
  test('A30 empty LLM answers: forages and eats for 360 rounds (3h)', async () => {
    let nowMs = START;
    const citizen = await bootCitizen(() => nowMs);
    const logs: string[] = [];
    const loop = makeLoop(citizen, { generate: async () => '', onLog: (line) => { logs.push(line); } });
    try {
      for (let round = 1; round <= 360; round += 1) {
        nowMs += STEP_MS;
        await loop.tickOnce();
        const { vitals } = readSelf(citizen);
        expect(vitals.hunger, `A30 round ${round}: hunger`).toBeGreaterThan(0);
        expect(vitals.state, `A30 round ${round}: vital state`).not.toBe('downed');
      }
      const meals = logs.filter((line) => CONSUME_OK.test(line)).length;
      expect(meals, 'A30 should log at least three successful consume_item actions').toBeGreaterThanOrEqual(3);
    } finally {
      loop.stop();
      await citizen.stop();
    }
  }, 90_000);

  test('A31 thought-only LLM answer: still forages and eats for 360 rounds (3h)', async () => {
    let nowMs = START;
    const citizen = await bootCitizen(() => nowMs);
    const logs: string[] = [];
    const loop = makeLoop(citizen, {
      generate: async () => '{"thought":"今天天气不错"}',
      onLog: (line) => { logs.push(line); },
    });
    try {
      for (let round = 1; round <= 360; round += 1) {
        nowMs += STEP_MS;
        await loop.tickOnce();
        const { vitals } = readSelf(citizen);
        expect(vitals.hunger, `A31 round ${round}: hunger`).toBeGreaterThan(0);
        expect(vitals.state, `A31 round ${round}: vital state`).not.toBe('downed');
      }
      const meals = logs.filter((line) => CONSUME_OK.test(line)).length;
      expect(meals, 'A31 should log at least three successful consume_item actions').toBeGreaterThanOrEqual(3);
    } finally {
      loop.stop();
      await citizen.stop();
    }
  }, 90_000);

  test('A32 throwing LLM (llm_empty_response): survival fallback still forages and eats for 360 rounds', async () => {
    let nowMs = START;
    const citizen = await bootCitizen(() => nowMs);
    const logs: string[] = [];
    const loop = makeLoop(citizen, {
      generate: async () => { throw new Error('llm_empty_response'); },
      onLog: (line) => { logs.push(line); },
    });
    try {
      for (let round = 1; round <= 360; round += 1) {
        nowMs += STEP_MS;
        await loop.tickOnce();
        const { vitals } = readSelf(citizen);
        expect(vitals.hunger, `A32 round ${round}: hunger`).toBeGreaterThan(0);
        expect(vitals.state, `A32 round ${round}: vital state`).not.toBe('downed');
      }
      const meals = logs.filter((line) => CONSUME_OK.test(line)).length;
      expect(meals, 'A32 should log at least three successful consume_item actions').toBeGreaterThanOrEqual(3);
      expect(logs.some((line) => line.includes('survival fallback')), 'A32 should log survival fallback').toBe(true);
    } finally {
      loop.stop();
      await citizen.stop();
    }
  }, 90_000);

  test('A33 always-wander LLM: last-defense survival override keeps hunger above zero for 360 rounds', async () => {
    let nowMs = START;
    const citizen = await bootCitizen(() => nowMs);
    const logs: string[] = [];
    const standard = createStandardBrain();
    let currentInput: BrainTickInput | undefined;
    const brain: AgentBrain = {
      id: 'wander-capture',
      tick: (input, ctx) => {
        currentInput = input;
        return standard.tick(input, ctx);
      },
    };
    const loop = makeLoop(citizen, {
      brain,
      generate: async () => {
        const wander = currentInput?.repertoire.affordances.find((option) => option.kind === 'wander');
        // Arrival menus never contain wander; -1 lets the loop's own fallback handle those ticks.
        return JSON.stringify({ choiceIndex: wander?.index ?? -1 });
      },
      onLog: (line) => { logs.push(line); },
    });
    try {
      for (let round = 1; round <= 360; round += 1) {
        nowMs += STEP_MS;
        await loop.tickOnce();
        const { vitals } = readSelf(citizen);
        expect(vitals.hunger, `A33 round ${round}: hunger`).toBeGreaterThan(0);
        expect(vitals.state, `A33 round ${round}: vital state`).not.toBe('downed');
      }
      const meals = logs.filter((line) => CONSUME_OK.test(line)).length;
      expect(meals, 'A33 should log at least three successful consume_item actions').toBeGreaterThanOrEqual(3);
      expect(logs.some((line) => line.includes('survival override')), 'A33 should log survival override').toBe(true);
    } finally {
      loop.stop();
      await citizen.stop();
    }
  }, 90_000);

  test('A34 full junk backpack: drops a junk slot and eats within 30 rounds', async () => {
    let nowMs = START;
    const junk = inventoryFromPackSlots(
      Array.from({ length: 8 }, (_, slotIndex) => ({ slotIndex, itemId: 'stone', qty: 2 })),
    );
    const citizen = await bootCitizen(() => nowMs, {
      vitals: { hp: 100, hunger: 30, state: 'healthy' },
      inventory: junk,
    });
    const logs: string[] = [];
    const loop = makeLoop(citizen, { generate: async () => '', onLog: (line) => { logs.push(line); } });
    try {
      let dropped = false;
      let ate = false;
      let previousHunger = readSelf(citizen).vitals.hunger;
      for (let round = 1; round <= 30; round += 1) {
        nowMs += STEP_MS;
        const logStart = logs.length;
        await loop.tickOnce();
        const { vitals } = readSelf(citizen);
        const roundLogs = logs.slice(logStart);
        if (roundLogs.some((line) => line.includes('drop_item ok'))) dropped = true;
        if (roundLogs.some((line) => CONSUME_OK.test(line)) || vitals.hunger > previousHunger + 0.5) ate = true;
        previousHunger = vitals.hunger;
      }
      expect(dropped, 'A34 should log a successful drop_item').toBe(true);
      expect(ate, 'A34 should eat (consume_item success or hunger rebound) within 30 rounds').toBe(true);
    } finally {
      loop.stop();
      await citizen.stop();
    }
  }, 60_000);

  test('A35 berries on cooldown: stove gets an ingredient and the daemon eats cooked food within 60 rounds', async () => {
    let nowMs = START;
    const citizen = await bootCitizen(() => nowMs, { vitals: { hp: 100, hunger: 35, state: 'healthy' } });
    const logs: string[] = [];
    const loop = makeLoop(citizen, { generate: async () => '', onLog: (line) => { logs.push(line); } });
    try {
      const berryNodes = resourceNodesForChunk('0_0').filter((node) => node.itemId === 'berry');
      expect(berryNodes.length, '0_0 should contain at least one berry node').toBeGreaterThan(0);
      for (const node of berryNodes) {
        expect((await citizen.callTool('move_to', { x: node.pos.x, z: node.pos.z })).ok).toBe(true);
        expect((await citizen.callTool('gather_resource', { nodeId: node.nodeId })).ok).toBe(true);
        const berrySlots = readInventory(citizen).slots
          .map((slot, slotIndex) => ({ slot, slotIndex }))
          .filter(({ slot }) => slot?.kind === 'item' && slot.itemId === 'berry')
          .map(({ slotIndex }) => slotIndex);
        expect(berrySlots.length, 'gathering a berry node should add a berry stack').toBeGreaterThan(0);
        for (const slotIndex of berrySlots) {
          expect((await citizen.callTool('drop_item', { slotIndex })).ok).toBe(true);
        }
      }
      expect(itemIds(readInventory(citizen)), 'setup should leave no berry in the backpack').not.toContain('berry');
      let previous = readSelf(citizen);
      let sawStoveInput = false;
      let sawCookedInPack = false;
      let ateCooked = false;
      for (let round = 1; round <= 60; round += 1) {
        nowMs += STEP_MS;
        const logStart = logs.length;
        await loop.tickOnce();
        const self = readSelf(citizen);
        const roundLogs = logs.slice(logStart);
        const stove = readArtifacts(citizen).find((artifact) => artifact.catalogId === 'cooking_stove');
        const inputId = stove?.station?.smelter?.input?.itemId;
        if (inputId === 'raw_meat' || inputId === 'egg' || inputId === 'wheat') sawStoveInput = true;
        const beforeCooked = cookedCount(previous.inventory);
        const afterCooked = cookedCount(self.inventory);
        if (afterCooked > 0) sawCookedInPack = true;
        if (roundLogs.some((line) => CONSUME_OK.test(line)) && (beforeCooked > 0 || afterCooked < beforeCooked)) {
          ateCooked = true;
        }
        previous = self;
      }
      expect(sawStoveInput, 'A35 stove smelter input should hold raw_meat/egg/wheat').toBe(true);
      expect(sawCookedInPack, 'A35 cooked food should appear in the backpack').toBe(true);
      expect(ateCooked, 'A35 should eat cooked food after it appears in the backpack').toBe(true);
    } finally {
      loop.stop();
      await citizen.stop();
    }
  }, 60_000);

  test('A36 hunger 80 + throwing LLM: tick error, no survival fallback', async () => {
    let nowMs = START;
    const citizen = await bootCitizen(() => nowMs, { vitals: { hp: 100, hunger: 80, state: 'healthy' } });
    const logs: string[] = [];
    const loop = makeLoop(citizen, {
      generate: async () => { throw new Error('llm_empty_response'); },
      onLog: (line) => { logs.push(line); },
    });
    try {
      nowMs += STEP_MS;
      const ok = await loop.tickOnce();
      expect(ok).toBe(false);
      expect(logs.some((line) => line.includes('tick error')), 'A36 should log tick error').toBe(true);
      expect(logs.some((line) => line.includes('llm_empty_response')), 'A36 should preserve the LLM error').toBe(true);
      expect(logs.some((line) => line.includes('survival fallback')), 'A36 must not use survival fallback').toBe(false);
      expect(logs.some((line) => line.includes('survival override')), 'A36 must not use survival override').toBe(false);
    } finally {
      loop.stop();
      await citizen.stop();
    }
  }, 30_000);

  test('A37 town://affordances beside the seed stove stays an arrival menu without survival options', async () => {
    let nowMs = START;
    const citizen = await bootCitizen(() => nowMs, { vitals: { hp: 100, hunger: 40, state: 'healthy' } });
    try {
      expect((await citizen.callTool('move_to', { x: STOVE_POS.x, z: STOVE_POS.z })).ok).toBe(true);
      const menu = citizen.readResource('town://affordances') as Array<{ kind?: string; survival?: unknown }>;
      expect(menu.length).toBeGreaterThan(0);
      expect(menu.length).toBeLessThanOrEqual(5);
      expect(menu.some((option) => option.kind === 'leave'), 'arrival menu should still include leave').toBe(true);
      expect(menu.every((option) => !('survival' in option)), 'arrival menu must not expose survival').toBe(true);
      expect(JSON.stringify(menu)).not.toContain('"survival"');
    } finally {
      await citizen.stop();
    }
  }, 30_000);

  test('daemon forageNodes keeps raw browser-parity distances, five-kind filtering, and (dist,nodeId) order', async () => {
    let nowMs = START;
    const citizen = await bootCitizen(() => nowMs);
    try {
      const ctx = citizen.readResource('town://spatial-context') as {
        forageNodes?: Array<{ nodeId: string; itemId: string; dist: number; pos: { x: number; y: number; z: number }; ready: boolean }>;
        nearbyResourceNodes: Array<{ dist: number }>;
      };
      const forageIds = new Set(['berry', 'egg', 'raw_meat', 'wheat', 'timber']);
      const expected = resourceNodesForChunk('0_0')
        .filter((node) => forageIds.has(node.itemId))
        .map((node) => ({
          nodeId: node.nodeId,
          itemId: node.itemId,
          dist: Math.hypot(node.pos.x, node.pos.z - 8),
          pos: node.pos,
          ready: true,
        }))
        .sort((left, right) =>
          left.dist - right.dist || (left.nodeId < right.nodeId ? -1 : left.nodeId > right.nodeId ? 1 : 0));

      expect(ctx.forageNodes).toEqual(expected);
      expect(ctx.forageNodes?.some((node) => !Number.isInteger(node.dist))).toBe(true);
      expect(ctx.nearbyResourceNodes.every((node) => node.dist <= 20)).toBe(true);
    } finally {
      await citizen.stop();
    }
  }, 30_000);

  test('low-hunger far rescue is exempt from the survival override', async () => {
    let nowMs = START;
    const citizen = await bootCitizen(() => nowMs, {
      vitals: { hp: 100, hunger: 10, state: 'healthy' },
      inventory: inventoryFromPackSlots([{ slotIndex: 0, itemId: 'cooked_meat', qty: 1 }]),
    });
    const logs: string[] = [];
    const errand = {
      tool: 'revive_actor',
      args: { targetActorId: 'downed_friend', itemId: 'cooked_meat' },
      affordanceKind: 'revive_actor',
      targetId: 'downed_friend',
      targetPos: { x: 6, z: 8 },
      reach: 2.2,
      startedAt: nowMs,
    };
    const brain: AgentBrain = {
      id: 'far-revive-choice',
      tick: async () => ({ action: { tool: 'move_to', args: { x: 6, z: 8 } }, errand }),
    };
    const loop = makeLoop(citizen, { brain, generate: async () => '', onLog: (line) => { logs.push(line); } });
    try {
      nowMs += STEP_MS;
      await loop.tickOnce();
      expect(logs.some((line) => line.includes('survival override')), 'far rescue must not be overridden').toBe(false);
      expect(logs.some((line) => line.includes('consume_item')), 'far rescue must not turn into eating').toBe(false);
      expect(logs.some((line) => line.includes('moved to (6.0, 8.0)')), `approach move must still run: ${logs.join(' | ')}`).toBe(true);
      expect(itemIds(readInventory(citizen)), 'emergency meal stays in the pack').toContain('cooked_meat');
    } finally {
      loop.stop();
      await citizen.stop();
    }
  }, 30_000);
});
