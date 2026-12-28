import type { PlotHit } from './plotPick';

/** 鼠标在地面的投影点与指着的方块，供建造预览每帧读取（非响应式） */
export const pointer: { x: number; z: number; isValid: boolean; plot: PlotHit | null } = { x: 0, z: 0, isValid: false, plot: null };
