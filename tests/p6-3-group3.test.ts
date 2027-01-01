import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  actionVerbForResult,
  activityForArtifactVerb,
  activityForTool,
  composeArtifacts,
  createSigner,
  generateSecretKeyHex,
  isSemanticArtifact,
  toStateRecord,
  type SemanticArtifact,
} from '../packages/core/src/index';
import { createBody, standUpCandidates } from '../src/app/body';
import { cancelReviveHold, getReviveHoldProgress, isReviveHoldActive, startReviveHold } from '../src/app/reviveHold';
import { actors, createActor } from '../src/state/actors';
import { useTownStore } from '../src/state/useTownStore';
import { createBuilder } from '../src/app/builder';
import { createYjsWorld, type YjsWorld } from '../src/state/yjsWorld';
import { layoutOf, resolveCollisions } from '../src/world/layout';
import { cameraObstaclesForBuilding } from '../src/world/cameraObstacles';
import {
  CAMERA_PULL_IN_RATE,
  CAMERA_PULL_OUT_RATE,
  smoothThirdPersonCameraDist,
} from '../src/world/controls/cameraRig';
import {
  ARTIFACT_WEAR_COLORS,
  artifactLabelHeight,
  artifactShadowRule,
  labelHeightForPrefab,
  selectionRingFor,
  wearColorFor,
  wearTierFor,
} from '../src/world/artifactVisuals';
import { artifactToPlacedProp } from '../src/state/artifactProps';
import { noteOutcome } from '../packages/daemon/src/fleet/agentLoop';
import { resolveCircleVsOBB } from '../packages/core/src/protocol/collision';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const PEER = 'a'.repeat(64);
const worlds: YjsWorld[] = [];

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  actors.clear();
  useTownStore.setState({ nearby: null, nearbyId: null });
  while (worlds.length) await worlds.pop()!.close();
});

describe('P2-11 grounding activity verbs', () => {
  it('maps artifact_action verbs to their real activity and result verb', () => {
    expect(activityForTool('artifact_action', 'play_piano')).toBe('music');
    expect(activityForTool('artifact_action', 'shelf_insert')).toBe('reading');
    expect(activityForTool('artifact_action', 'toggle_lamp')).toBe('working');
    expect(activityForTool('artifact_action', 'bake_bread')).toBe('cooking');
    expect(activityForTool('artifact_action', 'mystery_verb')).toBe('working');
    expect(activityForTool('artifact_action')).toBe('working');
    expect(activityForArtifactVerb('gramophone_toggle')).toBe('music');
    expect(activityForTool('bake_bread')).toBe('cooking');
    expect(actionVerbForResult('artifact_action', 'play_piano')).toBe('play_piano');
    expect(actionVerbForResult('artifact_action', '')).toBe('artifact_action');
    expect(actionVerbForResult('say', 'x')).toBe('say');

    const mind: { lastActionResult?: string; activity?: { code: string; updatedAt: number }; now: () => number } = {
      lastActionResult: '', activity: undefined, now: () => 123,
    };
    noteOutcome(mind as never, 'artifact_action', { artifactId: 'lamp-1', action: 'toggle_lamp' }, { ok: true } as never);
    expect(mind.lastActionResult).toContain('toggle_lamp');
    expect(mind.lastActionResult).not.toContain('artifact_action');
    expect(mind.activity).toEqual({ code: 'working', updatedAt: 123 });
    noteOutcome(mind as never, 'artifact_action', { artifactId: 'piano-1', action: 'play_piano' }, { ok: true } as never);
    expect(mind.activity).toEqual({ code: 'music', updatedAt: 123 });
    expect(read('src/agent/agentController.ts')).toContain('action.type === \'artifact_action\' ? action.action : action.type');
  });
});

describe('P2-15 safe indoor stand-up', () => {
  it('tests back, left, right, front in order', () => {
    const p = { x: 10, z: 20 };
    const spots = standUpCandidates(p, 0, 0.7);
    expect(spots[0]!.x).toBeCloseTo(10);
    expect(spots[0]!.z).toBeCloseTo(19.3);
    expect(spots[1]!.x).toBeCloseTo(9.3);
    expect(spots[2]!.x).toBeCloseTo(10.7);
    expect(spots[3]!.z).toBeCloseTo(20.7);
  });

  it('chooses a collision-free spot for every indoor stool seat', () => {
    let checked = 0;
    for (const seat of layoutOf('0_0').seats) {
      actors.clear();
      const self = createActor({
        id: `${PEER}:self`, ownerPeerId: PEER as never, kind: 'human', name: 'Me', avatarSeed: 1,
        pos: { x: seat.x, y: 0, z: seat.z },
      }, true);
      actors.set(self.id, self);
      const body = createBody(self);
      body.sitOn({ x: seat.x, z: seat.z, rotY: seat.rotY });
      body.rise();
      const resolved = resolveCollisions(self.pos.x, self.pos.z, 0.45, self.pos.y);
      expect(Math.hypot(resolved.x - self.pos.x, resolved.z - self.pos.z)).toBeLessThan(0.002);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe('P2-16 dual-pane container UI wiring', () => {
  it('routes nearby/3D interaction to the modal and guards overlay state', () => {
    const interact = read('src/app/interact.ts');
    expect(interact).toContain('containerModalId: nearbyId');
    expect(interact).not.toContain("town.containerWithdraw(nearbyId ?? '', 0)");
    const mouse = read('src/world/controls/lockedMouse.ts');
    expect(mouse).toContain('containerModalId: action.containerId');
    const modal = read('src/ui/ContainerModal.tsx');
    expect(modal).toContain('town.containerDeposit(container.id, idx)');
    expect(modal).toContain('town.containerWithdraw(container.id, idx)');
    expect(modal).toContain('container-backpack-grid');
    expect(modal).toContain('container-storage-grid');
    expect(read('src/ui/HudOverlay.tsx')).toContain('<ContainerModal />');
    expect(read('src/state/cameraMode.ts')).toContain('containerModalId');
    expect(read('src/world/controls/freePointer.ts')).toContain('containerModalId');
    expect(read('src/ui/ChatPanel.tsx')).toContain('containerModalId');
  });
});

describe('P2-17 view controls setting', () => {
  it('wantsLock honors the mc vs drag preference', () => {
    const src = read('src/world/controls/freePointer.ts');
    const block = src.slice(src.indexOf('const wantsLock ='), src.indexOf('const stopMine ='));
    expect(block).toContain('controls === \'mc\'');
    expect(block).toContain('usesPointerLock(cameraMode)');
  });
});

describe('P2-18 single revive hold timer', () => {
  it('prevents stacked presses, cancels on release/target change, and completes once after 1.5s', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const reviveNearest = vi.fn(() => null);
    const town = { reviveNearest } as never;
    useTownStore.setState({ nearby: 'revive', nearbyId: 'downed-a' });
    startReviveHold(town);
    startReviveHold(town);
    expect(isReviveHoldActive()).toBe(true);
    await vi.advanceTimersByTimeAsync(750);
    expect(getReviveHoldProgress()).toBeCloseTo(0.5, 1);
    cancelReviveHold();
    expect(getReviveHoldProgress()).toBe(0);
    expect(isReviveHoldActive()).toBe(false);
    await vi.advanceTimersByTimeAsync(1200);
    expect(reviveNearest).not.toHaveBeenCalled();

    startReviveHold(town);
    await vi.advanceTimersByTimeAsync(200);
    useTownStore.setState({ nearbyId: 'downed-b' });
    await vi.advanceTimersByTimeAsync(100);
    expect(isReviveHoldActive()).toBe(false);
    expect(reviveNearest).not.toHaveBeenCalled();

    useTownStore.setState({ nearby: 'revive', nearbyId: 'downed-b' });
    startReviveHold(town);
    await vi.advanceTimersByTimeAsync(1480);
    expect(reviveNearest).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(40);
    expect(reviveNearest).toHaveBeenCalledTimes(1);
    expect(getReviveHoldProgress()).toBe(0);
    expect(read('src/app/interact.ts')).toContain('startReviveHold(town)');
    expect(read('src/app/interact.ts')).not.toContain('setInterval');
    expect(read('src/ui/PlayOverlay.tsx')).toContain('useSyncExternalStore(subscribeReviveHold');
    expect(read('src/ui/PlayOverlay.tsx')).not.toContain('const startRevive =');
    expect(read('src/ui/PlayOverlay.tsx')).not.toContain('Date.now() - started) / 1500');
  });
});

describe('P2-19 enterable-building camera occlusion and damping', () => {
  it('uses wall slabs for walk-in rooms and full OBB for solid buildings', () => {
    const house = cameraObstaclesForBuilding({ buildingKind: 'house' }, 0, 0, 0, 3, 2.5, 4.5);
    expect(house).toHaveLength(5);
    const library = cameraObstaclesForBuilding({ buildingKind: 'library' }, 10, 10, 0.5, 6, 4.5, 4.5);
    expect(library).toHaveLength(5);
    expect(library[0]!.rot).toBe(0.5);
    expect(cameraObstaclesForBuilding({ buildingKind: 'town_hall' }, 0, 0, 0, 5, 4, 4.5)).toHaveLength(1);
    expect(cameraObstaclesForBuilding({ buildingKind: 'cafe' }, 0, 0, 0, 5, 4, 4.5)).toHaveLength(1);
    // Doorway center is clear of every wall slab.
    const doorX = 0;
    const doorZ = 2.5;
    expect(house.some((box) => resolveCircleVsOBB(doorX, doorZ, 0.05, box.x, box.z, box.hx, box.hz, box.rot).hit)).toBe(false);
  });

  it('pulls in faster than it releases with exponential damping', () => {
    expect(CAMERA_PULL_IN_RATE).toBeGreaterThan(CAMERA_PULL_OUT_RATE);
    const pulled = smoothThirdPersonCameraDist(4.2, 1.0, 0.1);
    const released = smoothThirdPersonCameraDist(1.0, 4.2, 0.1);
    const pullProgress = (4.2 - pulled) / (4.2 - 1.0);
    const releaseProgress = (released - 1.0) / (4.2 - 1.0);
    expect(pullProgress).toBeGreaterThan(releaseProgress);
    expect(smoothThirdPersonCameraDist(Number.NaN, 3, 0.1)).toBe(3);
    const pc = read('src/world/PlayerController.tsx');
    expect(pc).toContain('cameraObstaclesForBuilding');
    const rig = read('src/world/controls/cameraRig.ts');
    expect(rig).toContain('smoothThirdPersonCameraDist(smoothedDist, targetDist, dt)');
  });
});

describe('P2-20 colorHex validation and build pipeline', () => {
  const base = (over: Partial<SemanticArtifact> = {}): SemanticArtifact => ({
    artifactId: 'prop_color_1', name: 'Bench', parentKind: 'chunk_ground', parentId: '1_0',
    pos: { x: 50, y: 0, z: 10 }, propKind: 'bench', rot: 0, creatorPeerId: PEER, holderPeerId: PEER,
    stateText: 'Bench', accessRule: 'public', portable: false, createdAt: 10, lastMutatedAt: 10,
    lastWitnessedAt: 10, recentWitnesses: [], historyTail: [], ...over,
  });

  it('accepts only #rrggbb and preserves the tint through state records and projection', () => {
    expect(isSemanticArtifact(base({ colorHex: '#12abEF' }))).toBe(true);
    expect(isSemanticArtifact(base({ colorHex: 'red' }))).toBe(false);
    expect(isSemanticArtifact(base({ colorHex: '#12345' }))).toBe(false);
    expect(isSemanticArtifact(base({ colorHex: '#12345678' }))).toBe(false);
    const signer = createSigner(generateSecretKeyHex());
    const art = base({ colorHex: '#123456', creatorPeerId: signer.peerId, holderPeerId: signer.peerId });
    const rec = toStateRecord({ ...art, colorHex: '#abcdef', lastMutatedAt: 20 }, signer.peerId);
    const composed = composeArtifacts([{ ...art, id: art.artifactId }], [rec]);
    expect(composed[0]!.colorHex).toBe('#abcdef');
    expect(artifactToPlacedProp(composed[0]!)!.colorHex).toBe('#abcdef');
  });

  it('builds a colored prefab through builder and reflects it in the ghost source', async () => {
    const signer = createSigner(generateSecretKeyHex());
    const world = createYjsWorld({ signer, links: () => [], send: () => {}, onChange: () => {}, roomId: `p63-color-${Date.now()}-${Math.random()}` });
    worlds.push(world);
    world.setWindow(['1_0']);
    world.flushView();
    const builder = createBuilder(world, signer.peerId, { isLighthouse: () => false, isBuiltOver: () => false });
    const actor = { id: `${signer.peerId}:tester`, name: 'Tester', pos: { x: 0, y: 0, z: 0 } } as never;
    let spot: { x: number; z: number } | null = null;
    for (let x = 36; x <= 88 && !spot; x += 1.5) {
      for (let z = 4; z <= 28 && !spot; z += 1.5) {
        (actor as { pos: { x: number; y: number; z: number } }).pos = { x, y: 0, z };
        if (builder.check(actor, 'bench', x, z) === 'ok') spot = { x, z };
      }
    }
    expect(spot).not.toBeNull();
    (actor as { pos: { x: number; y: number; z: number } }).pos = { x: spot!.x, y: 0, z: spot!.z };
    expect(builder.place(actor, { prefabId: 'bench', colorHex: '#c8553d', rotY: 0 }, spot!.x, spot!.z)).toBeNull();
    world.flushView();
    const built = world.view('1_0').artifacts.find((a) => a.creatorPeerId === signer.peerId && a.propKind === 'bench')!;
    expect(built.colorHex).toBe('#c8553d');
    expect(artifactToPlacedProp(built)!.colorHex).toBe('#c8553d');
    expect(read('src/world/ArtifactPropsLayer.tsx')).toContain('buildPrefab(tool, buildColor)');
    expect(read('src/world/ArtifactPropsLayer.tsx')).toContain('artifactToPlacedProp');
    expect(read('src/ui/BuildToolbar.tsx')).toContain('buildColor: c');
  });
});

describe('P3-3 unified artifact visuals', () => {
  it('shares wear colors, selection rings, label anchor and shadow rules', () => {
    expect(wearTierFor(100, 100)).toBe(0);
    expect(wearTierFor(69, 100)).toBe(1);
    expect(wearTierFor(35, 100)).toBe(1);
    expect(wearTierFor(34, 100)).toBe(2);
    expect(wearColorFor(0)).toBe(ARTIFACT_WEAR_COLORS[0]);
    expect(wearColorFor(2)).toBe(ARTIFACT_WEAR_COLORS[2]);
    expect(selectionRingFor(1, false, false)).toBeNull();
    expect(selectionRingFor(1, true, false)).toMatchObject({ color: '#ffd26a', opacity: 0.85 });
    expect(selectionRingFor(1, false, true)).toMatchObject({ color: '#fff8e8', opacity: 0.6 });
    expect(selectionRingFor(0.01, true, false)!.innerRadius).toBeGreaterThanOrEqual(0.2);
    const art = {
      artifactId: 'sign', name: 'Sign', propKind: 'signpost', parentKind: 'chunk_ground', parentId: '0_0',
      pos: { x: 0, y: 0, z: 0 }, creatorPeerId: PEER, holderPeerId: PEER, stateText: '', accessRule: 'public',
      portable: false, createdAt: 0, lastMutatedAt: 0, lastWitnessedAt: 0, recentWitnesses: [], historyTail: [],
    } as SemanticArtifact;
    expect(artifactLabelHeight(art)).toBeCloseTo(2.15);
    expect(labelHeightForPrefab('signpost')).toBeCloseTo(2.15);
    expect(labelHeightForPrefab('unknown')).toBe(1.9);
    expect(artifactShadowRule({ propKind: 'fence' })).toEqual({ castShadow: false, receiveShadow: true });
    expect(artifactShadowRule({ propKind: 'bench', relic: { id: 'r' } as never })).toEqual({ castShadow: false, receiveShadow: true });
    expect(artifactShadowRule({ propKind: 'bench' })).toEqual({ castShadow: true, receiveShadow: true });
    const buildings = read('src/world/BuildingsLayer.tsx');
    const propsLayer = read('src/world/ArtifactPropsLayer.tsx');
    const artifacts = read('src/world/ArtifactsLayer.tsx');
    for (const src of [buildings, propsLayer, artifacts]) {
      expect(src).toContain('./artifactVisuals');
      expect(src).toContain('SelectionRing');
    }
    expect(buildings).toContain('wearTierFor');
    expect(propsLayer).toContain('wearTierFor');
    expect(artifacts).toContain('wearTierForArtifact');
    expect(propsLayer).toContain('labelHeightForPrefab');
    expect(artifacts).toContain('artifactLabelHeight');
    expect(artifacts).toContain('artifactShadowRule');
    expect(propsLayer).toContain('HauledPrefabMesh');
    expect(propsLayer).toContain('haulingSet.has(artifact.artifactId)');
    expect(read('src/world/haulAnimator.tsx')).toContain('liftM');
  });
});
