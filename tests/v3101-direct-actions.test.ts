import { describe, expect, it } from 'vitest';
import { addSlotToInventory, emptyInventory } from '../packages/core/src/protocol/items';
import {
  isMcCameraMode,
  shouldReleasePointerLock,
  usesPointerLock,
  type PointerLockGuardState,
} from '../src/state/cameraMode';
import type { HaulSession } from '../src/app/haulRuntime';
import type { SemanticArtifact } from '../src/types/protocol';
import { decideMcLmbAction, decideMcRmbAction } from '../src/world/controls/mouseControls';
import {
  clampOverviewAltitude,
  clampOverviewPitch,
  createDismantleConfirmGuard,
  decideArtifactStageKey,
  decideHaulKeyAction,
  findAnyRepairMaterial,
  findHeldRepairMaterial,
  formatDirectArtifactHint,
  isArtifactStageInputElement,
  OVERVIEW_Y_MAX,
  OVERVIEW_Y_MIN,
  resolveActiveTargetArtifact,
} from '../src/world/directActions';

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
  artifactId: 'art_bench',
  name: 'Wooden Bench',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 0, y: 0, z: -2.0 },
  creatorPeerId: 'owner_peer',
  holderPeerId: 'owner_peer',
  stateText: '',
  accessRule: 'public',
  portable: false,
  createdAt: 0,
  lastMutatedAt: 0,
  lastWitnessedAt: 0,
  recentWitnesses: [],
  historyTail: [],
  physics: {
    massKg: 42,
    hardness: 2,
    durability: 100,
    maxDurability: 100,
    footprintRadiusM: 0.9,
  },
  ...over,
});

const makeHaul = (over: Partial<HaulSession> = {}): HaulSession => ({
  artifactId: 'art_bench',
  leaderId: 'peer_other',
  helperIds: [],
  x: 0,
  z: -2.0,
  rot: 0,
  canMove: true,
  strain01: 0,
  speedMultiplier: 1,
  totalForce: 50,
  loadRatio: 0.5,
  massKg: 42,
  hungerDrainPerMin: 1,
  ...over,
});

describe('v3.10.1 cursor boundary & spectator overview', () => {
  it('enables pointer lock in 3d, 1p, and overview; releases only on 2.5d or modals', () => {
    expect(usesPointerLock('2.5d')).toBe(false);
    expect(usesPointerLock('3d')).toBe(true);
    expect(usesPointerLock('1p')).toBe(true);
    expect(usesPointerLock('overview')).toBe(true);

    expect(isMcCameraMode('overview')).toBe(false);

    const inOverview = baseLockState({ cameraMode: 'overview' });
    expect(shouldReleasePointerLock(inOverview, inOverview)).toBe(false);
    expect(shouldReleasePointerLock(baseLockState({ cameraMode: '2.5d' }), inOverview)).toBe(true);
    expect(shouldReleasePointerLock(baseLockState({ cameraMode: 'overview', inspectedArtifactId: 'art_bench' }), inOverview)).toBe(true);
  });

  it('clamps spectator overview altitude to [max(terrain+2, 10), 48] and pitch cleanly', () => {
    expect(clampOverviewAltitude(2, 0)).toBe(OVERVIEW_Y_MIN);
    expect(clampOverviewAltitude(9, 12)).toBe(14);
    expect(clampOverviewAltitude(100, 0)).toBe(OVERVIEW_Y_MAX);
    expect(clampOverviewAltitude(28, 0)).toBe(28);

    expect(clampOverviewPitch(-5)).toBe(-0.25);
    expect(clampOverviewPitch(5)).toBe(1.35);
    expect(clampOverviewPitch(0.6)).toBe(0.6);
  });

  it('never opens ArtifactStage on RMB for generic/decorative artifacts in 3d/1p', () => {
    const deco = makeArt({ artifactId: 'deco_1', name: 'Wall', propKind: 'fence' });
    const inv = emptyInventory(8);
    expect(decideMcRmbAction({
      leadingHaulId: null,
      isSeated: false,
      target: { kind: 'artifact', id: deco.artifactId, artifact: deco, dist: 1.5 },
      inventory: inv,
      hp: 100,
      hunger: 100,
      hasNearby: true,
      playerPos: { x: 0, z: 0 },
    })).toEqual({ type: 'noop' });

    // LMB strictly strikes in 3d/1p
    expect(decideMcLmbAction({
      leadingHaulId: null,
      target: { kind: 'artifact', id: deco.artifactId, artifact: deco, dist: 1.5 },
    })).toEqual({ type: 'damage_artifact', artifactId: deco.artifactId });
  });
});

describe('v3.10.1 direct world actions (G haul, RMB/E repair, Del dismantle)', () => {
  it('resolves strict crosshair target in 3d/1p, nearest in 2.5d, and none in overview', () => {
    const a = makeArt({ artifactId: 'near_a', pos: { x: 0, y: 0, z: -1.5 } });
    const b = makeArt({ artifactId: 'far_b', pos: { x: 0, y: 0, z: -10 } });
    expect(resolveActiveTargetArtifact({
      cameraMode: 'overview',
      crosshair: { kind: 'artifact', id: a.artifactId, artifact: a, dist: 1.5 },
      playerPos: { x: 0, z: 0 },
      artifacts: [a, b],
      activeHauls: [],
    })).toBeNull();
    expect(resolveActiveTargetArtifact({
      cameraMode: '1p',
      crosshair: null,
      playerPos: { x: 0, z: 0 },
      artifacts: [a, b],
      activeHauls: [],
    })).toBeNull();
    expect(resolveActiveTargetArtifact({
      cameraMode: '2.5d',
      crosshair: null,
      playerPos: { x: 0, z: 0 },
      artifacts: [a, b],
      activeHauls: [],
    })?.artifactId).toBe('near_a');
  });

  it('maps G key to finish haul, assist peer haul, pickup light relic, or start haul', () => {
    const bench = makeArt({ artifactId: 'bench_1' });
    const light = makeArt({
      artifactId: 'cup_1',
      portable: true,
      physics: { massKg: 1.2, hardness: 1, durability: 20, maxDurability: 20, footprintRadiusM: 0.3 },
    });

    expect(decideHaulKeyAction({ leadingHaulId: 'bench_1', target: null, activeHauls: [], peerId: 'me' }))
      .toEqual({ type: 'finish_haul', artifactId: 'bench_1' });
    expect(decideHaulKeyAction({ leadingHaulId: null, target: bench, activeHauls: [makeHaul({ artifactId: 'bench_1', leaderId: 'alice' })], peerId: 'me' }))
      .toEqual({ type: 'assist_haul', artifactId: 'bench_1' });
    expect(decideHaulKeyAction({ leadingHaulId: null, target: light, activeHauls: [], peerId: 'me' }))
      .toEqual({ type: 'pickup', artifactId: 'cup_1' });
    expect(decideHaulKeyAction({ leadingHaulId: null, target: bench, activeHauls: [], peerId: 'me' }))
      .toEqual({ type: 'start_haul', artifactId: 'bench_1' });
    expect(decideHaulKeyAction({ leadingHaulId: null, target: null, activeHauls: [], peerId: 'me' }))
      .toEqual({ type: 'noop' });
  });

  it('prioritizes held timber/stone/iron_ingot RMB repair on damaged artifacts and peer haul assist', () => {
    const damaged = makeArt({
      artifactId: 'bench_dmg',
      propKind: 'bench',
      physics: { massKg: 42, hardness: 2, durability: 45, maxDurability: 100, footprintRadiusM: 0.9 },
    });
    const timberInv = addSlotToInventory(emptyInventory(8), { kind: 'item', itemId: 'timber', qty: 2 }).inventory;
    const stoneInv = addSlotToInventory(emptyInventory(8), { kind: 'item', itemId: 'stone', qty: 1 }).inventory;
    const ironInv = addSlotToInventory(emptyInventory(8), { kind: 'item', itemId: 'iron_ingot', qty: 1 }).inventory;
    const berryInv = addSlotToInventory(emptyInventory(8), { kind: 'item', itemId: 'berry', qty: 3 }).inventory;

    expect(findHeldRepairMaterial(timberInv)).toBe('timber');
    expect(findHeldRepairMaterial(stoneInv)).toBe('stone');
    expect(findHeldRepairMaterial(ironInv)).toBe('iron_ingot');
    expect(findHeldRepairMaterial(berryInv)).toBeNull();
    expect(findAnyRepairMaterial({ ...timberInv, heldSlot: 5 })).toBe('timber');

    for (const inv of [timberInv, stoneInv, ironInv]) {
      const mat = findHeldRepairMaterial(inv);
      expect(decideMcRmbAction({
        leadingHaulId: null,
        isSeated: false,
        target: { kind: 'artifact', id: damaged.artifactId, artifact: damaged, dist: 1.5 },
        inventory: inv,
        hp: 100,
        hunger: 100,
        hasNearby: true,
        playerPos: { x: 0, z: 0 },
        activeHauls: [],
        peerId: 'owner_peer',
      })).toEqual({ type: 'repair_artifact', artifactId: damaged.artifactId, itemId: mat });
    }

    // Active peer haul takes priority even over repair
    expect(decideMcRmbAction({
      leadingHaulId: null,
      isSeated: false,
      target: { kind: 'artifact', id: damaged.artifactId, artifact: damaged, dist: 1.5 },
      inventory: timberInv,
      hp: 100,
      hunger: 100,
      hasNearby: true,
      playerPos: { x: 0, z: 0 },
      activeHauls: [makeHaul({ artifactId: damaged.artifactId, leaderId: 'bob' })],
      peerId: 'owner_peer',
    })).toEqual({ type: 'assist_haul', artifactId: damaged.artifactId });
  });

  it('enforces immediate dismantle on light props, 2-press confirm on >=1000kg buildings, and ignores non-owned', () => {
    const guard = createDismantleConfirmGuard(2500);
    const ownProp = makeArt({ artifactId: 'prop_1', creatorPeerId: 'me', holderPeerId: 'me' });
    const otherProp = makeArt({ artifactId: 'prop_2', creatorPeerId: 'alice', holderPeerId: 'alice' });
    const heavyBldg = makeArt({
      artifactId: 'bldg_1',
      creatorPeerId: 'me',
      holderPeerId: 'me',
      physics: { massKg: 1800, hardness: 5, durability: 500, maxDurability: 500, footprintRadiusM: 2.5 },
    });

    expect(guard.check(otherProp, 'me', 1000)).toBe('ignore');
    expect(guard.check(ownProp, 'me', 1000)).toBe('dismantle');
    expect(guard.check(heavyBldg, 'me', 1000)).toBe('confirm');
    expect(guard.check(heavyBldg, 'me', 4000)).toBe('confirm'); // expired window
    expect(guard.check(heavyBldg, 'me', 5200)).toBe('dismantle'); // second press inside 2.5s
    guard.reset();
  });

  it('formats crisp single-line context-aware crosshair prompts', () => {
    const bench = makeArt({
      artifactId: 'b1',
      propKind: 'bench',
      creatorPeerId: 'me',
      holderPeerId: 'me',
      physics: { massKg: 42, hardness: 2, durability: 60, maxDurability: 100, footprintRadiusM: 0.9 },
    });
    const timberInv = addSlotToInventory(emptyInventory(8), { kind: 'item', itemId: 'timber', qty: 1 }).inventory;

    expect(formatDirectArtifactHint({ artifact: bench, title: '木长椅', inventory: timberInv, activeHauls: [], peerId: 'me' }))
      .toBe('木长椅 (60/100) · [右键] 修复 · [G] 搬运');
    expect(formatDirectArtifactHint({ artifact: bench, title: '木长椅', inventory: emptyInventory(8), activeHauls: [makeHaul({ artifactId: 'b1', leaderId: 'bob' })], peerId: 'me' }))
      .toBe('木长椅 搬运中 · [G / 右键] 搭把手合搬');
    expect(formatDirectArtifactHint({ artifact: bench, title: '木长椅', inventory: emptyInventory(8), activeHauls: [], peerId: 'me' }))
      .toBe('木长椅 (42kg) · [右键] 坐下 · [G] 搬运 · [左键] 敲击 · [Del] 拆除');
    const deco = makeArt({ artifactId: 'w1', propKind: 'fence', creatorPeerId: 'other', holderPeerId: 'other' });
    expect(formatDirectArtifactHint({ artifact: deco, title: '木栅栏', inventory: emptyInventory(8), activeHauls: [], peerId: 'me' }))
      .toBe('木栅栏 (42kg) · [G] 搬运 · [左键] 敲击');
  });
});

describe('v3.10.1 ArtifactStage keyboard navigation', () => {
  it('fires G/E/R/Delete/H/Escape shortcuts and suppresses all while typing in inputs', () => {
    const ownerCtx = { isTyping: false, canHaul: true, canPrimary: true, canRepair: true, isOwner: true, canHide: false };
    expect(decideArtifactStageKey('KeyG', ownerCtx)).toBe('haul');
    expect(decideArtifactStageKey('KeyE', ownerCtx)).toBe('primary');
    expect(decideArtifactStageKey('KeyR', ownerCtx)).toBe('repair');
    expect(decideArtifactStageKey('Delete', ownerCtx)).toBe('dismantle');
    expect(decideArtifactStageKey('Backspace', ownerCtx)).toBe('dismantle');
    expect(decideArtifactStageKey('KeyH', ownerCtx)).toBe('noop');
    expect(decideArtifactStageKey('Escape', ownerCtx)).toBe('close');

    const guestCtx = { isTyping: false, canHaul: true, canPrimary: false, canRepair: false, isOwner: false, canHide: true };
    expect(decideArtifactStageKey('Delete', guestCtx)).toBe('noop');
    expect(decideArtifactStageKey('KeyH', guestCtx)).toBe('hide');
    expect(decideArtifactStageKey('KeyE', guestCtx)).toBe('noop');
    expect(decideArtifactStageKey('KeyR', guestCtx)).toBe('noop');

    // Suppressed when typing in any input/textarea/select/contentEditable
    expect(decideArtifactStageKey('KeyG', { ...ownerCtx, isTyping: true })).toBe('noop');
    expect(decideArtifactStageKey('Delete', { ...ownerCtx, isTyping: true })).toBe('noop');
    expect(decideArtifactStageKey('Escape', { ...ownerCtx, isTyping: true })).toBe('noop');
    expect(isArtifactStageInputElement({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isArtifactStageInputElement({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isArtifactStageInputElement({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
    expect(isArtifactStageInputElement({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isArtifactStageInputElement({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
  });
});
