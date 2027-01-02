import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONTAINER_RANGE_M, CROP_REACH_M, FEED_RANGE_M, GATHER_RANGE_M, HUNT_RANGE_M, COLLECT_RANGE_M,
  PICKUP_RANGE_M, STRIKE_RANGE_M, REVIVE_RANGE_M, SEAT_REACH_M, PORTAL_INTERACT_REACH_M, INTERACT_REACH_M,
  SIGN_REACH_M, HAUL_ASSIST_REACH_M, DAMAGE_PROP_RANGE_M, DAMAGE_COOLDOWN_MS, DAMAGE_PROP_COOLDOWN_MS,
  DEFAULT_INTERACTION_RADIUS_M, REACH, resolveInteractionRadius, resolveArtifactCollider,
} from '../packages/core/src/index';
import { addSlotToInventory, emptyInventory } from '../packages/core/src/protocol/items';
import { resolveCrosshairTarget, rayWallPanelHit, isInsideBuildingFootprint, buildingWallSlabs } from '../src/world/crosshairTarget';
import { decideMcLmbAction, decideMcRmbAction } from '../src/world/controls/mouseControls';
import { allowWorldClick, CLICK_DRAG_TOLERANCE_PX } from '../src/world/clickGuard';
import { shouldReleasePointerLock, type PointerLockGuardState } from '../src/state/cameraMode';
import {
  candidateReachScore, nextReachCandidate, normalizedReachScore, pickReachCandidate, rankReachCandidates,
  REACH_HYSTERESIS_M, type ReachCandidate,
} from '../src/app/reachTargeting';
import { findNearby } from '../src/app/proximity';
import { seatNear } from '../src/app/seats';
import { useTownStore } from '../src/state/useTownStore';
import type { ActorRuntime } from '../src/state/actors';
import type { SemanticArtifact } from '../src/types/protocol';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const PEER = 'a'.repeat(64);

const makeArt = (over: Partial<SemanticArtifact> & { artifactId: string }): SemanticArtifact => ({
  name: over.artifactId,
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 0, y: 0, z: -1.5 },
  creatorPeerId: PEER,
  holderPeerId: PEER,
  stateText: 'idle',
  accessRule: 'public',
  portable: false,
  createdAt: 0,
  lastMutatedAt: 0,
  lastWitnessedAt: 0,
  recentWitnesses: [],
  historyTail: [],
  ...over,
} as SemanticArtifact);

const base = {
  playerPos: { x: 0, y: 0, z: 0 },
  artifacts: [] as never[],
  actors: [] as never[],
  crops: [] as never[],
  animals: [] as never[],
};
const rayFrom = (y: number, dirZ = -1, dirX = 0) => ({ origin: { x: 0, y, z: 0 }, direction: { x: dirX, y: 0, z: dirZ } });

const keeper = { decayingNear: () => null } as never;
const selfAt = (x: number, z: number): ActorRuntime => ({
  id: `${PEER}:self`, ownerPeerId: PEER, kind: 'human', pos: { x, y: 0, z }, pose: 'stand', rotY: 0, hp: 100,
} as unknown as ActorRuntime);

const resetStore = (over: Record<string, unknown> = {}) => {
  useTownStore.setState({
    artifacts: [], props: [], portals: [], groundItems: [], containers: [], crops: [], animals: [], activeHauls: [],
    nearby: null, nearbyId: null, isBuilding: false, inspectedArtifactId: null, inventory: emptyInventory(8),
    ...over,
  });
};

describe('P1-6 unified REACH table', () => {
  it('is the single source for every reach constant used by prompts, crosshair and validation', () => {
    expect(REACH.artifact).toBe(DEFAULT_INTERACTION_RADIUS_M);
    expect(resolveInteractionRadius({})).toBe(REACH.artifact);
    expect(resolveInteractionRadius({ interactionRadius: 4.2 })).toBe(4.2);
    expect(GATHER_RANGE_M).toBe(REACH.gather);
    expect(PICKUP_RANGE_M).toBe(REACH.pickup);
    expect(CONTAINER_RANGE_M).toBe(REACH.container);
    expect(CROP_REACH_M).toBe(REACH.crop);
    expect(FEED_RANGE_M).toBe(REACH.animal);
    expect(HUNT_RANGE_M).toBe(REACH.animal);
    expect(COLLECT_RANGE_M).toBe(REACH.animal);
    expect(STRIKE_RANGE_M).toBe(REACH.attack);
    expect(REVIVE_RANGE_M).toBe(REACH.revive);
    expect(SEAT_REACH_M).toBe(REACH.seat);
    expect(PORTAL_INTERACT_REACH_M).toBe(REACH.portal);
    expect(INTERACT_REACH_M).toBe(REACH.interact);
    expect(SIGN_REACH_M).toBe(REACH.sign);
    expect(HAUL_ASSIST_REACH_M).toBe(REACH.assist);
    expect(DAMAGE_PROP_RANGE_M).toBe(REACH.damageProp);
    expect(read('src/app/seats.ts')).toContain('REACH.seat');
    expect(read('src/app/seats.ts')).not.toContain('SEAT_REACH_M = 1.7');
  });

  it('every promptable kind hits inside its REACH radius and misses outside it', () => {
    const container = {
      id: 'c1', kind: 'crate' as const, chunk: '0_0' as const, pos: { x: 0, y: 0, z: -REACH.container }, rotY: 0, creatorPeerId: PEER, capacity: 8,
      durability: 100, maxDurability: 100, lockKind: 'unlocked' as const, slots: Array.from({ length: 8 }, () => null), createdAt: 1, lastMutatedAt: 1,
    };
    const groundItem = { id: 'g1', chunk: '0_0' as const, pos: { x: 0, y: 0, z: -REACH.pickup }, slot: { kind: 'item' as const, itemId: 'stone' as const, qty: 1 }, droppedByPeerId: PEER, createdAt: 1 };
    const crop = { id: 'cr1', chunkKey: '0_0' as const, x: 0, z: -REACH.crop, cropType: 'wheat' as const, plantedAt: 1, plantedBy: PEER, authorPeerId: PEER, createdAt: 1 };
    const animal = { id: 'an1', chunkKey: '0_0' as const, species: 'chicken' as const, x: 0, z: -REACH.animal, homeX: 0, homeZ: 0, hp: 20, maxHp: 20, bornAt: 1, adultAt: 2, alive: true, authorPeerId: PEER, createdAt: 1 };
    const node = { nodeId: 'n1', chunk: '0_0' as const, pos: { x: 0, y: 0, z: -REACH.gather }, itemId: 'stone' as const, yieldQty: 2 };
    type CrosshairExtras = Partial<Parameters<typeof resolveCrosshairTarget>[0]>;
    const cases: Array<{ kind: string; radius: number; rayY: number; make: (d: number) => CrosshairExtras }> = [
      { kind: 'artifact', radius: REACH.artifact, rayY: 1.5, make: (d) => ({ artifacts: [makeArt({ artifactId: 'lamp_1', propKind: 'lamp', pos: { x: 0, y: 0, z: -d } })] }) },
      { kind: 'container', radius: REACH.container, rayY: 0.45, make: (d) => ({ containers: [{ ...container, pos: { x: 0, y: 0, z: -d } }] }) },
      { kind: 'ground_item', radius: REACH.pickup, rayY: 0.25, make: (d) => ({ groundItems: [{ ...groundItem, pos: { x: 0, y: 0, z: -d } }] }) },
      { kind: 'crop', radius: REACH.crop, rayY: 0.35, make: (d) => ({ crops: [{ ...crop, z: -d }] }) },
      { kind: 'animal', radius: REACH.animal, rayY: 0.5, make: (d) => ({ animals: [{ ...animal, z: -d }] }) },
      { kind: 'node', radius: REACH.gather, rayY: 0.65, make: (d) => ({ nodes: [{ ...node, pos: { x: 0, y: 0, z: -d } }] }) },
      {
        kind: 'actor', radius: REACH.attack, rayY: 0.95,
        make: (d) => ({ actors: [{ id: 'bob', name: 'Bob', pos: { x: 0, y: 0, z: -d }, vitalState: 'healthy', hp: 100 }] }),
      },
      {
        kind: 'actor', radius: REACH.revive, rayY: 0.35,
        make: (d) => ({ actors: [{ id: 'bob', name: 'Bob', pos: { x: 0, y: 0, z: -d }, vitalState: 'downed', hp: 0 }] }),
      },
    ];
    for (const c of cases) {
      const inside = resolveCrosshairTarget({ ...base, ...c.make(c.radius - 0.05), ray: rayFrom(c.rayY) });
      expect(inside?.kind, `${c.kind} inside r=${c.radius}`).toBe(c.kind);
      expect(inside?.outOfReach).toBeFalsy();
      const outside = resolveCrosshairTarget({ ...base, ...c.make(c.radius + 0.05), ray: rayFrom(c.rayY) });
      expect(outside, `${c.kind} outside r=${c.radius}`).toBeNull();
      const nearMiss = resolveCrosshairTarget({ ...base, ...c.make(c.radius + 0.05), ray: rayFrom(c.rayY), includeOutOfReach: true });
      expect(nearMiss?.outOfReach, `${c.kind} near miss`).toBe(true);
      expect(nearMiss?.reachGapM).toBeCloseTo(0.05, 5);
    }
    // Custom per-artifact radius is honored by the same gate.
    const wide = makeArt({ artifactId: 'wide_1', propKind: 'lamp', interactionRadius: 4, pos: { x: 0, y: 0, z: -3.6 } });
    expect(resolveCrosshairTarget({ ...base, artifacts: [wide], ray: rayFrom(1.5) })?.kind).toBe('artifact');
  });

  it('LMB/RMB actions carry the aimed target id and never fall back to *Nearest for crosshair hits', () => {
    const node = { nodeId: 'n1', chunk: '0_0' as const, pos: { x: 0, y: 0, z: -1 }, itemId: 'stone' as const, yieldQty: 2 } as never;
    expect(decideMcLmbAction({ leadingHaulId: null, target: { kind: 'node', id: 'n1', node, dist: 1 } }))
      .toEqual({ type: 'gather_node', nodeId: 'n1' });
    const ground = { id: 'g1', chunk: '0_0' as const, pos: { x: 0, y: 0, z: -1 }, slot: { kind: 'item' as const, itemId: 'stone' as const, qty: 1 }, droppedByPeerId: PEER, createdAt: 1 } as never;
    expect(decideMcLmbAction({ leadingHaulId: null, target: { kind: 'ground_item', id: 'g1', item: ground, dist: 1 } }))
      .toEqual({ type: 'pickup_ground', groundItemId: 'g1' });
    const container = { id: 'c1' } as never;
    expect(decideMcLmbAction({ leadingHaulId: null, target: { kind: 'container', id: 'c1', container, dist: 1 } }))
      .toEqual({ type: 'damage_container', containerId: 'c1' });
    const actor = { id: 'bob', name: 'Bob', pos: { x: 0, y: 0, z: -1 } } as never;
    expect(decideMcLmbAction({ leadingHaulId: null, target: { kind: 'actor', id: 'bob', actor, isDowned: false, dist: 1 } }))
      .toEqual({ type: 'strike_actor', actorId: 'bob' });

    const locked = read('src/world/controls/lockedMouse.ts');
    expect(locked).toContain('town.gatherNode(action.nodeId)');
    expect(locked).toContain('town.huntAnimal(action.animalId)');
    expect(locked).toContain('town.damageContainer(action.containerId)');
    expect(locked).toContain('town.strikeActor(action.actorId)');
    expect(locked).toContain('town.pickupGroundItem(action.groundItemId)');
    const lmb = locked.slice(locked.indexOf('export const executeMcLmb'), locked.indexOf('export const executeMcRmb'));
    expect(lmb).not.toContain('Nearest(');
    const town = read('src/app/townClient.ts');
    for (const fn of ['gatherNode:', 'pickupGroundItem:', 'damageContainer:', 'strikeActor:']) {
      expect(town, fn).toContain(fn);
    }
  });

  it('renders the grey distance hint from the shared distance copy', () => {
    expect(read('src/world/PlayerController.tsx')).toContain("t('再走近 {0} 米'");
    expect(read('src/world/PlayerController.tsx')).toContain('includeOutOfReach: true');
    expect(read('src/ui/PlayOverlay.tsx')).toContain("'crosshair-hint muted'");
    expect(read('src/styles.css')).toContain('.crosshair-hint.muted');
  });

  it('a seat targeted at the shared reach always resolves to a seat (prompt ⇒ action)', () => {
    const self = selfAt(0, 0);
    resetStore({ artifacts: [makeArt({ artifactId: 'bench_seat', propKind: 'bench', pos: { x: REACH.artifact, y: 0, z: 0 } })] });
    expect(resolveCrosshairTarget({ ...base, artifacts: useTownStore.getState().artifacts, ray: { origin: { x: 0, y: 0.5, z: 0 }, direction: { x: 1, y: 0, z: 0 } } })?.kind).toBe('artifact');
    expect(seatNear(self)?.artifactId).toBe('bench_seat');
    resetStore({ artifacts: [makeArt({ artifactId: 'bench_far', propKind: 'bench', pos: { x: REACH.seat + 0.7, y: 0, z: 0 } })] });
    expect(seatNear(self)).toBeNull();
    resetStore();
  });
});

describe('P1-5 indoor crosshair no longer locks onto the building', () => {
  const hall = makeArt({
    artifactId: 'bldg_hall', name: 'Hall', buildingKind: 'hall', pos: { x: 0, y: 0, z: 0 }, rot: 0,
    physics: { massKg: 9000, durability: 100, maxDurability: 100, hardness: 3, footprintRadiusM: 2.6 },
  });

  it('uses wall panels instead of a centre sphere and skips the building when standing inside', () => {
    const collider = resolveArtifactCollider(hall);
    expect(collider).toMatchObject({ solid: true, shape: 'obb' });
    // Wall panels are thin slabs along the edges (never a solid centre box).
    const slabs = buildingWallSlabs(hall, 2.6, 2.6 * 0.82);
    expect(slabs.length).toBeGreaterThanOrEqual(4);
    expect(slabs.every((s) => s.hx <= 0.2 || s.hz <= 0.2 || s.hz >= 2)).toBe(true);
    // Standing inside the footprint is detected.
    expect(isInsideBuildingFootprint(hall, 0, 0)).toBe(true);
    expect(isInsideBuildingFootprint(hall, 0, 4)).toBe(false);

    // Outside: aiming at the front wall from 2.5m (centre distance <= 2.8) hits the building.
    const outside = resolveCrosshairTarget({
      ...base, playerPos: { x: 0, y: 0, z: 2.55 }, artifacts: [hall], ray: { origin: { x: 0, y: 0.6, z: 2.55 }, direction: { x: 0, y: 0, z: -1 } },
    });
    expect(outside).toMatchObject({ kind: 'artifact', id: 'bldg_hall' });
    // Outside beyond reach: no target unless out-of-reach hints are requested.
    const far = resolveCrosshairTarget({
      ...base, playerPos: { x: 0, y: 0, z: 2.95 }, artifacts: [hall], ray: { origin: { x: 0, y: 0.6, z: 2.95 }, direction: { x: 0, y: 0, z: -1 } },
    });
    expect(far).toBeNull();

    // Inside, all 8 horizontal directions at eye height return nothing (even though walls are within reach).
    for (let k = 0; k < 8; k += 1) {
      const a = (k * Math.PI) / 4;
      const hit = resolveCrosshairTarget({
        ...base, playerPos: { x: 0, y: 0, z: 0 }, artifacts: [hall],
        ray: { origin: { x: 0, y: 1.5, z: 0 }, direction: { x: Math.sin(a), y: 0, z: -Math.cos(a) } },
        includeOutOfReach: true,
      });
      expect(hit, `direction ${k}`).toBeNull();
    }
  });

  it('wall panel hit respects the artifact rotation (Three.js Y convention)', () => {
    // A wall slab at local +z: rotating the building by +90° puts it at world +x.
    const hit = rayWallPanelHit(
      { origin: { x: 5, y: 1, z: 0 }, direction: { x: -1, y: 0, z: 0 } },
      2, 1, 0, 0.26, 1.6, 2.0, Math.PI / 2, 10,
    );
    // After +90° the wall runs along the world X axis at z≈0 (x∈[0,4]); an end-cap hit is 1m away.
    expect(hit).toBeCloseTo(1, 1);
    const sideHit = rayWallPanelHit(
      { origin: { x: 0, y: 1, z: 5 }, direction: { x: 0, y: 0, z: -1 } },
      2, 1, 0, 0.26, 1.6, 2.0, Math.PI / 2, 10,
    );
    expect(sideHit).toBeCloseTo(4.74, 1);
  });

  it('RMB with a no-op target falls through to eating held food or placing a carried artifact', () => {
    const fence = makeArt({ artifactId: 'deco_fence', propKind: 'fence' });
    const breadInv = addSlotToInventory(emptyInventory(8), { kind: 'item', itemId: 'bread', qty: 2 }).inventory;
    expect(decideMcRmbAction({
      leadingHaulId: null, isSeated: false, target: { kind: 'artifact', id: fence.artifactId, artifact: fence, dist: 1.2 },
      inventory: breadInv, hp: 100, hunger: 40, canPlant: false, playerPos: { x: 0, z: 0 },
    })).toEqual({ type: 'consume_held' });
    const artifactInv = addSlotToInventory(emptyInventory(8), { kind: 'artifact', artifactId: 'easel', name: 'Easel' }).inventory;
    expect(decideMcRmbAction({
      leadingHaulId: null, isSeated: false, target: { kind: 'artifact', id: fence.artifactId, artifact: fence, dist: 1.2 },
      inventory: artifactInv, hp: 100, hunger: 100, canPlant: false, playerPos: { x: 0, z: 0 }, groundHit: { x: 1, z: 0 },
    })).toEqual({ type: 'place_held_artifact', slotIndex: 0, x: 1, z: 0 });
    // An actionable target still wins over held food.
    const lamp = makeArt({ artifactId: 'lamp_1', propKind: 'lamp' });
    expect(decideMcRmbAction({
      leadingHaulId: null, isSeated: false, target: { kind: 'artifact', id: lamp.artifactId, artifact: lamp, dist: 1.2 },
      inventory: breadInv, hp: 100, hunger: 40, canPlant: false, playerPos: { x: 0, z: 0 },
    })).toEqual({ type: 'toggle_lamp', artifactId: lamp.artifactId });
  });

  it('HUD F key interacts in 2.5D only; 3D/1P interact through RMB alone', () => {
    const hud = read('src/ui/HudOverlay.tsx');
    expect(hud).not.toContain('executeMcRmb');
    expect(hud).toContain("isActionKey('interact', e) && cameraMode === '2.5d'");
    expect(read('src/world/controls/freePointer.ts')).toContain('executeMcRmb(town, mouse.release, ground)');
    expect(read('src/world/controls/lockedMouse.ts')).toContain('executeMcRmb(town, release, ground)');
  });
});

describe('P1-7 F key consistency and 2.5D normalised target scoring', () => {
  it('scores candidates by distance / radius instead of raw distance', () => {
    expect(normalizedReachScore(3.2, 4)).toBeCloseTo(0.8, 5);
    const big: ReachCandidate<'artifact'> = { key: 'artifact', id: 'counter', distance: 3.2, radius: 4 };
    const small: ReachCandidate<'artifact'> = { key: 'artifact', id: 'lamp', distance: 2.5, radius: 2.8 };
    expect(pickReachCandidate([small, big], null)?.id).toBe('counter');
  });

  it('adds a 0.3m hysteresis for the current highlight and releases it once beaten clearly', () => {
    expect(REACH_HYSTERESIS_M).toBe(0.3);
    const current: ReachCandidate<'artifact'> = { key: 'artifact', id: 'cur', distance: 2.3, radius: 2.8 };
    const rival: ReachCandidate<'artifact'> = { key: 'artifact', id: 'rival', distance: 2.28, radius: 2.8 };
    // Without hysteresis the rival would win (0.814 < 0.821)…
    expect(normalizedReachScore(rival.distance, rival.radius) < normalizedReachScore(current.distance, current.radius)).toBe(true);
    expect(candidateReachScore(current, current)).toBeCloseTo(2.0 / 2.8, 5);
    // …with hysteresis the highlighted target stays.
    expect(pickReachCandidate([rival, current], current)?.id).toBe('cur');
    // Once the rival is clearly closer, the highlight moves.
    expect(pickReachCandidate([{ ...rival, distance: 1.9 }, current], current)?.id).toBe('rival');
    // A current target slightly outside its radius stays eligible inside the hysteresis band, but not beyond.
    expect(pickReachCandidate([{ ...current, distance: 3.0 }], current)?.id).toBe('cur');
    expect(pickReachCandidate([{ ...current, distance: 3.1 }], current)).toBeNull();
  });

  it('ranks eligible candidates and cycles through them for the switch key', () => {
    const cs: ReachCandidate<'artifact' | 'crop'>[] = [
      { key: 'artifact', id: 'piano', distance: 2.0, radius: 2.8, priority: 0 },
      { key: 'artifact', id: 'cafe', distance: 1.6, radius: 2.8, priority: 0 },
      { key: 'crop', id: 'plot', distance: 2.2, radius: 2.8, priority: 3 },
      { key: 'artifact', id: 'far', distance: 9, radius: 2.8, priority: 0 },
    ];
    expect(rankReachCandidates(cs, null).map((c) => c.id)).toEqual(['cafe', 'piano', 'plot']);
    const first = nextReachCandidate(cs, null);
    expect(first?.id).toBe('cafe');
    expect(nextReachCandidate(cs, { key: 'artifact', id: 'cafe' })?.id).toBe('piano');
    expect(nextReachCandidate(cs, { key: 'artifact', id: 'piano' })?.id).toBe('plot');
    expect(nextReachCandidate(cs, { key: 'crop', id: 'plot' })?.id).toBe('cafe');
    const hud = read('src/ui/HudOverlay.tsx');
    expect(hud).toContain("isActionKey('switchTarget', e)");
    expect(hud).toContain('town.cycleNearbyTarget()');
    expect(hud).toContain("cameraMode === '2.5d'");
    expect(read('src/app/townClient.ts')).toContain('cycleNearbyTarget: () => {');
  });

  it('2.5D findNearby lets a nearby cafe counter / street piano beat 4m landmarks on all sides', () => {
    // Stand next to the bulletin board (a 4m radius landmark) with a piano at 1.2m.
    const bx = 8.5;
    const bz = -8.5;
    // Player is 3m from the board landmark (still inside its old 4m catch-all) and 1.2m from a street piano.
    const px = bx + 3;
    const piano = makeArt({ artifactId: 'piano_1', name: 'Street Piano', catalogId: 'upright_piano', propKind: 'piano', pos: { x: px - 1.2, y: 0, z: bz } });
    resetStore({ artifacts: [piano] });
    const res = findNearby(selfAt(px, bz), '9_9', keeper);
    expect(res).toEqual({ nearby: 'artifact', nearbyId: 'piano_1' });
    // Standing right next to the board still prefers the board over a far-away piano.
    resetStore({ artifacts: [makeArt({ artifactId: 'piano_far', name: 'Piano', catalogId: 'upright_piano', pos: { x: bx + 0.4, y: 0, z: bz - 2.6 } })] });
    expect(findNearby(selfAt(bx + 0.4, bz), '9_9', keeper)).toEqual({ nearby: 'bulletin', nearbyId: null });

    // Cafe counter with a wide custom radius beats a small lamp even when slightly farther.
    const counter = makeArt({ artifactId: 'cafe_counter_1', name: 'Cafe Counter', catalogId: 'cafe_counter', interactionRadius: 4, pos: { x: bx + 7.7, y: 0, z: bz } });
    const lamp = makeArt({ artifactId: 'lamp_1', name: 'Lamp', propKind: 'lamp', pos: { x: bx + 1.9, y: 0, z: bz } });
    resetStore({ artifacts: [counter, lamp] });
    expect(findNearby(selfAt(bx + 4.5, bz), '9_9', keeper)).toEqual({ nearby: 'artifact', nearbyId: 'cafe_counter_1' });

    // Hysteresis keeps the currently highlighted target even when a rival is marginally closer.
    resetStore({
      artifacts: [
        makeArt({ artifactId: 'cur', name: 'Cur', propKind: 'lamp', pos: { x: bx + 12.3, y: 0, z: bz } }),
        makeArt({ artifactId: 'rival', name: 'Rival', propKind: 'lamp', pos: { x: bx + 7.75, y: 0, z: bz } }),
      ],
      nearby: 'artifact', nearbyId: 'cur',
    });
    expect(findNearby(selfAt(bx + 10, bz), '9_9', keeper)).toEqual({ nearby: 'artifact', nearbyId: 'cur' });
  });
});

describe('P1-10 click guards and player-relative pick limits', () => {
  it('ignores drags beyond 6px and every click while building', () => {
    resetStore();
    expect(CLICK_DRAG_TOLERANCE_PX).toBe(6);
    expect(allowWorldClick({ delta: 0 })).toBe(true);
    expect(allowWorldClick({ delta: 6 })).toBe(true);
    expect(allowWorldClick({ delta: 6.5 })).toBe(false);
    expect(allowWorldClick({})).toBe(true);
    useTownStore.setState({ isBuilding: true });
    expect(allowWorldClick({ delta: 0 })).toBe(false);
    resetStore();
    for (const file of ['src/world/BuildingsLayer.tsx', 'src/world/ArtifactsLayer.tsx', 'src/world/ArtifactPropsLayer.tsx']) {
      const src = read(file);
      expect(src, file).toContain('allowWorldClick');
      expect(src, file).not.toMatch(/cameraMode !== '2\.5d'\) return;/);
    }
  });

  it('measures pick limits from the player to the target, not from the camera', () => {
    const picker = read('src/world/controls/picker.ts');
    expect(picker).toContain('OBJECT_PICK_RANGE_M');
    expect(picker).toContain('BUBBLE_PICK_RANGE_M');
    expect(picker).toContain('Math.hypot(town.self.pos.x - px, town.self.pos.z - pz)');
    expect(picker).not.toContain('depth > 16');
    expect(picker).not.toContain('depth > 28');
  });
});

describe('P1-11/P1-12 non-modal side panel and 3D build mode', () => {
  const lockState = (over: Partial<PointerLockGuardState> = {}): PointerLockGuardState => ({
    cameraMode: '3d', panel: 'none', isPoseMenuOpen: false, isChatSheetOpen: false, isCraftOpen: false,
    isBuilding: false, isChronicleOpen: false, isArchiveMintOpen: false, inspectedArtifactId: null,
    inspectedRelicId: null, inspectedId: null, mediaStationId: null, stationModalId: null, postcard: null,
    ...over,
  });

  it('does not force-open the inspector after placing a catalog artifact and keeps WASD alive', () => {
    const town = read('src/app/townClient.ts');
    expect(town).not.toContain('inspectedArtifactId: created.artifact.artifactId');
    expect(town).toContain('// P1-11：目录物件放下后不再强制弹出检查面板');
    const keyboard = read('src/world/controls/keyboard.ts');
    expect(keyboard).not.toContain('|| !!st.inspectedArtifactId');
    expect(keyboard).toContain("patchTown({ inspectedArtifactId: null })");
    expect(keyboard).toContain('e.code in MOVEMENT_VECTORS) && useTownStore.getState().inspectedArtifactId');
  });

  it('keeps pointer lock while building in 3D/1P, lets Alt release it, and leaves 2.5D cursor mode alone', () => {
    const prev = lockState();
    expect(shouldReleasePointerLock(lockState({ isBuilding: true }), prev)).toBe(false);
    expect(shouldReleasePointerLock(lockState({ cameraMode: '2.5d', isBuilding: true }), prev)).toBe(true);
    const freePointer = read('src/world/controls/freePointer.ts');
    const wantsLock = freePointer.slice(freePointer.indexOf('const wantsLock'), freePointer.indexOf('const stopMine'));
    expect(wantsLock).not.toContain('isBuilding');
    const locked = read('src/world/controls/lockedMouse.ts');
    expect(locked).toContain("if (e.key !== 'Alt') return;");
    expect(locked).toContain('window.addEventListener(\'keyup\', onAlt)');
    expect(locked).toContain('buildMaterial: Number(digit)');
    expect(read('src/ui/PlayOverlay.tsx')).toContain('isBuilding && !isLocked');
    expect(read('src/ui/HudOverlay.tsx')).toContain('{isBuilding && !isLocked && <BuildToolbar />}');
    // Build bar sits above the vitals pill (which ends around 108px from the bottom).
    const css = read('src/styles.css');
    const block = css.slice(css.indexOf('/* 3. Compact Docked Build Bar */'), css.indexOf('.build-head'));
    expect(block).toMatch(/bottom:\s*calc\(max\(14px,\s*env\(safe-area-inset-bottom\)\)\s*\+\s*116px\)/);
    expect(DAMAGE_COOLDOWN_MS).toBeGreaterThan(0);
    expect(DAMAGE_PROP_COOLDOWN_MS).toBeGreaterThan(0);
  });
});
