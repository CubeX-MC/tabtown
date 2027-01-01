import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addSlotToInventory, emptyInventory } from '../packages/core/src/protocol/items';
import {
  canPocketArtifact,
  POCKET_MAX_MASS_KG,
  resolveArtifactPhysics,
} from '../packages/core/src/protocol/physics';
import {
  generateSeedSmallvilleArtifacts,
  SMALLVILLE_CATALOG,
} from '../packages/core/src/protocol/smallvilleCatalog';
import { generateSeedTownArtifacts } from '../packages/core/src/protocol/townWorldSeeds';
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
  classifySmelterInsert,
  createDismantleConfirmGuard,
  decideArtifactStageKey,
  decideHaulKeyAction,
  decideMediaStationKey,
  decideStationModalKey,
  findAnyRepairMaterial,
  findHeldRepairMaterial,
  formatDirectArtifactHint,
  isAnyHudPanelOpen,
  isArtifactStageInputElement,
  OVERVIEW_Y_MAX,
  OVERVIEW_Y_MIN,
  resolveActiveTargetArtifact,
  type HudPanelOpenState,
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
  haulLease: { sessionId: 'test-haul', leaderId: 'peer_other', expiresAt: Number.MAX_SAFE_INTEGER },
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
    })).toEqual({ type: 'fallback_interact' }); // P1-5: no target action → fall through to nearby/held-item logic
    expect(decideMcRmbAction({
      leadingHaulId: null,
      isSeated: false,
      target: { kind: 'artifact', id: deco.artifactId, artifact: deco, dist: 1.5 },
      inventory: inv,
      hp: 100,
      hunger: 100,
      hasNearby: false,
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
    // P1-4: pressing again without releasing the key never confirms.
    expect(guard.check(heavyBldg, 'me', 3000)).toBe('confirm');
    guard.release();
    expect(guard.check(heavyBldg, 'me', 4000)).toBe('confirm'); // expired window
    guard.release();
    expect(guard.check(heavyBldg, 'me', 5200)).toBe('dismantle'); // released + second press inside 2.5s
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
  it('fires G/E/R/K/Delete/H/Escape shortcuts, closes on E without primary action, and suppresses all while typing', () => {
    const ownerCtx = { isTyping: false, canHaul: true, canPrimary: true, canRepair: true, canDamage: true, isOwner: true, canHide: false };
    expect(decideArtifactStageKey('KeyG', ownerCtx)).toBe('haul');
    expect(decideArtifactStageKey('KeyE', ownerCtx)).toBe('primary');
    expect(decideArtifactStageKey('KeyR', ownerCtx)).toBe('repair');
    expect(decideArtifactStageKey('KeyK', ownerCtx)).toBe('damage');
    expect(decideArtifactStageKey('Delete', ownerCtx)).toBe('dismantle');
    expect(decideArtifactStageKey('Backspace', ownerCtx)).toBe('dismantle');
    expect(decideArtifactStageKey('KeyH', ownerCtx)).toBe('noop');
    expect(decideArtifactStageKey('Escape', ownerCtx)).toBe('close');

    const guestCtx = { isTyping: false, canHaul: true, canPrimary: false, canRepair: false, canDamage: false, isOwner: false, canHide: true };
    expect(decideArtifactStageKey('Delete', guestCtx)).toBe('noop');
    expect(decideArtifactStageKey('KeyH', guestCtx)).toBe('hide');
    expect(decideArtifactStageKey('KeyE', guestCtx)).toBe('close');
    expect(decideArtifactStageKey('KeyR', guestCtx)).toBe('noop');
    expect(decideArtifactStageKey('KeyK', guestCtx)).toBe('noop');

    // Suppressed when typing in any input/textarea/select/contentEditable
    expect(decideArtifactStageKey('KeyG', { ...ownerCtx, isTyping: true })).toBe('noop');
    expect(decideArtifactStageKey('KeyE', { ...ownerCtx, isTyping: true })).toBe('noop');
    expect(decideArtifactStageKey('KeyK', { ...ownerCtx, isTyping: true })).toBe('noop');
    expect(decideArtifactStageKey('Delete', { ...ownerCtx, isTyping: true })).toBe('noop');
    expect(decideArtifactStageKey('Escape', { ...ownerCtx, isTyping: true })).toBe('noop');
    expect(isArtifactStageInputElement({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isArtifactStageInputElement({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isArtifactStageInputElement({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
    expect(isArtifactStageInputElement({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isArtifactStageInputElement({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
  });
});

describe('station panel UX, keyboard controls & lock-hint suppression', () => {
  const cleanHud = (over: Partial<HudPanelOpenState> = {}): HudPanelOpenState => ({
    panel: 'none',
    stationModalId: null,
    mediaStationId: null,
    inspectedArtifactId: null,
    inspectedRelicId: null,
    inspectedId: null,
    isArchiveMintOpen: false,
    isChronicleOpen: false,
    isChatSheetOpen: false,
    isPoseMenuOpen: false,
    isCraftOpen: false,
    postcard: null,
    ...over,
  });

  it('supports Esc/E close, 1-8 quick-insert, Space/Enter/F collect, and typing suppression in StationModal & MediaStationModal', () => {
    expect(decideStationModalKey('Escape', { isTyping: false })).toEqual({ type: 'close' });
    expect(decideStationModalKey('KeyE', { isTyping: false })).toEqual({ type: 'close' });
    expect(decideStationModalKey('Space', { isTyping: false })).toEqual({ type: 'collect_output' });
    expect(decideStationModalKey('Enter', { isTyping: false })).toEqual({ type: 'collect_output' });
    expect(decideStationModalKey('KeyF', { isTyping: false })).toEqual({ type: 'collect_output' });
    expect(decideStationModalKey('Digit1', { isTyping: false, slotCount: 8 })).toEqual({ type: 'slot', slotIndex: 0 });
    expect(decideStationModalKey('Digit8', { isTyping: false, slotCount: 8 })).toEqual({ type: 'slot', slotIndex: 7 });
    expect(decideStationModalKey('Digit9', { isTyping: false, slotCount: 8 })).toEqual({ type: 'noop' });

    // Typing inside an input suppresses every shortcut
    expect(decideStationModalKey('Escape', { isTyping: true })).toEqual({ type: 'noop' });
    expect(decideStationModalKey('KeyE', { isTyping: true })).toEqual({ type: 'noop' });
    expect(decideStationModalKey('Digit1', { isTyping: true })).toEqual({ type: 'noop' });
    expect(decideStationModalKey('Space', { isTyping: true })).toEqual({ type: 'noop' });

    expect(decideMediaStationKey('Escape', false)).toBe('close');
    expect(decideMediaStationKey('KeyE', false)).toBe('close');
    expect(decideMediaStationKey('KeyE', true)).toBe('noop');
    expect(decideMediaStationKey('Escape', true)).toBe('noop');
    expect(decideMediaStationKey('KeyG', false)).toBe('noop');

    // Smelter classification
    expect(classifySmelterInsert('raw_meat')).toBe('input');
    expect(classifySmelterInsert('wheat')).toBe('input');
    expect(classifySmelterInsert('iron_ore')).toBe('input');
    expect(classifySmelterInsert('egg')).toBe('input');
    expect(classifySmelterInsert('charcoal')).toBe('fuel');
    expect(classifySmelterInsert('stick')).toBe('fuel');
    expect(classifySmelterInsert('timber')).toBe('fuel');
    expect(classifySmelterInsert('timber', { altKey: true })).toBe('input');
    expect(classifySmelterInsert('stone')).toBeNull();
  });

  it('detects every modal/drawer/panel so the pointer-lock banner stays hidden while UI is open', () => {
    expect(isAnyHudPanelOpen(cleanHud())).toBe(false);
    expect(isAnyHudPanelOpen(cleanHud({ panel: 'debug' }))).toBe(false);
    expect(isAnyHudPanelOpen(cleanHud({ panel: 'settings' }))).toBe(true);
    expect(isAnyHudPanelOpen(cleanHud({ stationModalId: 'stove_1' }))).toBe(true);
    expect(isAnyHudPanelOpen(cleanHud({ mediaStationId: 'shelf_1' }))).toBe(true);
    expect(isAnyHudPanelOpen(cleanHud({ inspectedArtifactId: 'art_1' }))).toBe(true);
    expect(isAnyHudPanelOpen(cleanHud({ inspectedRelicId: 'rel_1' }))).toBe(true);
    expect(isAnyHudPanelOpen(cleanHud({ inspectedId: 'peer_1' }))).toBe(true);
    expect(isAnyHudPanelOpen(cleanHud({ isArchiveMintOpen: true }))).toBe(true);
    expect(isAnyHudPanelOpen(cleanHud({ isChronicleOpen: true }))).toBe(true);
    expect(isAnyHudPanelOpen(cleanHud({ isChatSheetOpen: true }))).toBe(true);
    expect(isAnyHudPanelOpen(cleanHud({ isPoseMenuOpen: true }))).toBe(true);
    expect(isAnyHudPanelOpen(cleanHud({ isCraftOpen: true }))).toBe(true);
    expect(isAnyHudPanelOpen(cleanHud({ postcard: { id: 'p1' } }))).toBe(true);
  });

  it('keeps dedicated station panels free of redundant world buttons, uses 4x2 pack layout, and wires unified Esc badges', () => {
    const root = resolve(import.meta.dirname, '..');
    const haulHud = readFileSync(resolve(root, 'src/ui/HaulHud.tsx'), 'utf8');
    const mediaModal = readFileSync(resolve(root, 'src/ui/MediaStationModal.tsx'), 'utf8');
    const stationModal = readFileSync(resolve(root, 'src/ui/StationModal.tsx'), 'utf8');
    const artifactStage = readFileSync(resolve(root, 'src/ui/ArtifactStage.tsx'), 'utf8');
    const relicModal = readFileSync(resolve(root, 'src/ui/RelicModal.tsx'), 'utf8');
    const mintModal = readFileSync(resolve(root, 'src/ui/ArchiveMintModal.tsx'), 'utf8');
    const playOverlay = readFileSync(resolve(root, 'src/ui/PlayOverlay.tsx'), 'utf8');
    const styles = readFileSync(resolve(root, 'src/styles.css'), 'utf8');

    for (const src of [haulHud, mediaModal, stationModal]) {
      expect(src).not.toContain("t('搬运 / 推动')");
      expect(src).not.toContain("t('敲击 / 破坏')");
      expect(src).not.toContain("t('修复')");
      expect(src).not.toContain("t('拆除')");
    }

    for (const src of [haulHud, mediaModal, artifactStage, relicModal, mintModal]) {
      expect(src).toContain('panel-close-btn');
      expect(src).toContain('<kbd>{keyLabel(\'cancel\')}</kbd>');
    }

    expect(stationModal).toContain('decideStationModalKey');
    expect(stationModal).toContain("keyLabel('stationSlotRange')");
    expect(stationModal).toContain("keyLabel('stationConfirm')");
    expect(stationModal).toContain("keyCombo('inventory', 'cancel')");
    expect(artifactStage).toContain("keyLabel('artifactDamage')");
    expect(playOverlay).toContain('isAnyHudPanelOpen');
    expect(styles).toMatch(/\.station-pack\s*\{[^}]*repeat\(4,\s*minmax\(0,\s*1fr\)\)[^}]*overflow-x:\s*hidden/);
  });

  it('gives painting_easel and all Smallville/starter furniture massKg > 5 kg, routes G to start_haul, keeps book_relic pocketable, and hides local ActorMesh in 1P', () => {
    for (const tpl of SMALLVILLE_CATALOG) {
      const sample = makeArt({ artifactId: `sv_${tpl.id}`, catalogId: tpl.id, portable: tpl.portable, physics: undefined });
      const physics = resolveArtifactPhysics(sample);
      expect(physics.massKg, `${tpl.id} massKg`).toBeGreaterThan(POCKET_MAX_MASS_KG);
      expect(canPocketArtifact(sample), `${tpl.id} must haul, not pocket`).toBe(false);
    }

    const easelTpl = SMALLVILLE_CATALOG.find((t) => t.id === 'painting_easel')!;
    expect(easelTpl.portable).toBe(false);

    // Even a legacy painting_easel carrying portable: true without explicit physics must haul, never pocket!
    const legacyEasel = makeArt({
      artifactId: 'sv_0_0_painting_easel',
      catalogId: 'painting_easel',
      portable: true,
      physics: undefined,
    });
    expect(resolveArtifactPhysics(legacyEasel).massKg).toBe(18);
    expect(decideHaulKeyAction({ leadingHaulId: null, target: legacyEasel, activeHauls: [], peerId: 'me' }))
      .toEqual({ type: 'start_haul', artifactId: 'sv_0_0_painting_easel' });

    for (const seed of [...generateSeedSmallvilleArtifacts('0_0'), ...generateSeedTownArtifacts('0_0')]) {
      expect(resolveArtifactPhysics(seed).massKg, `${seed.artifactId} seed mass`).toBeGreaterThan(POCKET_MAX_MASS_KG);
      expect(decideHaulKeyAction({ leadingHaulId: null, target: seed, activeHauls: [], peerId: 'me' }))
        .toEqual({ type: 'start_haul', artifactId: seed.artifactId });
    }

    // Loose 0.5 kg book_relic remains pocketable via G!
    const bookRelic = makeArt({
      artifactId: 'relic_book_1',
      portable: true,
      physics: undefined,
      relic: {
        id: 'rel_1',
        chunkKey: '0_0',
        x: 0,
        z: 0,
        title: 'Pocket Guide',
        kind: 'text',
        form: 'book',
        ext: '.md',
        byteLength: 42,
        authorId: '0'.repeat(64),
        authorName: 'Alice',
        createdAt: 1,
        lastTouchedAt: 1,
      },
    });
    expect(resolveArtifactPhysics(bookRelic).massKg).toBe(0.5);
    expect(canPocketArtifact(bookRelic)).toBe(true);
    expect(decideHaulKeyAction({ leadingHaulId: null, target: bookRelic, activeHauls: [], peerId: 'me' }))
      .toEqual({ type: 'pickup', artifactId: 'relic_book_1' });

    const root = resolve(import.meta.dirname, '..');
    const townClient = readFileSync(resolve(root, 'src/app/townClient.ts'), 'utf8');
    const actorMesh = readFileSync(resolve(root, 'src/world/ActorMesh.tsx'), 'utf8');
    expect(townClient).toContain('if (!canPocketArtifact(a))');
    expect(townClient).toContain('if (a.relic) return liveClient ? liveClient.pickupRelicArtifact(id)');
    // P5 self-visibility contract: ActorMesh hides self in 1P/overview through the shared LOD policy.
    expect(actorMesh).toContain('isSelfHiddenInView');
    expect(actorMesh).toContain('resolveActorVisibility');
  });
});
