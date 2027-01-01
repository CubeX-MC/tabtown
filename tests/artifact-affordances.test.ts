import { describe, expect, test, vi } from 'vitest';
import {
  applyArtifactAction,
  artifactCapabilityTags,
  artifactProductionView,
  buildCoreAffordances,
  countItemInInventory,
  createArrivalTracker,
  createOpenAiChatClient,
  createSigner,
  createStandardBrain,
  gateArtifactInteraction,
  generateSecretKeyHex,
  generateSeedSmallvilleArtifacts,
  inventoryFromPackSlots,
  mapAffordanceToTapTool,
  resolveArtifactTraits,
  resolveInteractionRadius,
  resourceNodesForChunk,
  recoverTrailingActionFromThought,
  seedSmallvilleArtifactId,
  type AffordanceArtifact,
  type AffordancePerception,
  type BrainTickInput,
  type SemanticArtifact,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { createAutonomousAgentLoop } from '../packages/daemon/src/fleet/agentLoop';
import { createConcurrencyQueue } from '../packages/daemon/src/fleet/llmQueue';
import { createYjsWorld } from '../src/state/yjsWorld';
import { newSigner } from './helpers';

const NOW = 1_000_000;
const stoveSeed = generateSeedSmallvilleArtifacts('0_0').find((a) => a.catalogId === 'cooking_stove')!;
const stovePos = stoveSeed.pos!;
const nearPos = { x: stovePos.x, y: 0, z: stovePos.z + 2.2 };
const farPos = { x: stovePos.x, y: 0, z: stovePos.z + 12 };

const stoveView = (artifact: SemanticArtifact, pos = nearPos): AffordanceArtifact => {
  const traits = resolveArtifactTraits(artifact);
  const view = artifactProductionView(artifact, NOW);
  const production = {
    ...(artifact.production ?? {}),
    ...(view.output ? { output: view.output } : {}),
    ...(view.fuel ? { fuel: view.fuel } : {}),
    ...(view.contents.length ? { contents: view.contents } : {}),
    ...(view.message !== undefined ? { message: view.message } : {}),
  };
  return {
    artifactId: artifact.artifactId,
    name: artifact.name,
    ...(artifact.catalogId ? { catalogId: artifact.catalogId } : {}),
    ...(artifact.propKind ? { propKind: artifact.propKind } : {}),
    ...(artifact.buildingKind ? { buildingKind: artifact.buildingKind } : {}),
    accessRule: artifact.accessRule,
    stateText: artifact.stateText,
    lastMutatedAt: artifact.lastMutatedAt,
    x: artifact.pos!.x,
    z: artifact.pos!.z,
    dist: Math.hypot(pos.x - artifact.pos!.x, pos.z - artifact.pos!.z),
    traits,
    tags: artifactCapabilityTags({ ...artifact, traits }),
    interactionRadius: resolveInteractionRadius(artifact),
    ...(Object.keys(production).length ? { production } : {}),
    ...(artifact.activityKind ? { activityKind: artifact.activityKind } : {}),
    ...(artifact.station ? { station: artifact.station } : {}),
  };
};

const makeMe = (
  pos: { x: number; y: number; z: number },
  artifact: AffordanceArtifact,
  packSlots: AffordancePerception['packSlots'] = [],
): AffordancePerception => ({
  name: '小烤',
  persona: '面包师',
  chunk: '0_0',
  pos,
  home: { x: pos.x, z: pos.z },
  timeLabel: '10:00',
  isTownSquare: true,
  nearby: [],
  heard: [],
  artifacts: [artifact],
  ruins: [],
  notes: [],
  questions: [],
  furniture: [],
  packSlots,
});

describe('two-stage SemanticArtifact affordances and deterministic baking', () => {
  test.each([false, true])('planning keeps urgent work and reachable props (headless=%s)', (headless) => {
    const stove = stoveView(stoveSeed, farPos);
    const me = makeMe(farPos, stove, [
      { slotIndex: 0, itemId: 'wheat', qty: 2 }, { slotIndex: 1, itemId: 'bread', qty: 1 },
    ]);
    const lamp: AffordanceArtifact = {
      artifactId: 'lamp', propKind: 'lamp', name: 'Lamp', stateText: 'lit', accessRule: 'public',
      x: farPos.x + 1, z: farPos.z, dist: 1,
    };
    const mind = { greeted: {}, readIds: [], answeredIds: [] };
    const opts = { now: NOW, planning: true, headless };
    const options = buildCoreAffordances({
      ...me, hunger: 20, artifacts: [
        { ...lamp, artifactId: 'far-lamp', x: farPos.x + 10, dist: 10 },
        { ...lamp, artifactId: 'broken-lamp', dismantled: true },
        lamp, stove,
        { ...stove, artifactId: 'bench', catalogId: 'craft_workbench', x: farPos.x, z: farPos.z, dist: 0 },
      ],
    }, mind, opts);
    expect(options[0]?.kind).toBe('consume_item');
    expect(options[1]?.kind).toBe('start_haul');
    expect(options[2]?.kind).toBe('approach_artifact');
    expect(options.find(o => o.kind === 'craft_recipe')?.recipeId).toBe('flour');
    const toggle = options.find(o => o.kind === 'toggle_lamp')!;
    expect(mapAffordanceToTapTool(toggle, '', farPos)).toEqual({
      tool: 'artifact_action', args: { artifactId: 'lamp', action: 'toggle_lamp' },
    });
    expect(options.map(o => o.index)).toEqual(options.map((_, i) => i));
    const crowded = buildCoreAffordances({
      ...me, hp: 20, artifacts: Array.from({ length: 10 }, (_, i) => ({ ...stove, artifactId: 'stove-' + i })),
    }, mind, opts);
    expect(crowded[0]?.kind).toBe('consume_item');
    expect(crowded.filter(o => o.kind === 'approach_artifact')).toHaveLength(5);
    expect(crowded.length).toBeLessThanOrEqual(8);
  });

  test('far planning advertises tags + goto, arrival menu keeps bake_bread locked with exact missing flour reason, and edge triggering does not repeat', () => {
    const view = stoveView(stoveSeed);
    const farView = stoveView(stoveSeed, farPos);
    const mind = { greeted: {}, readIds: [], answeredIds: [] };
    const farMe = makeMe(farPos, farView);
    const planning = buildCoreAffordances(farMe, mind, { now: NOW, headless: true, planning: true });

    expect(planning.some((o) => o.kind === 'bake_bread' || o.kind === 'station_insert' || o.kind === 'take_output')).toBe(false);
    const approach = planning.find((o) => o.kind === 'approach_artifact')!;
    expect(approach.tags).toEqual(expect.arrayContaining(['bake_bread', 'warm_up']));
    expect(approach.targetId).toBe(stoveSeed.artifactId);
    expect(mapAffordanceToTapTool(approach, '', farPos)).toEqual({
      tool: 'goto',
      args: { target: stoveSeed.artifactId, x: stovePos.x, z: stovePos.z },
    });

    const tracker = createArrivalTracker();
    expect(tracker.observe([farView], farPos, NOW)).toBeNull();
    const entered = tracker.observe([view], nearPos, NOW);
    expect(entered?.reason).toBe('entered');
    expect(tracker.observe([view], nearPos, NOW + 1_000)).toBeNull();

    const menu = buildCoreAffordances(makeMe(nearPos, view), mind, {
      now: NOW,
      headless: true,
      arrivedArtifact: view,
      arrivalReason: 'entered',
    });
    expect(menu.length).toBeGreaterThanOrEqual(2);
    expect(menu.length).toBeLessThanOrEqual(5);
    const lockedBake = menu.find((o) => o.kind === 'bake_bread')!;
    expect(lockedBake.available).toBe(false);
    expect(lockedBake.reason).toContain('Requires Flour x1');
    expect(lockedBake.reason).toContain('backpack: 0');
    expect(lockedBake.reason).not.toMatch(/[\u4e00-\u9fff]/);
    expect(menu.find((o) => o.kind === 'warm_up')?.available).toBe(true);
    expect(menu.find((o) => o.kind === 'leave')?.available).toBe(true);

    // Out-of-range object-specific calls are intercepted into goto(artifact_id).
    const gated = gateArtifactInteraction({ tool: 'bake_bread', args: { artifactId: stoveSeed.artifactId } }, [view], farPos);
    expect(gated.intercepted).toBe(true);
    expect(gated.action).toEqual({
      tool: 'goto',
      args: { target: stoveSeed.artifactId, x: stovePos.x, z: stovePos.z },
    });

    // Acquiring flour re-arms arrival after leaving, and bake_bread becomes available.
    const flourSlots = [{ slotIndex: 0, itemId: 'flour', qty: 1 }];
    tracker.observe([farView], farPos, NOW + 2_000);
    const reentered = tracker.observe([view], nearPos, NOW + 3_000);
    expect(reentered?.reason).toBe('entered');
    const flourMenu = buildCoreAffordances(makeMe(nearPos, view, flourSlots), mind, {
      now: NOW,
      headless: true,
      arrivedArtifact: view,
      arrivalReason: 'entered',
    });
    const bake = flourMenu.find((o) => o.kind === 'bake_bread')!;
    expect(bake.available).toBe(true);
    expect(bake.cost).toContain('Flour x1');
    expect(bake.yield).toContain('Bread x1');
    expect(mapAffordanceToTapTool(bake, '', nearPos)).toEqual({
      tool: 'artifact_action',
      args: { artifactId: stoveSeed.artifactId, action: 'bake_bread' },
    });
  });

  test('deterministic kernel consumes flour, writes stove/bread state atomically, and state-change triggers exactly once', async () => {
    const before = stoveView(stoveSeed);
    const tracker = createArrivalTracker();
    expect(tracker.observe([before], nearPos, NOW)?.reason).toBe('entered');
    expect(tracker.observe([before], nearPos, NOW + 100)).toBeNull();

    const inventory = inventoryFromPackSlots([{ slotIndex: 0, itemId: 'flour', qty: 1 }]);
    const baked = applyArtifactAction(stoveSeed, inventory, 'bake_bread', NOW, {
      actorPeerId: createSigner(generateSecretKeyHex()).peerId,
      actorName: '小烤',
    });
    expect(baked.ok).toBe(true);
    expect(baked.receipt).toBe('Baked Bread x1 and placed it on the surface');
    expect(baked.artifact.stateText).toBe('Fresh Bread x1 (surface)');
    expect(countItemInInventory(baked.inventory, 'flour')).toBe(0);
    expect(baked.artifact.production?.output).toEqual({ itemId: 'bread', qty: 1 });
    expect(baked.artifact.station?.kind).toBe('smelter');
    if (baked.artifact.station?.kind === 'smelter') {
      expect(baked.artifact.station.smelter.output).toEqual({ itemId: 'bread', qty: 1 });
    }
    expect(baked.artifact.activityKind).toBe('cook');

    const after = stoveView(baked.artifact);
    expect(tracker.observe([after], nearPos, NOW + 2_000)?.reason).toBe('state_changed');
    expect(tracker.observe([after], nearPos, NOW + 4_000)).toBeNull();

    const bakeAgain = buildCoreAffordances(makeMe(nearPos, after, [{ slotIndex: 0, itemId: 'flour', qty: 1 }]), {
      greeted: {}, readIds: [], answeredIds: [],
    }, { now: NOW + 2_000, headless: true, arrivedArtifact: after, arrivalReason: 'state_changed' });
    expect(bakeAgain.find((o) => o.kind === 'bake_bread')?.available).toBe(false);
    expect(bakeAgain.find((o) => o.kind === 'take_output')?.available).toBe(true);

    const taken = applyArtifactAction(baked.artifact, baked.inventory, 'take_output', NOW + 2_000, {
      actorPeerId: createSigner(generateSecretKeyHex()).peerId,
      actorName: '小烤',
    });
    expect(taken.ok).toBe(true);
    expect(taken.receipt).toBe('Took Bread x1 into the backpack');
    expect(countItemInInventory(taken.inventory, 'bread')).toBe(1);
    expect(taken.artifact.production?.output).toBeNull();

    // Browser/daemon shared Yjs codec persisted the exact baked production state.
    const signer = newSigner();
    const world = createYjsWorld({ signer, links: () => [], send: () => {}, onChange: () => {} });
    world.setWindow(['0_0']);
    expect(world.putArtifact('0_0', baked.artifact, signer)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 90));
    const persisted = world.view('0_0').artifacts.find((a) => a.artifactId === stoveSeed.artifactId);
    expect(persisted?.production?.output).toEqual({ itemId: 'bread', qty: 1 });
    expect(persisted?.stateText).toContain('Bread');
    expect(persisted?.traits).toEqual(expect.arrayContaining(['cooking_surface', 'heat_source']));
    world.close();
  });

  test('daemon mock-LLM loop goes from no flour → goto stove → locked menu → acquire flour → bake → Yjs state + no repeated popup', async () => {
    const secretKeyHex = generateSecretKeyHex();
    const signer = createSigner(secretKeyHex);
    const loopback = createLoopbackBus().connect(signer.peerId);
    // The loopback adapter is wrapped with the WebRTC kind so the real daemon path writes Yjs chunk docs.
    const transport = { ...loopback, kind: 'node-datachannel' } as unknown as typeof loopback;
    const citizen = await createDaemonCitizen({
      secretKeyHex,
      displayName: '小烤',
      chunks: ['0_0'],
      storage: createMemoryStorage(),
      transport,
      nativeStepMs: 0,
      antiEntropyMs: 0,
    });
    await citizen.start();

    const stoveId = seedSmallvilleArtifactId('0_0', 'cooking_stove');
    const workbenchId = seedSmallvilleArtifactId('0_0', 'craft_workbench');
    const inputs: BrainTickInput[] = [];
    const standard = createStandardBrain();
    let stage = 0;
    const generate = vi.fn(async () => {
      const input = inputs.at(-1)!;
      const options = input.repertoire.affordances;
      const currentStage = stage++;
      if (currentStage === 0 || currentStage === 2) {
        const approach = options.find((o) => o.kind === 'approach_artifact' && o.targetId === stoveId);
        return JSON.stringify({ choiceIndex: approach?.index ?? -1 });
      }
      if (currentStage === 1) {
        // Deliberately select the locked action: the kernel must not mutate state, and the brain must fall back to available work/leave.
        const locked = options.find((o) => o.kind === 'bake_bread')!;
        return JSON.stringify({ choiceIndex: locked.index });
      }
      if (currentStage === 3) {
        const bake = options.find((o) => o.kind === 'bake_bread')!;
        return JSON.stringify({ choiceIndex: bake.index });
      }
      if (currentStage === 4) {
        const warm = options.find((o) => o.kind === 'warm_up')!;
        return JSON.stringify({ choiceIndex: warm.index });
      }
      return JSON.stringify({ thought: 'watch', episode: '在炉边安静观察', importance: 3 });
    });
    const loop = createAutonomousAgentLoop({
      citizen,
      persona: '面包师',
      intervalSec: 3600,
      llmQueue: createConcurrencyQueue(1),
      generate,
      enableConsolidation: false,
      brain: {
        id: 'observe',
        tick: (input, ctx) => {
          inputs.push(input);
          return standard.tick(input, ctx);
        },
      },
    });
    try {
      // Tick 1: far planning sees capability tags and chooses goto(stove).
      expect(await loop.tickOnce()).toBe(true);
      expect(inputs).toHaveLength(1);
      expect(inputs[0]!.repertoire.affordances.some((o) => o.kind === 'approach_artifact' && o.targetId === stoveId)).toBe(true);
      // Daemon goto now walks waypoints incrementally; let the first approach finish before observing arrival.
      const settleNavigation = () => {
        const baseAt = Date.now();
        for (let i = 1; i <= 400; i += 1) {
          citizen.stepNavigation(baseAt + i * 250);
          if (!(citizen.readResource('town://self') as { navigation?: unknown }).navigation) break;
        }
      };
      settleNavigation();

      // Tick 2: arrival menu is pushed once; bake_bread is visible but locked with the flour reason.
      expect(await loop.tickOnce()).toBe(true);
      const lockedInput = inputs.at(-1)!;
      expect(lockedInput.repertoire.arrival?.artifactId).toBe(stoveId);
      expect(lockedInput.repertoire.arrival?.reason).toBe('entered');
      const lockedMenu = lockedInput.repertoire.affordances;
      expect(lockedMenu.length).toBeGreaterThanOrEqual(2);
      expect(lockedMenu.length).toBeLessThanOrEqual(5);
      const lockedBake = lockedMenu.find((o) => o.kind === 'bake_bread')!;
      expect(lockedBake.available).toBe(false);
      expect(lockedBake.reason).toContain('Flour');
      expect(lockedInput.repertoire.affordances.some((o) => o.kind === 'leave')).toBe(true);
      const noBreadYet = (citizen.readResource('town://artifacts') as Array<{ artifactId: string; production?: { output?: { itemId: string } } }>)
        .find((a) => a.artifactId === stoveId);
      expect(noBreadYet?.production?.output).toBeUndefined();
      // Selecting the locked action still records the causal missing-prerequisite memory,
      // even though the brain also emits a fallback physical action in the same tick.
      const memories = citizen.readResource('town://memory') as { entries: Array<{ summary: string }> };
      expect(memories.entries.some((m) => m.summary.includes('Cannot bake_bread') && m.summary.includes('Flour'))).toBe(true);

      // Acquire flour: gather 2 wheat at the deterministic forage node, then mill flour at the seeded workbench.
      const wheatNode = resourceNodesForChunk('0_0').find((n) => n.itemId === 'wheat')!;
      expect((await citizen.callTool('move_to', { x: wheatNode.pos.x, z: wheatNode.pos.z })).ok).toBe(true);
      expect((await citizen.callTool('gather_resource', { nodeId: wheatNode.nodeId })).ok).toBe(true);
      await citizen.callTool('move_to', { x: -10.2, z: 12.6 });
      const crafted = await citizen.callTool('artifact_action', { artifactId: workbenchId, action: 'craft_recipe', recipeId: 'flour', count: 1 });
      expect(crafted.ok).toBe(true);
      const invAfterFlour = citizen.readResource('town://inventory') as { slots: Array<{ kind?: string; itemId?: string; qty?: number } | null> };
      expect(invAfterFlour.slots.some((s) => s?.kind === 'item' && s.itemId === 'flour' && (s.qty ?? 0) >= 1)).toBe(true);
      await citizen.callTool('move_to', { x: 0, z: 10 });

      // Tick 3: leave → planning sees the stove tags again and goes to the stove.
      expect(await loop.tickOnce()).toBe(true);
      settleNavigation();
      // Tick 4: re-arrival pushes a fresh menu; bake_bread is now available and executes atomically.
      expect(await loop.tickOnce()).toBe(true);
      const bakeInput = inputs.at(-1)!;
      expect(bakeInput.repertoire.arrival?.reason).toBe('entered');
      const bakeOption = bakeInput.repertoire.affordances.find((o) => o.kind === 'bake_bread')!;
      expect(bakeOption.available).toBe(true);

      const afterBake = (citizen.readResource('town://artifacts') as Array<{
        artifactId: string; stateText: string; activityKind?: string;
        production?: { output?: { itemId: string; qty: number } };
        station?: { kind: string; smelter?: { output?: { itemId: string; qty: number } } };
      }>).find((a) => a.artifactId === stoveId)!;
      expect(afterBake.production?.output).toEqual({ itemId: 'bread', qty: 1 });
      expect(afterBake.station?.smelter?.output).toEqual({ itemId: 'bread', qty: 1 });
      expect(afterBake.stateText).toContain('Bread');
      expect(afterBake.activityKind).toBe('cook');
      const invAfterBake = citizen.readResource('town://inventory') as { slots: Array<{ kind?: string; itemId?: string; qty?: number } | null> };
      expect(invAfterBake.slots.some((s) => s?.kind === 'item' && s.itemId === 'flour' && (s.qty ?? 0) > 0)).toBe(false);
      expect((citizen.readResource('town://perception') as { lastActionResult?: string }).lastActionResult).toContain('Baked Bread x1');

      // Tick 5: the significant state change triggers exactly one state_changed menu; choose warm_up (no state mutation).
      expect(await loop.tickOnce()).toBe(true);
      const changedInput = inputs.at(-1)!;
      expect(changedInput.repertoire.arrival?.reason).toBe('state_changed');
      expect(changedInput.repertoire.affordances.find((o) => o.kind === 'take_output')?.available).toBe(true);

      // Tick 6: standing beside the same stable stove does NOT push the menu again.
      expect(await loop.tickOnce()).toBe(true);
      const steadyInput = inputs.at(-1)!;
      expect(steadyInput.repertoire.arrival).toBeUndefined();
      expect(steadyInput.repertoire.affordances.some((o) => o.kind === 'bake_bread')).toBe(false);
    } finally {
      loop.stop();
      await citizen.stop();
    }
  }, 30_000);

  test('CoT thinking models recover a trailing structured action when content is empty', async () => {
    expect(recoverTrailingActionFromThought('思考中…\n{"choiceIndex":3,"speech":"开始烘焙"}'))
      .toBe('{"choiceIndex":3,"speech":"开始烘焙"}');
    expect(recoverTrailingActionFromThought('{"tool":"bake_bread","args":{"artifactId":"oven"}}'))
      .toBe('{"tool":"bake_bread","args":{"artifactId":"oven"}}');
    expect(recoverTrailingActionFromThought('{"choiceIndex":1} then explain')).toBe('');
    expect(recoverTrailingActionFromThought('only thinking text')).toBe('');

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      choices: [{
        message: {
          reasoning_content: 'compare options, then decide {"choiceIndex":1,"speech":"执行"}',
          content: '',
        },
      }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    try {
      const client = createOpenAiChatClient({
        baseUrl: 'http://localhost:1/v1',
        model: 'qwen3.5:4b',
        defaultDisableThinking: true,
      });
      const result = await client.request([{ role: 'user', content: 'choose' }], 1024);
      expect(result).toEqual({
        thought: 'compare options, then decide {"choiceIndex":1,"speech":"执行"}',
        answer: '{"choiceIndex":1,"speech":"执行"}',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('#49 recoverTrailingActionFromThought only accepts complete top-level trailing objects', () => {
  test('rejects inner examples of truncated outer objects and arrays', () => {
    expect(recoverTrailingActionFromThought('{"example":{"choiceIndex":2}')).toBe('');
    expect(recoverTrailingActionFromThought('[{"tool":"bake_bread","args":{"artifactId":"a"}}')).toBe('');
    expect(recoverTrailingActionFromThought('{"plan":[{"choiceIndex":1}')).toBe('');
  });

  test('keeps valid nested args, fences, braces inside strings and the final explicit choice', () => {
    expect(recoverTrailingActionFromThought('{"tool":"say","args":{"text":"hi } {"}}')).toBe('{"tool":"say","args":{"text":"hi } {"}}');
    expect(recoverTrailingActionFromThought('```json\n{"choiceIndex":4}\n```')).toBe('{"choiceIndex":4}');
    expect(recoverTrailingActionFromThought('maybe {"choiceIndex":1} or better\n{"choiceIndex":2}')).toBe('{"choiceIndex":2}');
    expect(recoverTrailingActionFromThought('{"tool":"goto","args":{"x":1}}')).toBe('{"tool":"goto","args":{"x":1}}');
  });

  test('rejects tool calls with non-object args', () => {
    expect(recoverTrailingActionFromThought('{"tool":"goto","args":"x=1"}')).toBe('');
    expect(recoverTrailingActionFromThought('{"tool":"goto","args":[1,2]}')).toBe('');
  });
});
