import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMind, decide } from '../src/agent/engines/fsmEngine';
import { isLinkPayload } from '../src/net/validator';
import {
  filterHiddenArtifacts,
  hideArtifactLocally,
  hiddenArtifactIds,
  isArtifactHidden,
  unhideAllArtifacts,
} from '../src/state/hiddenArtifacts';
import { createYjsWorld } from '../src/state/yjsWorld';
import { layoutOf, resolveCollisions, setLiveColliderProvider } from '../src/world/layout';
import { generateSeedWorldArtifacts, migrateLegacyProp, migratedPropIds } from '../src/world/worldSeeds';
import { evaluateSession, slopeTanAt, surfaceAt, type HaulSession } from '../src/app/haulRuntime';
import { defaultVitals } from '../packages/core/src/protocol/vitals';
import { makeProp, newSigner, perception, wait } from './helpers';

const A = 'a'.repeat(64);

afterEach(() => {
  unhideAllArtifacts();
  setLiveColliderProvider(() => ({ skipFootprints: [], extras: [] }));
  vi.unstubAllGlobals();
});

describe('unified world coverage', () => {
  test('haul and repair protocol payloads accept only bounded shapes', () => {
    const ok = (p: object, sender = A) => isLinkPayload(p, sender);
    expect(ok({ type: 'start_haul', chunk: '0_0', artifactId: 'bench' })).toBe(true);
    expect(ok({ type: 'assist_haul', chunk: '0_0', artifactId: 'bench' })).toBe(true);
    expect(ok({ type: 'leave_haul', chunk: '0_0', artifactId: 'bench' })).toBe(true);
    expect(ok({ type: 'finish_haul', chunk: '0_0', artifactId: 'bench', x: 1, z: 2, rot: 0 })).toBe(true);
    expect(ok({ type: 'finish_haul', chunk: '0_0', artifactId: 'bench', x: 900, z: 2, rot: 0 })).toBe(false);
    expect(ok({ type: 'haul_pose', artifactId: 'bench', leaderId: A, helperIds: [], x: 1, z: 2, rot: 0, strain01: 0.2 })).toBe(true);
    expect(ok({ type: 'haul_pose', artifactId: 'bench', leaderId: 'b'.repeat(64), helperIds: [], x: 1, z: 2, rot: 0, strain01: 0.2 })).toBe(false);
    expect(ok({ type: 'damage_artifact', chunk: '0_0', artifactId: 'bench' })).toBe(true);
    expect(ok({ type: 'damage_artifact', chunk: '0_0', artifactId: 'bench', toolItemId: 'stone' })).toBe(true);
    expect(ok({ type: 'repair_artifact', chunk: '0_0', artifactId: 'bench', itemId: 'timber' })).toBe(true);
    expect(ok({ type: 'remove_artifact', chunk: '0_0', artifactId: 'bench' })).toBe(true);
    expect(ok({ type: 'remove_artifact', chunk: 'nope', artifactId: 'bench' })).toBe(false);
  });

  test('local hide survives missing, corrupt, and throwing storage', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
    });
    expect(hiddenArtifactIds()).toEqual([]);
    hideArtifactLocally('one');
    expect(isArtifactHidden('one')).toBe(true);
    store.set('tabtown-hidden-artifacts', '{');
    expect(hiddenArtifactIds()).toEqual(['one']);
    store.set('tabtown-hidden-artifacts', '{"no":true}');
    expect(hiddenArtifactIds()).toEqual(['one']);
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    });
    expect(hideArtifactLocally('two')).toContain('two');
    expect(filterHiddenArtifacts([{ artifactId: 'two' }, { artifactId: 'keep' }], ['two']).map((a) => a.artifactId)).toEqual(['keep']);
    expect(unhideAllArtifacts()).toEqual([]);
  });

  test('world seeds cover town roles, outer chunks, and legacy props', () => {
    const town = generateSeedWorldArtifacts('0_0');
    expect(town.some((a) => a.buildingKind === 'town_hall')).toBe(true);
    expect(town.some((a) => a.buildingKind === 'library')).toBe(true);
    expect(town.some((a) => a.propKind === 'lamp')).toBe(true);
    expect(town.some((a) => a.propKind === 'stall')).toBe(true);
    expect(town.some((a) => a.propKind === 'fence')).toBe(true);
    const skipped = generateSeedWorldArtifacts('0_0', new Set(town.map((a) => a.artifactId)));
    expect(skipped).toEqual([]);
    const outer = generateSeedWorldArtifacts('1_0');
    expect(outer.some((a) => a.buildingKind)).toBe(true);
    const locked = migrateLegacyProp(makeProp(A, { id: 'lamp1', prefabId: 'lamp', label: 'Lamp', text: 'glow', isLocked: true }), '0_0');
    expect(locked.accessRule).toBe('holder_only');
    expect(migratedPropIds([locked, town[0]!]).has('lamp1')).toBe(true);
  });

  test('live colliders skip moved footprints and add sliding extras', () => {
    const before = resolveCollisions(0, 8);
    const house = layoutOf('0_0').colliders.find((c) => c.type === 'box');
    expect(house).toBeTruthy();
    setLiveColliderProvider(() => ({
      skipFootprints: [{ x: house!.x, z: house!.z, r: 20 }],
      extras: [
        { type: 'circle', x: 0.4, z: 8, r: 0.8 },
        { type: 'box', x: 3, z: 8, hx: 0.6, hz: 0.6 },
      ],
    }));
    const pushed = resolveCollisions(0.4, 8, 0.4);
    expect(Math.hypot(pushed.x - 0.4, pushed.z - 8)).toBeGreaterThan(0.2);
    setLiveColliderProvider(() => ({ skipFootprints: [], extras: [] }));
    expect(resolveCollisions(0, 8)).toEqual(before);
  });

  test('haul runtime samples plaza, road, and grass and drops helpers who walk away', () => {
    expect(surfaceAt(0, 2)).toBe('plaza');
    expect(surfaceAt(0, 40)).toBe('road');
    expect(surfaceAt(18, 18)).toBe('grass');
    expect(slopeTanAt(1, 1, 1, 1)).toBe(0);
    expect(Number.isFinite(slopeTanAt(0, 0, 2, 0))).toBe(true);
    const artifact = generateSeedWorldArtifacts('0_0').find((a) => a.artifactId === 'world_0_0_bench_1')!;
    const session: HaulSession = {
      artifactId: artifact.artifactId, leaderId: A, helperIds: ['b'.repeat(64)],
      x: artifact.pos!.x, z: artifact.pos!.z, rot: 0, strain01: 0, speedMultiplier: 1, canMove: true, totalForce: 0, loadRatio: 0, massKg: 38, hungerDrainPerMin: 0,
    };
    const alone = evaluateSession(artifact, session, [
      { peerId: A, vitals: defaultVitals(1), x: artifact.pos!.x, z: artifact.pos!.z },
      { peerId: 'b'.repeat(64), vitals: defaultVitals(1), x: artifact.pos!.x + 40, z: artifact.pos!.z },
    ], artifact.pos!.x + 1, artifact.pos!.z);
    expect(alone.helperIds).toEqual(['b'.repeat(64)]);
    const approaching = evaluateSession(artifact, { ...session, helperIds: ['b'.repeat(64)] }, [
      { peerId: A, vitals: defaultVitals(1), x: artifact.pos!.x, z: artifact.pos!.z },
      { peerId: 'b'.repeat(64), vitals: defaultVitals(1), x: artifact.pos!.x + 40, z: artifact.pos!.z },
    ], artifact.pos!.x, artifact.pos!.z);
    expect(approaching.helperIds).toEqual(['b'.repeat(64)]);
    const arrived = evaluateSession(artifact, approaching, [
      { peerId: A, vitals: defaultVitals(1), x: artifact.pos!.x, z: artifact.pos!.z },
      { peerId: 'b'.repeat(64), vitals: defaultVitals(1), x: artifact.pos!.x, z: artifact.pos!.z },
    ], artifact.pos!.x, artifact.pos!.z);
    expect(arrived.engagedHelperIds).toEqual(['b'.repeat(64)]);
    const left = evaluateSession(artifact, arrived, [
      { peerId: A, vitals: defaultVitals(1), x: artifact.pos!.x, z: artifact.pos!.z },
      { peerId: 'b'.repeat(64), vitals: defaultVitals(1), x: artifact.pos!.x + 40, z: artifact.pos!.z },
    ], artifact.pos!.x, artifact.pos!.z);
    expect(left.helperIds).toEqual([]);
    const unseen = evaluateSession(artifact, { ...session, helperIds: ['c'.repeat(64)] }, [
      { peerId: A, vitals: defaultVitals(1), x: artifact.pos!.x, z: artifact.pos!.z },
    ], artifact.pos!.x, artifact.pos!.z);
    expect(unseen.helperIds).toEqual(['c'.repeat(64)]);
    const together = evaluateSession(artifact, { ...session, helperIds: ['b'.repeat(64)] }, [
      { peerId: A, vitals: defaultVitals(1), x: artifact.pos!.x, z: artifact.pos!.z },
      { peerId: 'b'.repeat(64), vitals: { ...defaultVitals(1), state: 'downed' }, x: artifact.pos!.x, z: artifact.pos!.z },
    ], artifact.pos!.x, artifact.pos!.z);
    expect(together.helperIds).toEqual([]);
  });

  test('friendly agents assist a straining haul and sometimes repair civic damage', () => {
    const far = decide(perception({
      ownerPeerId: A,
      activeHauls: [{ artifactId: 'piano', leaderId: 'b'.repeat(64), helperCount: 0, x: 4, z: 4, rot: 0, massKg: 260, totalForce: 120, loadRatio: 2.2, strain01: 1, canMove: false, speedMultiplier: 0, hungerDrainPerMin: 9, dist: 6 }],
    }), createMind(0), 20_000, () => 0);
    expect(far.actions.map((a) => a.type)).toEqual(['goto', 'assist_haul']);
    const near = decide(perception({
      ownerPeerId: A,
      activeHauls: [{ artifactId: 'piano', leaderId: 'b'.repeat(64), helperCount: 0, x: 1, z: 1, rot: 0, massKg: 260, totalForce: 120, loadRatio: 1.8, strain01: 0.8, canMove: true, speedMultiplier: 0.3, hungerDrainPerMin: 6, dist: 1 }],
    }), createMind(0), 20_000, () => 0);
    expect(near.actions[0]).toMatchObject({ type: 'assist_haul', artifactId: 'piano' });
    const repairFar = decide(perception({
      pack: ['timber'],
      artifacts: [{ artifactId: 'bench', name: 'Bench', stateText: 'Bench', accessRule: 'public', lastMutatedAt: 1, x: 3, z: 3, dist: 5, durabilityRatio: 0.4 }],
    }), createMind(0), 20_000, () => 0);
    expect(repairFar.actions.map((a) => a.type)).toEqual(['goto', 'repair_artifact']);
    const repairNear = decide(perception({
      pack: ['stone'],
      artifacts: [{ artifactId: 'bench', name: 'Bench', stateText: 'Bench', accessRule: 'public', lastMutatedAt: 1, x: 1, z: 1, dist: 1, durabilityRatio: 0.2 }],
    }), createMind(0), 20_000, () => 0);
    expect(repairNear.actions[0]).toMatchObject({ type: 'repair_artifact', itemId: 'stone' });
    const skipped = decide(perception({
      pack: ['timber'],
      artifacts: [{ artifactId: 'bench', name: 'Bench', stateText: 'Bench', accessRule: 'public', lastMutatedAt: 1, x: 1, z: 1, dist: 1, durabilityRatio: 0.2 }],
    }), createMind(0), 20_000, () => 0.9);
    expect(skipped.actions.some((a) => a.type === 'repair_artifact')).toBe(false);
  });

  test('legacy props appear as migrated artifacts in the chunk view', async () => {
    const signer = newSigner();
    const world = createYjsWorld({
      signer,
      onChange: () => {},
      links: () => [],
      send: () => {},
    });
    world.setWindow(['0_0']);
    await wait(40);
    const prop = makeProp(signer.peerId, { id: 'legacy-bench', prefabId: 'bench', pos: { x: 2, y: 0, z: 3 } });
    expect(world.placeProp(prop)).toBe(true);
    world.flushView();
    expect(world.view('0_0').artifacts.some((a) => a.artifactId === 'prop_legacy-bench')).toBe(true);
    await vi.waitFor(() => expect(world.view('0_0').artifacts.some((a) => a.artifactId === 'prop_legacy-bench')).toBe(true));
    world.close();
  });
});
