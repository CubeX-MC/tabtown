import type { PlotHit } from './plotPick';
import type { CrosshairTarget } from './crosshairTarget';

/** 鼠标在地面的投影点与指着的方块/可交互目标，供建造预览与准星每帧读取（非响应式） */
export const pointer: {
  x: number;
  z: number;
  isValid: boolean;
  plot: PlotHit | null;
  isInteractable: boolean;
  mineProgress: number;
  mineScreenX: number;
  mineScreenY: number;
  handSwingAt: number;
  handUseAt: number;
  crosshair: CrosshairTarget | null;
  crosshairHint: string;
} = {
  x: 0,
  z: 0,
  isValid: false,
  plot: null,
  isInteractable: false,
  mineProgress: 0,
  mineScreenX: 0,
  mineScreenY: 0,
  handSwingAt: -10_000,
  handUseAt: -10_000,
  crosshair: null,
  crosshairHint: '',
};
