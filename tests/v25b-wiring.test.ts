import { afterEach, describe, expect, test } from 'vitest';
import {
  chunkLocalVoxelToWorld,
  generateSeedVoxels,
  voxelIndexKey,
  type VoxelMatId,
} from '../packages/core/src/protocol/voxels';
import { addSlotToInventory, BACKPACK_SLOTS, emptyInventory } from '../packages/core/src/protocol/items';
import { detectVoxelClusters } from '../packages/core/src/world/clusters';
import { createBody } from '../src/app/body';
import { createActor } from '../src/state/actors';
import { useTownStore } from '../src/state/useTownStore';
import { setChunkClusters, setChunkVoxelOverrides, mergedVoxelGridOf } from '../src/state/voxelWorld';
import { floorAt, isHeadBlocked, isOnLadder, wallsNear } from '../src/world/blockWalls';
import { layoutOf, resolveCollisions } from '../src/world/layout';
import { applyAffordance, buildAffordances, createMind, formatOptionForTrace } from '../src/agent/engines/fsmEngine';
import { createSenses } from '../src/agent/senses';
import { createZone } from '../src/app/zone';
import type { Perception } from '../src/agent/types';

const makeSelf = (x: number, y: number, z: number) =>
  createActor({ id: 'me', ownerPeerId: 'a'.repeat(64), kind: 'human', name: 'Tester', avatarSeed: 1, pos: { x, y, z } }, true);

afterEach(() => {
  setChunkVoxelOverrides('0_0', new Map());
  setChunkClusters('0_0', []);
  useTownStore.setState({ inventory: emptyInventory(BACKPACK_SLOTS), groundItems: [], containers: [] });
});

describe('v2.5b: Unified Destructible Seed Voxels (static house retirement)', () => {
  test('layoutOf contains zero static pre-baked house shells in 0_0 and outer chunks', () => {
    for (const chunk of ['0_0', '1_0', '-2_3'] as const) {
      expect(layoutOf(chunk).items.filter((i) => i.kind === 'house')).toEqual([]);
    }
    // Civic fixtures remain intact
    expect(layoutOf('0_0').items.some((i) => i.kind === 'library')).toBe(true);
    expect(layoutOf('0_0').items.some((i) => i.kind === 'fountain')).toBe(true);
  });

  test('generateSeedVoxels(0_0) includes starter voxel cottages, doorway clearance, and climbable ladder', () => {
    const seed = generateSeedVoxels('0_0');
    // East shelter doorway (42, 0..2, 26) cleared for standing exit at feet=1
    expect(seed.get(voxelIndexKey(42, 0, 26))).toBe(9);
    expect(seed.has(voxelIndexKey(42, 1, 26))).toBe(false);
    expect(seed.has(voxelIndexKey(42, 2, 26))).toBe(false);
    // West reading hut moved clear of library (-25..-13, -22..-13)
    expect(seed.get(voxelIndexKey(4, 1, 24))).toBe(3);
    // NE 2-story terrace cottage with climbable ladder_rung at (44, 0..4, 12)
    for (let y = 0; y <= 4; y += 1) {
      expect(seed.get(voxelIndexKey(44, y, 12))).toBe(10);
    }
  });
});

describe('v2.5b: Multi-Level Voxel Physics (blockWalls + PlayerController body)', () => {
  test('1-high voxel auto steps up cleanly, 2-high wall blocks horizontally, open door/breach passes', () => {
    const overrides = new Map<number, VoxelMatId>();
    // Open flat test pad at local (30, 0, 30) -> world (-1.5, 0, -1.5) Wait: avoid fountain r=3.6!
    // Use local (25, 0, 40) -> world (-6.5, 0, 8.5), clear of landmarks
    overrides.set(voxelIndexKey(25, 0, 40), 1); // 1-high step
    overrides.set(voxelIndexKey(27, 0, 40), 3); // 2-high wall bottom
    overrides.set(voxelIndexKey(27, 1, 40), 3); // 2-high wall top
    overrides.set(voxelIndexKey(29, 0, 40), 9); // wooden_door (passable)
    setChunkVoxelOverrides('0_0', overrides);

    const stepPt = chunkLocalVoxelToWorld(25, 0, 40, '0_0');
    const wallPt = chunkLocalVoxelToWorld(27, 0, 40, '0_0');
    const doorPt = chunkLocalVoxelToWorld(29, 0, 40, '0_0');

    // 1-high block does NOT block horizontally at feet=0 and lifts floorAt to 1
    // (adjacent bell tower rod at (-7.5, 8.5) is expected in wallsNear)
    expect(wallsNear('0_0', stepPt.x, stepPt.z, 0).some((c) => Math.abs(c.x - stepPt.x) < 0.01 && Math.abs(c.z - stepPt.z) < 0.01)).toBe(false);
    expect(floorAt(stepPt.x, stepPt.z, 0)).toBe(1);

    // Body auto-steps smoothly up onto y=1 when walking onto the 1-high voxel
    const self = makeSelf(stepPt.x, 0, stepPt.z);
    const body = createBody(self);
    body.step(0.05);
    expect(self.pos.y).toBe(1);

    // 2-high wall blocks horizontally via resolveCollisions
    const pushed = resolveCollisions(wallPt.x - 0.6, wallPt.z, 0.45, 0);
    expect(pushed.x).toBeLessThanOrEqual(wallPt.x - 0.94);

    // wooden_door is passable
    expect(wallsNear('0_0', doorPt.x, doorPt.z, 0)).toEqual([]);

    // Breached wall at East Shelter (42, 0..1, 25) is cleared (neighbor corner voxels remain intact)
    const breachOverrides = new Map<number, VoxelMatId>([
      [voxelIndexKey(42, 0, 25), 0],
      [voxelIndexKey(42, 1, 25), 0],
    ]);
    setChunkVoxelOverrides('0_0', breachOverrides);
    const breachPt = chunkLocalVoxelToWorld(42, 0, 25, '0_0');
    expect(wallsNear('0_0', breachPt.x, breachPt.z, 0).some((c) => Math.abs(c.x - breachPt.x) < 0.01 && Math.abs(c.z - breachPt.z) < 0.01)).toBe(false);
    // Adjacent intact wall (42, 0..1, 27) still blocks someone standing outside it
    const intactPt = chunkLocalVoxelToWorld(42, 0, 27, '0_0');
    expect(wallsNear('0_0', intactPt.x - 0.6, intactPt.z, 0).some((c) => Math.abs(c.x - intactPt.x) < 0.01 && Math.abs(c.z - intactPt.z) < 0.01)).toBe(true);

    // Roof voxel directly above head blocks upward motion
    setChunkVoxelOverrides('0_0', new Map([[voxelIndexKey(25, 2, 40), 6]]));
    expect(isHeadBlocked(stepPt.x, stepPt.z, 0.5)).toBe(true);
  });

  test('ladder_rung allows vertical climbing onto the 2nd-floor NE terrace', () => {
    const ladderPt = chunkLocalVoxelToWorld(44, 0, 12, '0_0');
    expect(isOnLadder(ladderPt.x, ladderPt.z, 0)).toBe(true);

    const self = makeSelf(ladderPt.x, 0, ladderPt.z);
    const body = createBody(self);
    body.controls.isGliding = true;
    for (let i = 0; i < 12; i += 1) body.step(0.05);
    expect(self.pos.y).toBeGreaterThan(2);

    // Descending with crouch works cleanly down to ground
    body.controls.isGliding = false;
    body.controls.isCrouching = true;
    const highY = self.pos.y;
    body.step(0.1);
    expect(self.pos.y).toBeLessThan(highY);
  });
});

describe('v2.5b: Live spatialTranslator wiring & executable voxel macros', () => {
  test('senses.perceive computes spatialSummary without leaking raw clusterId', () => {
    const grid = mergedVoxelGridOf('0_0');
    const cls = detectVoxelClusters('0_0', grid);
    setChunkClusters('0_0', cls);

    let inv = emptyInventory(BACKPACK_SLOTS);
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'timber', qty: 16 }).inventory;
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'timber', qty: 12 }).inventory;
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'stone', qty: 6 }).inventory;
    useTownStore.setState({ inventory: inv });

    const zone = createZone(
      { peerId: 'a'.repeat(64), sign: () => ({ seq: 1, senderPeerId: 'a'.repeat(64), timestamp: Date.now(), payload: {}, signature: '' }) } as never,
      () => ({ links: () => [], broadcast: () => {}, send: () => {} } as never),
      'd1',
    );
    const senses = createSenses({
      peerId: 'a'.repeat(64),
      zone,
      chunk: () => '0_0',
      isHidden: () => false,
      isHushed: () => false,
    });
    const actor = makeSelf(10, 0, -6);
    const around = senses.survey();
    const perception = senses.perceive(
      { actor, persona: 'Builder', home: { x: 0, z: 0 }, isMoving: false, activity: '' },
      around,
      [],
    );

    expect(perception.spatialSummary).toContain('[Place A]');
    expect(perception.spatialSummary).not.toMatch(/vox_0_0_/);
    expect(perception.spatialHints?.some((h) => h.kind === 'build_shelter')).toBe(true);
    expect(perception.spatialHints?.some((h) => h.kind === 'patch_wall')).toBe(true);
    expect(perception.spatialHints?.some((h) => h.kind === 'name_place')).toBe(true);
  });

  test('fsmEngine surfaces & executes build_voxel_shelter, patch_voxel_wall, and name_place macros', () => {
    const baseMe: Perception = {
      agentId: 'ag1',
      name: 'Ada',
      kind: 'agent',
      persona: 'Curious builder',
      pos: { x: 8, y: 0, z: -6 },
      home: { x: 0, z: 0 },
      isMoving: false,
      isTownSquare: false,
      nearby: [],
      heard: [],
      notes: [],
      questions: [],
      knowledge: [],
      chunk: '0_0',
      furniture: [],
      ruins: [],
      activity: '',
      isHushed: false,
      timeLabel: '12:00',
      weatherLabel: 'sunny',
      spatialHints: [
        { kind: 'build_shelter', label: 'Build a 4×4 timber shelter ahead (uses 24 timber)' },
        { kind: 'patch_wall', label: 'Patch gap in [Place A] wall (uses 4 stone)', targetClusterId: 'vox_0_0_42_0_24' },
        { kind: 'name_place', label: 'Suggest a name for [Place A]', targetClusterId: 'vox_0_0_42_0_24' },
      ],
    };

    const mind = createMind(1_000);
    const opts = buildAffordances(baseMe, mind, 1_000, () => 0.1);
    const shelterOpt = opts.find((o) => o.kind === 'build_voxel_shelter');
    const patchOpt = opts.find((o) => o.kind === 'patch_voxel_wall');
    const nameOpt = opts.find((o) => o.kind === 'name_place');

    expect(shelterOpt).toBeDefined();
    expect(patchOpt).toBeDefined();
    expect(nameOpt).toBeDefined();

    const r1 = applyAffordance(baseMe, mind, shelterOpt!, '', 1_000);
    expect(r1.actions).toEqual([{ type: 'build_voxel_shelter', x: 12, z: -6 }]);

    const r2 = applyAffordance(baseMe, mind, patchOpt!, '', 1_000);
    expect(r2.actions).toEqual([{ type: 'patch_voxel_wall', clusterId: 'vox_0_0_42_0_24' }]);

    const r3 = applyAffordance(baseMe, mind, nameOpt!, 'Lantern Depot', 1_000);
    expect(r3.actions).toEqual([{ type: 'name_place', clusterId: 'vox_0_0_42_0_24', label: 'Lantern Depot' }]);

    expect(formatOptionForTrace(nameOpt!)).not.toMatch(/vox_0_0_/);
  });
});
