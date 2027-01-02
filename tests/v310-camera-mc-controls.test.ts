import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addSlotToInventory,
  emptyInventory,
} from '../packages/core/src/protocol/items';
import { computeCid, type MediaRelicMeta } from '../packages/core/src/protocol/mediaRelic';
import {
  CAMERA_MODE_KEY,
  isCameraMode,
  isMcCameraMode,
  loadCameraMode,
  nextCameraMode,
  saveCameraMode,
  shouldReleasePointerLock,
  viewPatchForCameraMode,
  type PointerLockGuardState,
} from '../src/state/cameraMode';
import { chunkDbName, chunkDbPrefix, sanitizeRoomId } from '../src/state/coldStore';
import { cycleHotbarSlot } from '../src/state/ux';
import { createYjsWorld, wipeLocalWorld } from '../src/state/yjsWorld';
import { computeThirdPersonCameraDist, TP_PITCH_MAX, TP_PITCH_MIN, clampPitch } from '../src/world/controls/cameraRig';
import { decideMcLmbAction, decideMcRmbAction } from '../src/world/controls/mouseControls';
import {
  createWheelHotbarController,
  isScrollableOrModalTarget,
  normalizeWheelDelta,
} from '../src/world/controls/wheelHotbar';
import { resolveCrosshairTarget } from '../src/world/crosshairTarget';
import type { SemanticArtifact } from '../src/types/protocol';
import { newSigner, wait } from './helpers';

const baseLockState = (over: Partial<PointerLockGuardState> = {}): PointerLockGuardState => ({
  cameraMode: '3d',
  panel: 'none',
  isPoseMenuOpen: false,
  isChatSheetOpen: false,
  isCraftOpen: false,
  isBuilding: false,
  isChronicleOpen: false,
  isArchiveMintOpen: false,
  inspectedArtifactId: null,
  inspectedRelicId: null,
  inspectedId: null,
  mediaStationId: null,
  stationModalId: null,
  postcard: null,
  ...over,
});

const makeArt = (over: Partial<SemanticArtifact> = {}): SemanticArtifact => ({
  artifactId: 'art_1',
  name: 'Bench',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 0, y: 0, z: -2.5 },
  creatorPeerId: '0'.repeat(64),
  holderPeerId: '0'.repeat(64),
  stateText: '',
  accessRule: 'public',
  portable: false,
  createdAt: 0,
  lastMutatedAt: 0,
  lastWitnessedAt: 0,
  recentWitnesses: [],
  historyTail: [],
  ...over,
});

describe('v3.10 unified 4-preset camera mode & pointer-lock safety', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('cycles 2.5d -> 3d -> 1p -> overview -> 2.5d and maps legacy fields cleanly', () => {
    expect(nextCameraMode('2.5d')).toBe('3d');
    expect(nextCameraMode('3d')).toBe('1p');
    expect(nextCameraMode('1p')).toBe('overview');
    expect(nextCameraMode('overview')).toBe('2.5d');

    expect(viewPatchForCameraMode('2.5d')).toEqual({ cameraMode: '2.5d', viewMode: 'iso25d', isFirstPerson: false });
    expect(viewPatchForCameraMode('3d')).toEqual({ cameraMode: '3d', viewMode: 'visitor', isFirstPerson: false });
    expect(viewPatchForCameraMode('1p')).toEqual({ cameraMode: '1p', viewMode: 'visitor', isFirstPerson: true });
    expect(viewPatchForCameraMode('overview')).toEqual({ cameraMode: 'overview', viewMode: 'observer', isFirstPerson: false });

    expect(isMcCameraMode('2.5d')).toBe(false);
    expect(isMcCameraMode('3d')).toBe(true);
    expect(isMcCameraMode('1p')).toBe(true);
    expect(isMcCameraMode('overview')).toBe(false);

    expect(isCameraMode('1p')).toBe(true);
    expect(isCameraMode('invalid')).toBe(false);
    expect(loadCameraMode()).toBe('2.5d');
    saveCameraMode('1p');
    expect(store.get(CAMERA_MODE_KEY)).toBe('1p');
    expect(loadCameraMode()).toBe('1p');
  });

  it('releases pointer lock whenever switching to 2.5d or opening any modal/drawer/chat/build bar', () => {
    const prev = baseLockState({ cameraMode: '3d' });
    expect(shouldReleasePointerLock(prev, prev)).toBe(false);
    expect(shouldReleasePointerLock(baseLockState({ cameraMode: '2.5d' }), prev)).toBe(true);
    expect(shouldReleasePointerLock(baseLockState({ cameraMode: 'overview' }), prev)).toBe(false);
    expect(shouldReleasePointerLock(baseLockState({ panel: 'settings' }), prev)).toBe(true);
    expect(shouldReleasePointerLock(baseLockState({ isPoseMenuOpen: true }), prev)).toBe(true);
    expect(shouldReleasePointerLock(baseLockState({ isChatSheetOpen: true }), prev)).toBe(true);
    expect(shouldReleasePointerLock(baseLockState({ isCraftOpen: true }), prev)).toBe(true);
    // P1-12: 3D/1P build mode keeps pointer lock (the material bar takes wheel/digits; Alt releases temporarily).
    expect(shouldReleasePointerLock(baseLockState({ isBuilding: true }), prev)).toBe(false);
    expect(shouldReleasePointerLock(baseLockState({ isChronicleOpen: true }), prev)).toBe(true);
    expect(shouldReleasePointerLock(baseLockState({ isArchiveMintOpen: true }), prev)).toBe(true);
    expect(shouldReleasePointerLock(baseLockState({ inspectedArtifactId: 'a1' }), prev)).toBe(true);
    expect(shouldReleasePointerLock(baseLockState({ inspectedRelicId: 'r1' }), prev)).toBe(true);
    expect(shouldReleasePointerLock(baseLockState({ inspectedId: 'u1' }), prev)).toBe(true);
    expect(shouldReleasePointerLock(baseLockState({ mediaStationId: 'm1' }), prev)).toBe(true);
    expect(shouldReleasePointerLock(baseLockState({ stationModalId: 's1' }), prev)).toBe(true);
    expect(shouldReleasePointerLock(baseLockState({ postcard: {} }), prev)).toBe(true);
  });

  it('clamps 3D pitch to [-25°, +68°] and pulls camera inward against solid building OBBs', () => {
    expect(clampPitch(-10, { isFirstPerson: false, isLocked: true })).toBeCloseTo(TP_PITCH_MIN);
    expect(clampPitch(10, { isFirstPerson: false, isLocked: true })).toBeCloseTo(TP_PITCH_MAX);
    expect(clampPitch(0, { isFirstPerson: false, isLocked: false })).toBeCloseTo(0);

    // Wall sitting at z = 3.0 behind player at (0, 1.55, 0) looking toward -Z (camera toward +Z)
    const wall = { x: 0, z: 3.0, hx: 3, hz: 0.5, rot: 0, height: 5 };
    const pulled = computeThirdPersonCameraDist({ x: 0, y: 1.55, z: 0 }, { x: 0, y: 0, z: 1 }, 4.2, [wall]);
    expect(pulled).toBeLessThan(2.5);
    expect(pulled).toBeGreaterThanOrEqual(0.75);

    // Rotated 45° building wall
    const rotWall = { x: 2.1, z: 2.1, hx: 3, hz: 0.6, rot: Math.PI / 4, height: 4 };
    const pulledRot = computeThirdPersonCameraDist({ x: 0, y: 1.55, z: 0 }, { x: 0.707, y: 0, z: 0.707 }, 4.2, [rotWall]);
    expect(pulledRot).toBeLessThan(3.0);

    // Low wall below camera line does not pull camera in
    const lowWall = { x: 0, z: 3.0, hx: 3, hz: 0.5, rot: 0, height: 0.5 };
    expect(computeThirdPersonCameraDist({ x: 0, y: 1.55, z: 0 }, { x: 0, y: 0, z: 1 }, 4.2, [lowWall])).toBe(4.2);

    // No obstacle keeps full desired distance
    expect(computeThirdPersonCameraDist({ x: 0, y: 1.55, z: 0 }, { x: 0, y: 0, z: 1 }, 4.2, [])).toBe(4.2);
  });
});

describe('v3.10 dedicated wheel hotbar controller', () => {
  it('accumulates small trackpad deltas, debounces cooldown, wraps 0..7, isolates UI & Alt+Wheel', () => {
    let slot = 0;
    const ctrl = createWheelHotbarController({
      threshold: 45,
      cooldownMs: 60,
      isBlocked: (t) => !!(t && (t as { modal?: boolean }).modal),
      onStep: (step) => { slot = cycleHotbarSlot(slot, step, 8); },
    });

    // Small trackpad deltas (< 45) must NOT jump early
    expect(ctrl.handle({ deltaY: 20 }, 100)).toBe('ignored');
    expect(ctrl.handle({ deltaY: 18 }, 110)).toBe('ignored');
    expect(slot).toBe(0);
    // Crossing threshold advances once
    expect(ctrl.handle({ deltaY: 12 }, 120)).toBe('hotbar');
    expect(slot).toBe(1);
    // Cooldown rejects rapid repeat
    expect(ctrl.handle({ deltaY: 100 }, 140)).toBe('ignored');
    expect(slot).toBe(1);
    // After cooldown, wrap back 1 -> 0 -> 7
    expect(ctrl.handle({ deltaY: -60 }, 200)).toBe('hotbar');
    expect(slot).toBe(0);
    expect(ctrl.handle({ deltaY: -60 }, 280)).toBe('hotbar');
    expect(slot).toBe(7);
    // Wrap forward 7 -> 0
    expect(ctrl.handle({ deltaY: 2, deltaMode: 1 }, 360)).toBe('hotbar');
    expect(slot).toBe(0);
    // Reversing direction clears old accumulator
    expect(ctrl.handle({ deltaY: 30 }, 450)).toBe('ignored');
    expect(ctrl.handle({ deltaY: -30 }, 460)).toBe('ignored');
    expect(slot).toBe(0);
    // Alt+Wheel returns alt_zoom without changing slot
    expect(ctrl.handle({ deltaY: 120, altKey: true }, 550)).toBe('alt_zoom');
    expect(slot).toBe(0);
    // Ctrl+Wheel is ignored
    expect(ctrl.handle({ deltaY: 120, ctrlKey: true }, 650)).toBe('ignored');
    // Modal / scrollable element target is ignored
    expect(ctrl.handle({ deltaY: 120, target: { modal: true } as unknown as EventTarget }, 750)).toBe('ignored');

    expect(normalizeWheelDelta(1, 1)).toBe(32);
    expect(normalizeWheelDelta(1, 2)).toBe(800);
    expect(normalizeWheelDelta(0, 0)).toBe(0);
    ctrl.reset();

    expect(isScrollableOrModalTarget({ closest: (s: string) => s.includes('dialog') } as unknown as EventTarget)).toBe(true);
    expect(isScrollableOrModalTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isScrollableOrModalTarget({ tagName: 'CANVAS' } as unknown as EventTarget)).toBe(false);
  });
});

describe('v3.10 crosshair raycasting & MC LMB/RMB bindings', () => {
  it('hits slim lamps with aim assist and prioritizes closest target within reach', () => {
    // Unified reach (P1.4 / audit #5): crosshair artifacts are gated by `interactionRadius ?? 2.8m`,
    // identical to validateWorldCommand, so the slim-lamp aim-assist fixture stays inside 2.8m.
    const lamp = makeArt({ artifactId: 'lamp_1', propKind: 'lamp', pos: { x: 0.2, y: 0, z: -2.6 } });
    const farArt = makeArt({ artifactId: 'far_1', propKind: 'bench', pos: { x: 0, y: 0, z: -9 } });
    const hit = resolveCrosshairTarget({
      ray: { origin: { x: 0, y: 1.5, z: 0 }, direction: { x: 0, y: 0, z: -1 } },
      playerPos: { x: 0, y: 0, z: 0 },
      artifacts: [lamp, farArt],
      actors: [{ id: 'self', name: 'Me', pos: { x: 0, y: 0, z: -0.5 } }],
      crops: [],
      animals: [],
      selfActorId: 'self',
    });
    expect(hit?.kind).toBe('artifact');
    expect(hit?.id).toBe('lamp_1');
  });

  it('guards LMB against hitting hauled objects and maps LMB/RMB actions accurately', async () => {
    const bytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0]);
    const cid = await computeCid(bytes);
    const relic: MediaRelicMeta = {
      id: 'rel_book',
      chunkKey: '0_0',
      x: 0,
      z: 0,
      title: 'Guide',
      kind: 'text',
      form: 'book',
      ext: '.md',
      cid,
      byteLength: bytes.byteLength,
      authorId: '1'.repeat(64),
      authorName: 'Alice',
      createdAt: 1,
      lastTouchedAt: 1,
    };
    const gram = makeArt({ artifactId: 'sv_0_0_gramophone', catalogId: 'gramophone' });
    const bench = makeArt({ artifactId: 'bench_1', propKind: 'bench' });
    const lamp = makeArt({ artifactId: 'lamp_1', propKind: 'lamp' });
    const fountain = makeArt({ artifactId: 'fountain_1', propKind: 'fountain' });
    const piano = makeArt({ artifactId: 'piano_1', catalogId: 'upright_piano' });
    const emptyInv = emptyInventory(8);

    // LMB blocked while leading a haul!
    expect(decideMcLmbAction({ leadingHaulId: 'bench_1', target: { kind: 'artifact', id: 'bench_1', artifact: bench, dist: 1.2 } }))
      .toEqual({ type: 'noop_hauling' });
    expect(decideMcLmbAction({ leadingHaulId: null, target: { kind: 'artifact', id: 'bench_1', artifact: bench, dist: 1.2 } }))
      .toEqual({ type: 'damage_artifact', artifactId: 'bench_1' });
    expect(decideMcLmbAction({ leadingHaulId: null, target: null })).toEqual({ type: 'swing_air' });

    // RMB actions
    expect(decideMcRmbAction({ leadingHaulId: 'bench_1', isSeated: false, target: null, inventory: emptyInv, hp: 100, hunger: 100, canPlant: false, playerPos: { x: 0, z: 0 } }))
      .toEqual({ type: 'finish_haul', artifactId: 'bench_1' });
    expect(decideMcRmbAction({ leadingHaulId: null, isSeated: true, target: null, inventory: emptyInv, hp: 100, hunger: 100, canPlant: false, playerPos: { x: 0, z: 0 } }))
      .toEqual({ type: 'rise_seat' });
    expect(decideMcRmbAction({ leadingHaulId: null, isSeated: false, target: { kind: 'artifact', id: gram.artifactId, artifact: gram, dist: 1.4 }, inventory: emptyInv, hp: 100, hunger: 100, canPlant: true, playerPos: { x: 0, z: 0 } }))
      .toEqual({ type: 'gramophone', artifactId: gram.artifactId });
    expect(decideMcRmbAction({ leadingHaulId: null, isSeated: false, target: { kind: 'artifact', id: bench.artifactId, artifact: bench, dist: 1.4 }, inventory: emptyInv, hp: 100, hunger: 100, canPlant: true, playerPos: { x: 0, z: 0 } }))
      .toEqual({ type: 'sit', at: bench.pos });
    expect(decideMcRmbAction({ leadingHaulId: null, isSeated: false, target: { kind: 'artifact', id: lamp.artifactId, artifact: lamp, dist: 1.4 }, inventory: emptyInv, hp: 100, hunger: 100, canPlant: true, playerPos: { x: 0, z: 0 } }))
      .toEqual({ type: 'toggle_lamp', artifactId: lamp.artifactId });
    expect(decideMcRmbAction({ leadingHaulId: null, isSeated: false, target: { kind: 'artifact', id: fountain.artifactId, artifact: fountain, dist: 1.4 }, inventory: emptyInv, hp: 100, hunger: 100, canPlant: true, playerPos: { x: 0, z: 0 } }))
      .toEqual({ type: 'wish_fountain', artifactId: fountain.artifactId });
    expect(decideMcRmbAction({ leadingHaulId: null, isSeated: false, target: { kind: 'artifact', id: piano.artifactId, artifact: piano, dist: 1.4 }, inventory: emptyInv, hp: 100, hunger: 100, canPlant: true, playerPos: { x: 0, z: 0 } }))
      .toEqual({ type: 'inspect_artifact', artifactId: piano.artifactId });

    // Holding berry while hungry consumes it
    const berryInv = addSlotToInventory(emptyInv, { kind: 'item', itemId: 'berry', qty: 3 }).inventory;
    expect(decideMcRmbAction({ leadingHaulId: null, isSeated: false, target: null, inventory: berryInv, hp: 100, hunger: 60, canPlant: false, playerPos: { x: 0, z: 0 } }))
      .toEqual({ type: 'consume_held' });

    // Holding book_relic opens RelicModal directly
    const bookInv = addSlotToInventory(emptyInv, { kind: 'item', itemId: 'book_relic', qty: 1, relic }).inventory;
    expect(decideMcRmbAction({ leadingHaulId: null, isSeated: false, target: null, inventory: bookInv, hp: 100, hunger: 100, canPlant: false, playerPos: { x: 0, z: 0 } }))
      .toEqual({ type: 'open_held_relic', relicId: relic.id });
  });
});

describe('v3.10 room-scoped chunk IndexedDB persistence', () => {
  it('preserves default DB name and namespaces custom rooms cleanly', async () => {
    expect(sanitizeRoomId(undefined)).toBeNull();
    expect(sanitizeRoomId('')).toBeNull();
    expect(sanitizeRoomId('main')).toBeNull();
    expect(sanitizeRoomId('default')).toBeNull();
    expect(sanitizeRoomId('town')).toBeNull();
    expect(sanitizeRoomId('qa-lab')).toBe('qa-lab');
    expect(sanitizeRoomId('bad room/name!')).toBeNull();
    expect(sanitizeRoomId('a'.repeat(80))).toBeNull();

    expect(chunkDbPrefix(undefined)).toBe('town-v2-chunk-');
    expect(chunkDbPrefix('main')).toBe('town-v2-chunk-');
    expect(chunkDbPrefix('default')).toBe('town-v2-chunk-');
    expect(chunkDbPrefix('town')).toBe('town-v2-chunk-');
    expect(chunkDbName('0_0')).toBe('town-v2-chunk-0_0');
    expect(chunkDbName('0_0', 'town')).toBe('town-v2-chunk-0_0');
    expect(chunkDbName('0_0', 'qa-lab')).toBe('town-v2-room-qa-lab-chunk-0_0');

    const sA = newSigner();
    const sB = newSigner();
    const wA = createYjsWorld({ signer: sA, roomId: 'room-alpha', links: () => [], send: () => {}, onChange: () => {} });
    const wB = createYjsWorld({ signer: sB, roomId: 'room-beta', links: () => [], send: () => {}, onChange: () => {} });
    wA.setWindow(['0_0']);
    wB.setWindow(['0_0']);
    await wait(60);
    const seededArtifact = (signer: typeof sA, artifactId: string) => ({
      artifactId, name: 'Bench', parentKind: 'chunk_ground' as const, parentId: '0_0' as const, pos: { x: 20, y: 0, z: 20 },
      creatorPeerId: signer.peerId, holderPeerId: signer.peerId, stateText: 'Bench', accessRule: 'public' as const, portable: false,
      createdAt: 10, lastMutatedAt: 10, lastWitnessedAt: 10, recentWitnesses: [], historyTail: [], propKind: 'bench', rot: 0,
    });
    expect(wA.putArtifact('0_0', seededArtifact(sA, 'prop_alpha'))).toBe(true);
    expect(wB.putArtifact('0_0', seededArtifact(sB, 'prop_beta'))).toBe(true);
    await wait(60);
    const dbs = (await indexedDB.databases()).map((d) => d.name ?? '');
    expect(dbs).toContain('town-v2-room-room-alpha-chunk-0_0');
    expect(dbs).toContain('town-v2-room-room-beta-chunk-0_0');
    wA.close();
    wB.close();
    await wait(40);
    await wipeLocalWorld('room-alpha');
    const afterWipeA = (await indexedDB.databases()).map((d) => d.name ?? '');
    expect(afterWipeA).not.toContain('town-v2-room-room-alpha-chunk-0_0');
    expect(afterWipeA).not.toContain('town-v1-room-room-alpha-chunk-0_0');
    expect(afterWipeA).toContain('town-v2-room-room-beta-chunk-0_0');
    await wipeLocalWorld('room-beta');
  });
});
