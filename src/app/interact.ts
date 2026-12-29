import { patchTown, useTownStore } from '../state/useTownStore';
import type { TownClient } from './townClient';

/** 使用身边的东西：按 E、点提示按钮或锁定鼠标时按右键 */
export const interact = (town: TownClient): void => {
  const { nearby, nearbyId } = useTownStore.getState();
  if (!nearby) return;
  if (nearby === 'gate') town.transit();
  else if (nearby === 'ruin') town.remember();
  else if (nearby === 'seat') town.sit();
  else if (nearby === 'artifact') patchTown({ inspectedArtifactId: nearbyId, inspectedId: null });
  else patchTown({ panel: nearby });
};
