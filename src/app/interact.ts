import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { TownClient } from './townClient';

/** 使用身边的东西：按 E、点提示按钮或锁定鼠标时按右键 */
export const interact = (town: TownClient): void => {
  const { nearby, nearbyId } = useTownStore.getState();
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
  else if (nearby === 'artifact') patchTown({ inspectedArtifactId: nearbyId, inspectedId: null });
  else if (nearby === 'pickup') { const err = town.pickupNearest(); if (err) showToast(err); }
  else if (nearby === 'gather') { const err = town.gatherNearest(); if (err) showToast(err); }
  else if (nearby === 'crop' || nearby === 'animal' || nearby === 'plant') { const err = town.ecologyAct(); if (err) showToast(err); }
  else if (nearby === 'container') { const err = town.containerWithdraw(nearbyId ?? '', 0); if (err) showToast(err); }
  else patchTown({ panel: nearby });
};
