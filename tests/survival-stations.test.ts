import { describe, expect, test } from 'vitest';
import {
  addSlotToInventory,
  applyConsume,
  computeDecayedVitals,
  computeMovementModifiers,
  craftWorkbenchRecipe,
  defaultVitals,
  emptyInventory,
  emptySmelter,
  evaluateSmelterState,
  insertSmelterSlot,
  matchWorkbenchRecipe,
  summarizeStationForAgents,
  takeSmelterSlot,
  validateRevive,
} from '../packages/core/src/index';
import { createMind, decide } from '../src/agent/engines/fsmEngine';
import { createMovementValidator, isLinkPayload, parseTransform } from '../src/net/validator';
import { perception } from './helpers';
import type { SemanticArtifact } from '../src/types/protocol';

const ME = 'a'.repeat(64);
const actor = `${ME.slice(0, 24)}:self`;

describe('survival vitals and stations', () => {
  test('hunger decays online, freezes offline, sprint drains faster, starvation downs, campfire regen', () => {
    const start = defaultVitals(0);
    const idle = computeDecayedVitals(start, 60_000, { isMoving: false, isSprinting: false, isCrouching: false, isOnline: true });
    expect(idle.hunger).toBeCloseTo(100 - 1.8, 5);
    const frozen = computeDecayedVitals(start, 10 * 60_000, { isMoving: true, isSprinting: true, isCrouching: false, isOnline: false });
    expect(frozen).toEqual(start);
    const sprint = computeDecayedVitals(start, 60_000, { isMoving: true, isSprinting: true, isCrouching: false, isOnline: true });
    expect(sprint.hunger).toBeCloseTo(100 - 5.5, 5);
    const starved = computeDecayedVitals({ ...start, hunger: 0.1, hp: 4 }, 120_000, { isMoving: false, isSprinting: false, isCrouching: false, isOnline: true });
    expect(starved.hp).toBe(0);
    expect(starved.state).toBe('downed');
    expect(starved.downedReason).toBe('starvation');
    const stillDown = computeDecayedVitals(starved, starved.lastVitalSyncAt + 600_000, { isMoving: false, isSprinting: false, isCrouching: false, isOnline: true });
    expect(stillDown.hp).toBe(0);
    expect(stillDown.state).toBe('downed');
    const hurt = { ...start, hp: 50, hunger: 90 };
    const regen = computeDecayedVitals(hurt, 60_000, { isMoving: false, isSprinting: false, isCrouching: false, isOnline: true });
    expect(regen.hp).toBeGreaterThan(50);
    const fire = computeDecayedVitals(hurt, 60_000, { isMoving: false, isSprinting: false, isCrouching: false, isOnline: true, nearCampfire: true });
    expect(fire.hp).toBeGreaterThan(regen.hp);
  });

  test('movement modifiers lock sprint, weaken, crouch, and downed', () => {
    const full = defaultVitals(0);
    expect(computeMovementModifiers(full, { sprint: true, crouch: false })).toMatchObject({ speedMultiplier: 1.45, canSprint: true, noiseRadius: 14 });
    const low = { ...full, hp: 20, hunger: 20 };
    expect(computeMovementModifiers(low, { sprint: true, crouch: false }).canSprint).toBe(false);
    expect(computeMovementModifiers({ ...full, hp: 10 }, { sprint: false, crouch: false })).toMatchObject({ speedMultiplier: 0.65, posture: 'weakened' });
    expect(computeMovementModifiers(full, { sprint: false, crouch: true })).toMatchObject({ speedMultiplier: 0.45, noiseRadius: 3.5, posture: 'crouch' });
    expect(computeMovementModifiers({ ...full, hp: 0, state: 'downed' }, { sprint: true, crouch: false })).toMatchObject({ speedMultiplier: 0, canMove: false, posture: 'downed' });
  });

  test('smelter fast-forwards fuel, multi cooks, and output cap without ticks', () => {
    let state = emptySmelter(0);
    state = insertSmelterSlot(state, 'input', 'raw_meat', 3, 0).ok ? (insertSmelterSlot(state, 'input', 'raw_meat', 3, 0) as { state: typeof state }).state : state;
    const fueled = insertSmelterSlot(state, 'fuel', 'timber', 1, 0);
    expect(fueled.ok).toBe(true);
    if (!fueled.ok) return;
    const mid = evaluateSmelterState(fueled.state, 5_000);
    expect(mid.isBurning).toBe(true);
    expect(mid.cookProgress01).toBeGreaterThan(0.4);
    const done = evaluateSmelterState(fueled.state, 30_000);
    expect(done.nextState.output?.itemId).toBe('cooked_meat');
    expect(done.nextState.output?.qty).toBe(3);
    expect(done.nextState.input).toBeNull();
    const partial = insertSmelterSlot(emptySmelter(0), 'input', 'raw_meat', 2, 0);
    expect(partial.ok).toBe(true);
    if (!partial.ok) return;
    const stick = insertSmelterSlot(partial.state, 'fuel', 'stick', 1, 0);
    expect(stick.ok).toBe(true);
    if (!stick.ok) return;
    const exhausted = evaluateSmelterState(stick.state, 20_000);
    expect(exhausted.nextState.output?.qty).toBe(1);
    expect(exhausted.isBurning).toBe(false);
    const capped = evaluateSmelterState({
      ...emptySmelter(0),
      input: { itemId: 'wheat', qty: 2 },
      fuel: { itemId: 'charcoal', qty: 1 },
      output: { itemId: 'bread', qty: 16 },
    }, 60_000);
    expect(capped.nextState.output?.qty).toBe(16);
    expect(capped.nextState.input?.qty).toBe(2);
  });

  test('workbench recipes, consume, revive, and no self-revive or auto-respawn', () => {
    expect(matchWorkbenchRecipe(['wheat', 'wheat', 'wheat', null, null, null, null, null, null])?.id).toBe('bread');
    expect(matchWorkbenchRecipe(['timber', null, 'timber', null, null, null, null, null, null])?.id).toBe('sticks');
    let inv = emptyInventory();
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'timber', qty: 2 }).inventory;
    const sticks = craftWorkbenchRecipe(inv, 'sticks', 1);
    expect(sticks.ok).toBe(true);
    if (sticks.ok) expect(sticks.inventory.slots.some((s) => s?.kind === 'item' && s.itemId === 'stick' && s.qty === 4)).toBe(true);
    const ate = applyConsume(defaultVitals(0), 'berry', 1);
    expect(ate.ok).toBe(true);
    if (ate.ok) expect(ate.vitals.hunger).toBe(100);
    const downed = { ...defaultVitals(0), hp: 0, state: 'downed' as const, downedReason: 'combat' as const };
    const self = validateRevive(
      { id: 'a', vitals: defaultVitals(0), pos: { x: 0, z: 0 } },
      { id: 'a', vitals: downed, pos: { x: 0, z: 0 } },
      'bandage',
    );
    expect(self.ok).toBe(false);
    const saved = validateRevive(
      { id: 'rescuer', vitals: defaultVitals(0), pos: { x: 0, z: 0 } },
      { id: 'fallen', vitals: downed, pos: { x: 1, z: 0 } },
      'cooked_meat',
    );
    expect(saved.ok).toBe(true);
    if (saved.ok) expect(saved.next.hp).toBe(25);
    const later = computeDecayedVitals(downed, 3_600_000, { isMoving: false, isSprinting: false, isCrouching: false, isOnline: true });
    expect(later.state).toBe('downed');
  });

  test('validator rejects downed motion, illegal sprint, and malformed survival payloads', () => {
    let t = 0;
    const move = createMovementValidator(() => t);
    expect(move.accept('p', { x: 0, y: 0, z: 0 }, { downed: true })).toBe(true);
    t = 200;
    expect(move.accept('p', { x: 2, y: 0, z: 0 }, { downed: true })).toBe(false);
    const sprint = createMovementValidator(() => t);
    sprint.accept('q', { x: 0, y: 0, z: 0 });
    t = 1000;
    expect(sprint.accept('q', { x: 12, y: 0, z: 0 }, { sprinting: true, canSprint: false })).toBe(false);
    expect(parseTransform({
      type: 'transform', actorId: actor, ownerPeerId: ME, kind: 'human', displayName: 'A', avatarSeed: 1,
      pos: { x: 0, y: 0, z: 0 }, rotY: 0, anim: 'idle', ts: 1, hp: 0, hunger: 10, vitalState: 'downed',
    }, ME)?.vitalState).toBe('downed');
    expect(isLinkPayload({ type: 'consume_item', actorId: actor, itemId: 'berry' }, ME)).toBe(true);
    expect(isLinkPayload({ type: 'revive_actor', actorId: actor, targetActorId: actor, itemId: 'bandage', pos: { x: 0, y: 0, z: 0 }, chunk: '0_0' }, ME)).toBe(false);
    expect(isLinkPayload({ type: 'revive_actor', actorId: actor, targetActorId: 'other:actor', itemId: 'stone', pos: { x: 0, y: 0, z: 0 }, chunk: '0_0' }, ME)).toBe(false);
    expect(isLinkPayload({ type: 'revive_actor', actorId: actor, targetActorId: 'other:actor', itemId: 'bandage', pos: { x: 0, y: 0, z: 0 }, chunk: '0_0' }, ME)).toBe(true);
    expect(validateRevive(
      { id: 'rescuer', vitals: defaultVitals(0), pos: { x: 0, z: 0 } },
      { id: 'fallen', vitals: { ...defaultVitals(0), hp: 0, state: 'downed', downedReason: 'combat' }, pos: { x: 10, z: 0 } },
      'bandage',
    )).toEqual({ ok: false, error: 'too_far' });
    expect(isLinkPayload({ type: 'distress_call', actorId: actor, pos: { x: 0, y: 0, z: 0 }, chunk: '0_0' }, ME)).toBe(true);
    expect(isLinkPayload({ type: 'station_insert', actorId: actor, artifactId: 'stove', slot: 'input', itemId: 'raw_meat', qty: 1, chunk: '0_0' }, ME)).toBe(true);
    expect(isLinkPayload({ type: 'craft_recipe', actorId: actor, artifactId: 'bench', recipeId: 'sticks', count: 1, chunk: '0_0' }, ME)).toBe(true);
    expect(isLinkPayload({ type: 'craft_recipe', actorId: actor, artifactId: 'bench', recipeId: 'nope', count: 1, chunk: '0_0' }, ME)).toBe(false);
    const art = {
      artifactId: 'stove', name: 'Stove', catalogId: 'cooking_stove', parentKind: 'chunk_ground', parentId: '0_0',
      creatorPeerId: ME, holderPeerId: ME, stateText: 'hearth', accessRule: 'public', portable: false,
      createdAt: 0, lastMutatedAt: 0, lastWitnessedAt: 0, recentWitnesses: [], historyTail: [],
      station: { kind: 'smelter', smelter: { ...emptySmelter(0), input: { itemId: 'raw_meat', qty: 3 }, fuel: { itemId: 'timber', qty: 2 } } },
    } as SemanticArtifact;
    expect(summarizeStationForAgents(art, 0)).toContain('raw_meat');
    const taken = takeSmelterSlot(emptySmelter(0), 'output', 0);
    expect(taken.ok).toBe(false);
  });

  test('agents eat, rescue, and stay down until revived', () => {
    const mind = createMind(0);
    const hungry = decide(perception({ hunger: 20, pack: ['bread'] }), mind, 10_000, () => 0);
    expect(hungry.actions[0]).toMatchObject({ type: 'consume_item', itemId: 'bread' });
    const rescue = decide(perception({
      pack: ['bandage'],
      nearby: [{ id: 'a', peerId: 'b', name: 'Alice', kind: 'human', pos: { x: 1, y: 0, z: 0 }, anim: 'idle', dist: 1.2, vitalState: 'downed' }],
    }), mind, 10_000, () => 0);
    expect(rescue.actions[0]).toMatchObject({ type: 'revive_actor', itemId: 'bandage' });
    const down = decide(perception({ hp: 0, vitalState: 'downed' }), mind, 10_000, () => 0);
    expect(down.actions[0]).toMatchObject({ type: 'distress_call' });
  });
});
