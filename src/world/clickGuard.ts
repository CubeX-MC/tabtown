/**
 * P1-10：世界点击回调的统一守卫。
 * 拖动画面超过 6px 不是点击；建造模式下点击用于摆放/拆除，不触发“打开面板/查看”回调。
 */
import { useTownStore } from '../state/useTownStore';

export const CLICK_DRAG_TOLERANCE_PX = 6;

export interface WorldClickLike {
  /** R3F 事件：按下到松开的指针位移（像素）。 */
  delta?: number;
}

/** 指针手势先于场景的 click 回调：点中角色或气泡后认领这次点击，免得视线后方的物件再把名片顶掉。 */
let isClaimed = false;
export const claimWorldClick = (): void => {
  isClaimed = true;
};
export const releaseWorldClick = (): void => {
  isClaimed = false;
};

export const allowWorldClick = (event: WorldClickLike): boolean => {
  if (isClaimed) return false;
  if ((event.delta ?? 0) > CLICK_DRAG_TOLERANCE_PX) return false;
  return !useTownStore.getState().isBuilding;
};
