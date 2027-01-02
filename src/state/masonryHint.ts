import type { ControlScheme } from './controls';

export type MasonryHint = 'locked' | 'needsLock' | 'drag' | 'dragErase' | 'touch' | 'touchErase';

/**
 * 3D/1P 方块搭建底部提示：
 * 锁定 → 触屏 → mc 未锁定 → 拖动模式，与 lockedMouse.ts / freePointer.ts 的实际绑定保持一致。
 */
export const masonryHintOf = (s: {
  isLocked: boolean;
  isTouch: boolean;
  controls: ControlScheme;
  isErasing: boolean;
}): MasonryHint => {
  if (s.isLocked) return 'locked';
  if (s.isTouch) return s.isErasing ? 'touchErase' : 'touch';
  if (s.controls === 'mc') return 'needsLock';
  return s.isErasing ? 'dragErase' : 'drag';
};
