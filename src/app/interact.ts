import { t } from '../i18n';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { SemanticArtifact } from '../types/protocol';
import type { TownClient } from './townClient';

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

export const interactWithGramophone = (town: TownClient, art: SemanticArtifact, shiftKey = false): void => {
  const state = useTownStore.getState();
  town.unlockGramophoneAudio();
  if (shiftKey) {
    patchTown({ inspectedArtifactId: art.artifactId, mediaStationId: null, stationModalId: null, inspectedId: null, inspectedRelicId: null });
    return;
  }
  const g = art.station?.kind === 'gramophone' ? art.station.gramophone : null;
  const loaded = g?.disc ?? null;
  const heldDisc = findHeldDiscSlot();
  // Case A: Empty gramophone + holding disc_relic -> insert & play immediately
  if (!loaded && heldDisc) {
    void town.gramophoneInsert(art.artifactId, heldDisc.index).then((err) => {
      if (err) showToast(err);
      else showToast(t('♪ 正在播放：《{0}》', heldDisc.relic.title));
    });
    return;
  }
  // Case B: Loaded gramophone + holding a different disc_relic -> 1-step swap
  if (loaded && heldDisc && heldDisc.relic.id !== loaded.id) {
    void town.gramophoneSwap(art.artifactId, heldDisc.index).then((err) => {
      if (err) showToast(err);
      else showToast(t('♪ 正在播放：《{0}》', heldDisc.relic.title));
    });
    return;
  }
  // Case C: Loaded gramophone + not holding a (different) disc -> eject immediately
  if (loaded) {
    const hasSpace = state.inventory.slots.some((s) => s === null);
    const err = town.gramophoneEject(art.artifactId);
    if (err) showToast(err);
    else if (hasSpace) showToast(t('⏏ 已弹出唱片：《{0}》', loaded.title));
    return;
  }
  // Case D: Empty gramophone + not holding a disc -> subtle hint toast (zero modal!)
  const otherSlot = findOtherDiscSlotIndex();
  if (otherSlot >= 0) {
    showToast(t('快捷栏第 {0} 格有黑胶唱片，切过去按 E 即可播放', otherSlot + 1));
  } else {
    showToast(t('请先在快捷栏选中一张 .mid 黑胶唱片，再按 E 放入播放'));
  }
};

/** 使用身边的东西：按 E、点提示按钮或锁定鼠标时按右键 */
export const interact = (town: TownClient, opts: { shiftKey?: boolean } = {}): void => {
  const { nearby, nearbyId } = useTownStore.getState();
  const leading = useTownStore.getState().activeHauls.find((h) => h.leaderId === town.peerId);
  if (leading) {
    const err = town.finishHaul(leading.artifactId);
    if (err) showToast(err);
    return;
  }
  if (town.body?.isSeated?.()) {
    town.body.rise();
    return;
  }
  if (!nearby) return;
  if (useTownStore.getState().vitalState === 'downed') return;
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
  }
  else if (nearby === 'artifact') {
    const state = useTownStore.getState();
    const art = state.artifacts.find((a) => a.artifactId === nearbyId);
    if (isGramophoneArtifact(art) && art) {
      interactWithGramophone(town, art, opts.shiftKey);
      return;
    }
    const media = art?.station?.kind === 'lectern' || art?.station?.kind === 'bookshelf'
      || art?.catalogId === 'lectern' || art?.catalogId === 'bookshelf';
    const station = art?.station?.kind === 'smelter' || art?.station?.kind === 'workbench'
      || art?.catalogId === 'cooking_stove' || art?.catalogId === 'craft_workbench';
    if (art?.station?.kind === 'archive_desk' || art?.catalogId === 'archive_desk') {
      patchTown({ isArchiveMintOpen: true, inspectedArtifactId: null, mediaStationId: null, stationModalId: null });
    } else if (art?.relic) {
      patchTown({ inspectedRelicId: art.relic.id, inspectedArtifactId: null, mediaStationId: null, inspectedId: null });
    } else if (media) {
      patchTown({ mediaStationId: nearbyId, inspectedArtifactId: null, stationModalId: null, inspectedId: null });
    } else if (station) {
      patchTown({ stationModalId: nearbyId, inspectedArtifactId: null, mediaStationId: null, inspectedId: null });
    } else {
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
