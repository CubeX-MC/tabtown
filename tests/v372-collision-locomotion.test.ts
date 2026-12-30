import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import {
  resolveArtifactCollider,
  resolveCircleCollisions,
  resolveCircleVsCircle,
  resolveCircleVsOBB,
  type PlacedCollider,
} from '../packages/core/src/protocol/collision';
import { generateSeedTownArtifacts } from '../packages/core/src/protocol/townWorldSeeds';
import { createActor } from '../src/state/actors';
import { patchTown } from '../src/state/useTownStore';
import { seatNear } from '../src/app/seats';
import { animateActor, createGait, updateGaitMotion, type Limbs } from '../src/world/actorPose';
import { animateMbtiRig, type MbtiRig } from '../src/world/mbtiAvatars';
import { liveAnimalPoses, setWaypoint, stepPose } from '../src/world/ecologyRuntime';
import { setLiveColliderProvider } from '../src/world/layout';
import { generateSeedWorldArtifacts } from '../src/world/worldSeeds';
import type { SemanticArtifact } from '../src/types/protocol';

const baseArt = (overrides: Partial<SemanticArtifact>): SemanticArtifact => ({
  artifactId: 'test_art',
  name: 'Test',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 0, y: 0, z: 0 },
  creatorPeerId: '0'.repeat(64),
  holderPeerId: '0'.repeat(64),
  stateText: 'Test',
  accessRule: 'public',
  portable: false,
  createdAt: 0,
  lastMutatedAt: 0,
  lastWitnessedAt: 0,
  recentWitnesses: [],
  historyTail: [],
  ...overrides,
});

const makeRig = () => {
  const torso = new THREE.Group();
  const make = () => new THREE.Object3D();
  const limbs: Limbs = {
    armL: make(),
    armR: make(),
    legL: make(),
    legR: make(),
    shinL: make(),
    shinR: make(),
    foreL: make(),
    foreR: make(),
    cape: make(),
  };
  return { torso, limbs };
};

const makeMbtiRig = (): MbtiRig => {
  const root = new THREE.Group();
  const body = new THREE.Object3D();
  const head = new THREE.Object3D();
  const armL = new THREE.Object3D();
  const armR = new THREE.Object3D();
  const legL = new THREE.Object3D();
  const legR = new THREE.Object3D();
  const rest = new Map<THREE.Object3D, THREE.Euler>();
  for (const o of [body, head, armL, armR, legL, legR]) rest.set(o, o.rotation.clone());
  return { root, bones: { body, head, armL, armR, legL, legR }, rest, dispose: () => {} };
};

afterEach(() => {
  setLiveColliderProvider(() => ({ skipFootprints: [], extras: [] }));
  liveAnimalPoses.clear();
  patchTown({ artifacts: [], props: [] });
});

describe('v3.7.2 World Object Unification & Universal Dynamic Colliders', () => {
  it('seeds all plaza landmarks as unified SemanticArtifacts in both browser and daemon', () => {
    const browserSeeds = generateSeedWorldArtifacts('0_0');
    const daemonSeeds = generateSeedTownArtifacts('0_0');
    for (const kind of ['fountain', 'board', 'bell', 'notebox', 'portal_arch', 'stall', 'lamp', 'fence', 'bench']) {
      expect(browserSeeds.some((a) => a.propKind === kind)).toBe(true);
      expect(daemonSeeds.some((a) => a.propKind === kind)).toBe(true);
    }
    const outerSeeds = generateSeedWorldArtifacts('1_0');
    expect(outerSeeds.some((a) => a.propKind === 'portal_arch')).toBe(true);
  });

  it('resolves exact shapes: non-solid loose items, circle fixtures, OBB furniture, and pass-through portal arch', () => {
    expect(resolveArtifactCollider(baseArt({ dismantled: true, propKind: 'bench' })).solid).toBe(false);
    expect(resolveArtifactCollider(baseArt({ propKind: 'bench', physics: { massKg: 38, durability: 0, maxDurability: 80, hardness: 1, footprintRadiusM: 0.9 } })).solid).toBe(false);
    expect(resolveArtifactCollider(baseArt({ portable: true, physics: { massKg: 1, durability: 10, maxDurability: 10, hardness: 1, footprintRadiusM: 0.3 } })).solid).toBe(false);
    expect(resolveArtifactCollider(baseArt({ catalogId: 'garden_bed' })).solid).toBe(false);

    expect(resolveArtifactCollider(baseArt({ propKind: 'fountain' }))).toMatchObject({ solid: true, shape: 'circle', radius: 3.6 });
    expect(resolveArtifactCollider(baseArt({ propKind: 'lamp' }))).toMatchObject({ solid: true, shape: 'circle' });
    expect(resolveArtifactCollider(baseArt({ propKind: 'bell' }))).toMatchObject({ solid: true, shape: 'circle' });
    expect(resolveArtifactCollider(baseArt({ propKind: 'bench', rot: 0.5 }))).toMatchObject({ solid: true, shape: 'obb', rot: 0.5 });
    expect(resolveArtifactCollider(baseArt({ catalogId: 'upright_piano' }))).toMatchObject({ solid: true, shape: 'obb' });
    expect(resolveArtifactCollider(baseArt({ station: { kind: 'bookshelf', bookshelf: { slots: [null, null, null, null, null, null] } } }))).toMatchObject({ solid: true, shape: 'obb' });
    expect(resolveArtifactCollider(baseArt({ buildingKind: 'town_hall', physics: { massKg: 35_000, durability: 8000, maxDurability: 8000, hardness: 3.8, footprintRadiusM: 5.5 } }))).toMatchObject({ solid: true, shape: 'obb' });
    expect(resolveArtifactCollider(baseArt({ propKind: 'fence', artifactId: 'world_0_0_fence_21' }))).toMatchObject({ solid: true, shape: 'obb', halfW: 4.9 });
    expect(resolveArtifactCollider(baseArt({ propKind: 'fence', artifactId: 'world_0_0_fence_20' }))).toMatchObject({ solid: true, shape: 'obb', halfW: 10.5 });

    const arch = resolveArtifactCollider(baseArt({ propKind: 'portal_arch' }));
    expect(arch.solid && arch.shape).toBe('multi');
    const placed: PlacedCollider[] = [{ artifactId: 'portal', x: 0, z: 0, rot: 0, collider: arch }];
    // Center archway is passable
    expect(resolveCircleCollisions(0, 0, 0.45, placed).hitIds).toEqual([]);
    // Left and right pillars are solid
    expect(resolveCircleCollisions(-1.7, 0, 0.45, placed).hitIds).toEqual(['portal']);
    expect(resolveCircleCollisions(1.7, 0, 0.45, placed).hitIds).toEqual(['portal']);
  });

  it('computes MTV resolution for circle, rotated OBB, inside-OBB, and ignoreIds', () => {
    const c = resolveCircleVsCircle(0.2, 0, 0.5, 0, 0, 1.0);
    expect(c.hit).toBe(true);
    expect(c.x).toBeCloseTo(1.5, 4);

    // Center inside OBB pushes out along shortest axis
    const inside = resolveCircleVsOBB(0.1, 0.05, 0.4, 0, 0, 2, 0.5, 0);
    expect(inside.hit).toBe(true);
    expect(inside.z).toBeCloseTo(0.9, 4);

    // Rotated OBB (90 deg): long X axis becomes Z axis
    const rotHit = resolveCircleVsOBB(0.3, 0, 0.4, 0, 0, 2, 0.5, Math.PI / 2);
    expect(rotHit.hit).toBe(true);
    expect(rotHit.x).toBeCloseTo(0.9, 4);

    const bench: PlacedCollider[] = [{ artifactId: 'b1', x: 0, z: 0, rot: 0, collider: { solid: true, shape: 'obb', halfW: 1, halfD: 0.4, height: 0.85, rot: 0 } }];
    expect(resolveCircleCollisions(0, 0.3, 0.45, bench, { ignoreIds: new Set(['b1']) }).hitIds).toEqual([]);
  });

  it('steers wandering animals smoothly around solid colliders instead of clipping through', () => {
    setLiveColliderProvider(() => ({
      skipFootprints: [],
      extras: [{ type: 'circle', x: 2, z: 0, r: 1.0, id: 'fountain' }],
    }));
    liveAnimalPoses.set('sheep1', { x: 0.6, z: 0.05, tx: 4, tz: 0.05 });
    setWaypoint('sheep1', 4, 0.05);
    for (let i = 0; i < 12; i += 1) stepPose('sheep1', 0.08, 1.5);
    const p = liveAnimalPoses.get('sheep1')!;
    expect(Math.hypot(p.x - 2, p.z)).toBeGreaterThanOrEqual(1.3);
  });

  it('finds seats on unified bench artifacts and attaches artifactId for collider exemption', () => {
    const bench = baseArt({ artifactId: 'world_0_0_bench_1', propKind: 'bench', pos: { x: 5, y: 0, z: 5 }, rot: 0 });
    patchTown({ artifacts: [bench], props: [] });
    const actor = createActor({ id: 'a1', ownerPeerId: '1'.repeat(64), kind: 'human', name: 'P', avatarSeed: 1, pos: { x: 5, y: 0, z: 5.5 } }, true);
    const seat = seatNear(actor);
    expect(seat?.artifactId).toBe('world_0_0_bench_1');
  });
});

describe('v3.7.2 Actor Locomotion & Posture Animations (Procedural + MBTI Rig)', () => {
  it('derives speed from frame-to-frame world delta even if actor.anim is idle and resets cleanly on teleport', () => {
    const actor = createActor({ id: 'a1', ownerPeerId: '1'.repeat(64), kind: 'human', name: 'P', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } }, true);
    const gait = createGait();
    // Initial frame
    expect(updateGaitMotion(gait, actor, 0.016).isMoving).toBe(false);
    // Simulate gliding with anim='idle' while pos moves 0.08m per 16ms (~5 m/s!)
    for (let i = 0; i < 10; i += 1) {
      actor.pos.x += 0.08;
      updateGaitMotion(gait, actor, 0.016);
    }
    expect(gait.speed).toBeGreaterThan(3);
    expect(gait.walkPhase).toBeGreaterThan(0.5);

    // Teleport (>2.5m) resets without spiking speed
    actor.pos.x += 12;
    const afterTp = updateGaitMotion(gait, actor, 0.016);
    expect(afterTp.speed).toBe(0);
  });

  it('animates walk, sprint, crouch-walk (legs keep stepping!), weakened, haul/strain, and sit on procedural rig', () => {
    const actor = createActor({ id: 'a1', ownerPeerId: '1'.repeat(64), kind: 'human', name: 'P', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } }, true);
    const { torso, limbs } = makeRig();
    const gait = createGait();

    // Walk
    let maxLeg = 0;
    for (let i = 0; i < 20; i += 1) {
      actor.pos.x += 0.06;
      animateActor(actor, torso, limbs, gait, { t: i * 0.016, dt: 0.016, support: 0 });
      maxLeg = Math.max(maxLeg, Math.abs(limbs.legL!.rotation.x));
    }
    expect(maxLeg).toBeGreaterThan(0.2);

    // Sprint
    actor.pose = 'run';
    let maxSprintLeg = 0;
    for (let i = 0; i < 20; i += 1) {
      actor.pos.x += 0.14;
      animateActor(actor, torso, limbs, gait, { t: 0.5 + i * 0.016, dt: 0.016, support: 0 });
      maxSprintLeg = Math.max(maxSprintLeg, Math.abs(limbs.legL!.rotation.x));
    }
    expect(maxSprintLeg).toBeGreaterThan(0.45);
    expect(torso.rotation.x).toBeGreaterThan(0.08);

    // Crouch-walk: lowered scaleY AND legs still step!
    actor.pose = 'crouch';
    const legValues: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      actor.pos.x += 0.04;
      animateActor(actor, torso, limbs, gait, { t: 1.0 + i * 0.016, dt: 0.016, support: 0 });
      legValues.push(limbs.legL!.rotation.x);
    }
    expect(torso.scale.y).toBeLessThan(1.0);
    expect(Math.max(...legValues) - Math.min(...legValues)).toBeGreaterThan(0.15);

    // Weakened limp (run full limp cycle ~0.64s)
    actor.pose = 'weakened';
    actor.hp = 10;
    let maxWeakTilt = 0;
    for (let i = 0; i < 40; i += 1) {
      actor.pos.x += 0.03;
      animateActor(actor, torso, limbs, gait, { t: 1.5 + i * 0.016, dt: 0.016, support: 0 });
      maxWeakTilt = Math.max(maxWeakTilt, Math.abs(torso.rotation.z));
    }
    expect(maxWeakTilt).toBeGreaterThan(0.02);

    // Cooperative haul gripping forward + straining lean
    actor.pose = 'none';
    actor.hp = 100;
    for (let i = 0; i < 15; i += 1) {
      animateActor(actor, torso, limbs, gait, { t: 2.0 + i * 0.016, dt: 0.016, support: 0, haul: { isHauling: true, strain01: 1 } });
    }
    expect(limbs.armL!.rotation.x).toBeLessThan(-0.7);
    expect(limbs.armR!.rotation.x).toBeLessThan(-0.7);

    // Seated: legs bent forward ~-1.45 rad
    actor.pose = 'sit';
    for (let i = 0; i < 30; i += 1) {
      animateActor(actor, torso, limbs, gait, { t: 2.5 + i * 0.016, dt: 0.016, support: 0 });
    }
    expect(limbs.legL!.rotation.x).toBeLessThan(-1.2);
  });

  it('animates MBTI rig across walk, sprint, crouch-walk, haul, sit, and down using live delta speed', () => {
    const actor = createActor({ id: 'a1', ownerPeerId: '1'.repeat(64), kind: 'human', name: 'P', avatarSeed: 2, pos: { x: 0, y: 0, z: 0 } }, true);
    const rig = makeMbtiRig();
    const gait = createGait();

    // Move with anim='idle'
    for (let i = 0; i < 10; i += 1) {
      actor.pos.z += 0.08;
      animateMbtiRig(rig, actor, i * 0.016, 0.016, gait);
    }
    expect(Math.abs(rig.bones.legL!.rotation.x) + Math.abs(rig.bones.armL!.rotation.x)).toBeGreaterThan(0.1);

    // Crouch-walk scales Y down and steps
    actor.pose = 'crouch';
    actor.pos.z += 0.05;
    animateMbtiRig(rig, actor, 0.5, 0.016, gait);
    expect(rig.root.scale.y).toBeCloseTo(0.78, 2);

    // Haul reaches arms forward
    actor.pose = 'none';
    animateMbtiRig(rig, actor, 0.8, 0.016, gait, { isHauling: true, strain01: 0.9 });
    expect(rig.bones.armL!.rotation.x).toBeLessThan(-1.0);
    expect(rig.bones.armR!.rotation.x).toBeLessThan(-1.0);

    // Seat bends legs forward -1.45 rad
    actor.pose = 'sit';
    animateMbtiRig(rig, actor, 1.0, 0.016, gait);
    expect(rig.bones.legL!.rotation.x).toBeCloseTo(-1.45, 2);

    // Down lays rig flat
    actor.pose = 'down';
    animateMbtiRig(rig, actor, 1.2, 0.016, gait);
    expect(rig.root.rotation.x).toBeCloseTo(-Math.PI / 2, 2);
  });
});
