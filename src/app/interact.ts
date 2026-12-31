import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { playRepairChime } from '../audio/foley';
import { t } from '../i18n';
import { pushRestoration } from '../state/fx';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { SemanticArtifact } from '../types/protocol';
import {
  createDismantleConfirmGuard,
  decideDropKeyAction,
  decideHaulKeyAction,
  findHeldRepairMaterial,
  isArtifactDamaged,
  isCustomInspectableArtifact,
  isPortalArtifact,
  resolveActiveTargetArtifact,
} from '../world/directActions';
import { pointer } from '../world/pointer';
import { isArchiveDeskArtifact } from '../../packages/core/src/protocol/commands';
import { artifactTitle, mutateHint } from './artifactCopy';
import type { TownClient } from './townClient';

const dismantleGuard = createDismantleConfirmGuard();

export const isGramophoneArtifact = (art: SemanticArtifact | undefined): boolean =>
  !!art && (art.station?.kind === 'gramophone' || art.catalogId === 'gramophone');

const findHeldDiscSlot = () => {
  const { inventory } = useTownStore.getState();
  const slot = inventory.slots[inventory.heldSlot];
  if (slot?.kind === 'item' && slot.itemId === 'disc_relic' && slot.relic?.kind === 'midi') {
    return { index: inventory.heldSlot, relic: slot.relic };
  }
  return null;
};

export const findOtherDiscSlotIndex = (): number => {
  const { inventory } = useTownStore.getState();
  return inventory.slots.findIndex(
    (slot, idx) =>
      idx !== inventory.heldSlot &&
      slot?.kind === 'item' &&
      slot.itemId === 'disc_relic' &&
      slot.relic?.kind === 'midi',
  );
};

export const repairArtifactWithFeedback = (
  town: TownClient,
  artifact: SemanticArtifact,
  itemId: string,
): boolean => {
  const before = resolveArtifactPhysics(artifact).durability;
  const err = town.repairArtifact(artifact.artifactId, itemId);
  if (err) {
    showToast(mutateHint(err));
    return false;
  }
  const updated = useTownStore.getState().artifacts.find((a) => a.artifactId === artifact.artifactId);
  const after = updated ? resolveArtifactPhysics(updated).durability : before;
  const restored = Math.max(0, Math.round(after - before));
  playRepairChime();
  if (artifact.pos) {
    pushRestoration(`repair:${artifact.artifactId}:${Date.now()}`, artifact.pos.x, artifact.pos.z);
  }
  showToast(t('已修复「{0}」(+{1} 耐久)', artifactTitle(artifact), restored));
  return true;
};

export const dismantleArtifactWithConfirm = (
  town: TownClient,
  artifact: SemanticArtifact,
): boolean => {
  const decision = dismantleGuard.check(artifact, town.peerId);
  if (decision === 'ignore') return false;
  const title = artifactTitle(artifact);
  if (decision === 'confirm') {
    showToast(t('再次按 Delete 确认拆除「{0}」', title));
    return false;
  }
  const err = town.removeArtifact(artifact.artifactId);
  if (err) {
    showToast(mutateHint(err));
    return false;
  }
  showToast(t('已拆除「{0}」', title));
  return true;
};

const currentTargetArtifact = (town: TownClient): SemanticArtifact | null => {
  const s = useTownStore.getState();
  if (!town.self?.pos) return null;
  return resolveActiveTargetArtifact({
    cameraMode: s.cameraMode,
    crosshair: pointer.crosshair,
    playerPos: town.self.pos,
    artifacts: s.artifacts,
    activeHauls: s.activeHauls,
  });
};

/** Direct `G` key: drop active haul, assist peer haul, pocket light relic, or start hauling with zero popup. */
export const executeDirectHaul = (town: TownClient): void => {
  const s = useTownStore.getState();
  if (s.vitalState === 'downed') return;
  const leading = s.activeHauls.find((h) => h.leaderId === town.peerId);
  const target = leading ? null : currentTargetArtifact(town);
  const action = decideHaulKeyAction({
    leadingHaulId: leading?.artifactId ?? null,
    target,
    activeHauls: s.activeHauls,
    peerId: town.peerId,
  });
  switch (action.type) {
    case 'finish_haul': {
      const err = town.finishHaul(action.artifactId);
      if (err) showToast(err);
      return;
    }
    case 'assist_haul': {
      const err = town.assistHaul(action.artifactId);
      if (err) showToast(err);
      else if (target) showToast(t('已加入合搬「{0}」', artifactTitle(target)));
      return;
    }
    case 'pickup': {
      const err = town.pickupArtifact(action.artifactId);
      if (err) showToast(err);
      else if (target) showToast(t('已拾取「{0}」', artifactTitle(target)));
      return;
    }
    case 'start_haul': {
      const err = town.startHaul(action.artifactId);
      if (err) showToast(err);
      return;
    }
    case 'noop':
      return;
  }
};

/** Universal `Q` / `Shift+Q` drop/place when not leading a haul. */
export const executeDropHeld = (town: TownClient, opts: { wholeStack?: boolean } = {}): boolean => {
  const s = useTownStore.getState();
  const isLeadingHaul = s.activeHauls.some((h) => h.leaderId === town.peerId);
  const decision = decideDropKeyAction({
    isLeadingHaul,
    isDowned: s.vitalState === 'downed',
    inventory: s.inventory,
    wholeStack: Boolean(opts.wholeStack),
  });
  switch (decision.type) {
    case 'place_carried_artifact': {
      const err = town.placeCarriedArtifact(decision.slotIndex);
      if (err) showToast(err);
      return true;
    }
    case 'place_relic': {
      const px = town.self.pos.x + Math.sin(town.self.rotY) * 1.1;
      const pz = town.self.pos.z + Math.cos(town.self.rotY) * 1.1;
      const err = town.placeRelicArtifact(decision.slotIndex, px, pz);
      if (err) showToast(err);
      return true;
    }
    case 'drop_item': {
      const err = town.dropItem(decision.slotIndex, decision.qty);
      if (err) showToast(err);
      return true;
    }
    case 'noop':
      return false;
  }
};

/** Direct `Delete`/`Backspace` key: dismantle owned prop immediately (2-press confirm for >=1000kg). */
export const executeDirectDismantle = (town: TownClient): void => {
  const s = useTownStore.getState();
  if (s.vitalState === 'downed') return;
  if (s.activeHauls.some((h) => h.leaderId === town.peerId)) return;
  const target = currentTargetArtifact(town);
  if (!target) return;
  dismantleArtifactWithConfirm(town, target);
};

/** Explicit `I` key: unlock pointer if locked and open `ArtifactStage` for the active target. */
export const executeDirectInspect = (town: TownClient): void => {
  const s = useTownStore.getState();
  if (s.vitalState === 'downed') return;
  const target = currentTargetArtifact(town);
  if (!target) return;
  if (typeof document !== 'undefined' && document.pointerLockElement) {
    try { document.exitPointerLock(); } catch { /* ignore */ }
  }
  patchTown({
    inspectedArtifactId: target.artifactId,
    mediaStationId: null,
    stationModalId: null,
    inspectedId: null,
    inspectedRelicId: null,
  });
};

export const interactWithGramophone = (town: TownClient, art: SemanticArtifact, shiftKey = false): void => {
  const state = useTownStore.getState();
  town.unlockGramophoneAudio();
  if (shiftKey) {
    if (typeof document !== 'undefined' && document.pointerLockElement) {
      try { document.exitPointerLock(); } catch { /* ignore */ }
    }
    patchTown({ inspectedArtifactId: art.artifactId, mediaStationId: null, stationModalId: null, inspectedId: null, inspectedRelicId: null });
    return;
  }
  const g = art.station?.kind === 'gramophone' ? art.station.gramophone : null;
  const loaded = g?.disc ?? null;
  const heldDisc = findHeldDiscSlot();
  // Case A: Empty gramophone + holding disc_relic -> insert & play immediately
  if (!loaded && heldDisc) {
    void town.gramophoneInsert(art.artifactId, heldDisc.index).then((err) => {
      if (err) showToast(mutateHint(err));
      else showToast(t('♪ 正在播放：《{0}》', heldDisc.relic.title));
    });
    return;
  }
  // Case B: Loaded gramophone + holding a different disc_relic -> 1-step swap
  if (loaded && heldDisc && heldDisc.relic.id !== loaded.id) {
    void town.gramophoneSwap(art.artifactId, heldDisc.index).then((err) => {
      if (err) showToast(mutateHint(err));
      else showToast(t('♪ 正在播放：《{0}》', heldDisc.relic.title));
    });
    return;
  }
  // Case C: Loaded gramophone + not holding a (different) disc -> eject immediately
  if (loaded) {
    const hasSpace = state.inventory.slots.some((s) => s === null);
    const err = town.gramophoneEject(art.artifactId);
    if (err) showToast(mutateHint(err));
    else if (hasSpace) showToast(t('⏏ 已弹出唱片：《{0}》', loaded.title));
    return;
  }
  // Case D: Empty gramophone + not holding a disc -> subtle hint toast (zero modal!)
  const otherSlot = findOtherDiscSlotIndex();
  if (otherSlot >= 0) {
    showToast(t('快捷栏第 {0} 格有黑胶唱片，切过去按 F 或右键即可播放', otherSlot + 1));
  } else {
    showToast(t('请先在快捷栏选中一张 .mid 黑胶唱片，再按 F 或右键放入播放'));
  }
};

/** 使用身边的东西：2.5D 按 F、点击提示按钮或右键 */
export const interact = (town: TownClient, opts: { shiftKey?: boolean } = {}): void => {
  const s = useTownStore.getState();
  const { nearby, nearbyId } = s;
  const leading = s.activeHauls.find((h) => h.leaderId === town.peerId);
  if (leading) {
    const err = town.finishHaul(leading.artifactId);
    if (err) showToast(err);
    return;
  }
  if (town.body?.isSeated?.()) {
    town.body.rise();
    return;
  }
  if (s.vitalState === 'downed') return;

  // Held-material direct repair on `F` / interact (zero popup across all camera modes)
  const repairMat = findHeldRepairMaterial(s.inventory);
  if (repairMat) {
    const target = currentTargetArtifact(town) ?? (nearby === 'artifact' && nearbyId ? s.artifacts.find((a) => a.artifactId === nearbyId) ?? null : null);
    if (target && isArtifactDamaged(target)) {
      repairArtifactWithFeedback(town, target, repairMat);
      return;
    }
  }

  // In 3D/1P, pressing F directly targets the crosshair artifact as an interact alias
  if (s.cameraMode !== '2.5d' && pointer.crosshair?.kind === 'artifact') {
    const art = pointer.crosshair.artifact;
    if (isGramophoneArtifact(art)) {
      interactWithGramophone(town, art, opts.shiftKey);
      return;
    }
    if (isPortalArtifact(art)) {
      if (typeof document !== 'undefined' && document.pointerLockElement) {
        try { document.exitPointerLock(); } catch { /* ignore */ }
      }
      patchTown({ panel: 'portal', inspectedArtifactId: null, mediaStationId: null, stationModalId: null, inspectedId: null, inspectedRelicId: null });
      return;
    }
    if (isCustomInspectableArtifact(art)) {
      if (typeof document !== 'undefined' && document.pointerLockElement) {
        try { document.exitPointerLock(); } catch { /* ignore */ }
      }
      patchTown({ inspectedArtifactId: art.artifactId, mediaStationId: null, stationModalId: null, inspectedId: null, inspectedRelicId: null });
      return;
    }
  }

  if (!nearby) return;
  if (nearby === 'revive') {
    const started = Date.now();
    const tick = window.setInterval(() => {
      if (useTownStore.getState().nearby !== 'revive') { window.clearInterval(tick); return; }
      if (Date.now() - started < 1500) return;
      window.clearInterval(tick);
      const err = town.reviveNearest();
      if (err) showToast(err);
    }, 50);
  }
  else if (nearby === 'gate') town.transit();
  else if (nearby === 'ruin') town.remember();
  else if (nearby === 'seat') town.sit();
  else if (nearby === 'haul') {
    const err = town.assistOrFinishHaul(nearbyId ?? '');
    if (err) showToast(err);
    else {
      const hauled = s.artifacts.find((a) => a.artifactId === nearbyId);
      if (hauled) showToast(t('已加入合搬「{0}」', artifactTitle(hauled)));
    }
  }
  else if (nearby === 'artifact') {
    const art = s.artifacts.find((a) => a.artifactId === nearbyId);
    if (isGramophoneArtifact(art) && art) {
      interactWithGramophone(town, art, opts.shiftKey);
      return;
    }
    const media = art?.station?.kind === 'lectern' || art?.station?.kind === 'bookshelf'
      || art?.catalogId === 'lectern' || art?.catalogId === 'bookshelf';
    const station = art?.station?.kind === 'smelter' || art?.station?.kind === 'workbench'
      || art?.catalogId === 'cooking_stove' || art?.catalogId === 'craft_workbench';
    if (art && isArchiveDeskArtifact(art)) {
      const denied = town.archiveDesk(art.artifactId);
      if (denied) { showToast(mutateHint(denied)); return; }
      patchTown({ isArchiveMintOpen: true, inspectedArtifactId: null, mediaStationId: null, stationModalId: null });
    } else if (isPortalArtifact(art)) {
      patchTown({ panel: 'portal', inspectedArtifactId: null, mediaStationId: null, stationModalId: null, inspectedId: null, inspectedRelicId: null });
    } else if (art?.relic) {
      patchTown({ inspectedRelicId: art.relic.id, inspectedArtifactId: null, mediaStationId: null, inspectedId: null });
    } else if (media) {
      patchTown({ mediaStationId: nearbyId, inspectedArtifactId: null, stationModalId: null, inspectedId: null });
    } else if (station) {
      patchTown({ stationModalId: nearbyId, inspectedArtifactId: null, mediaStationId: null, inspectedId: null });
    } else if (s.cameraMode === '2.5d' || (art && isCustomInspectableArtifact(art))) {
      if (typeof document !== 'undefined' && document.pointerLockElement) {
        try { document.exitPointerLock(); } catch { /* ignore */ }
      }
      patchTown({ inspectedArtifactId: nearbyId, mediaStationId: null, stationModalId: null, inspectedId: null });
    }
  }
  else if (nearby === 'relic') patchTown({ inspectedRelicId: nearbyId, inspectedArtifactId: null, inspectedId: null });
  else if (nearby === 'archive_desk') patchTown({ isArchiveMintOpen: true });
  else if (nearby === 'pickup') { const err = town.pickupNearest(); if (err) showToast(err); }
  else if (nearby === 'gather') { const err = town.gatherNearest(); if (err) showToast(err); }
  else if (nearby === 'crop' || nearby === 'animal' || nearby === 'plant') { const err = town.ecologyAct(); if (err) showToast(err); }
  else if (nearby === 'container') { const err = town.containerWithdraw(nearbyId ?? '', 0); if (err) showToast(err); }
  else patchTown({ panel: nearby });
};
