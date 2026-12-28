/** 画质分档。默认按设备自动选“一般”或“低”，跟不上时自动降；“超高”只在用户自己打开时启用。 */
export type QualityLevel = 'low' | 'normal' | 'ultra';
export type QualityChoice = 'auto' | QualityLevel;

export interface QualityProfile {
  maxDpr: number;
  /** 阴影贴图边长，0 为不画阴影 */
  shadow: number;
  /** 每个区块的草丛数 */
  tufts: number;
  /** 每丛几片叶子 */
  blades: number;
  motes: number;
  hasLeafCards: boolean;
  /** 高动态范围、角落遮蔽与泛光 */
  hasPost: boolean;
}
export const PROFILES: Record<QualityLevel, QualityProfile> = {
  low: { maxDpr: 1, shadow: 0, tufts: 0, blades: 0, motes: 0, hasLeafCards: false, hasPost: false },
  normal: { maxDpr: 1.5, shadow: 2048, tufts: 11_000, blades: 5, motes: 220, hasLeafCards: false, hasPost: false },
  ultra: { maxDpr: 2, shadow: 4096, tufts: 30_000, blades: 12, motes: 420, hasLeafCards: true, hasPost: true },
};

const KEY = 'tabtown-quality';
const CHOICES: readonly QualityChoice[] = ['auto', 'low', 'normal', 'ultra'];
export const loadQuality = (): QualityChoice => {
  try {
    const saved = localStorage.getItem(KEY) as QualityChoice | null;
    return saved && CHOICES.includes(saved) ? saved : 'auto';
  } catch {
    return 'auto';
  }
};
export const saveQuality = (choice: QualityChoice): void => {
  try { localStorage.setItem(KEY, choice); } catch { /* 隐私模式下只在本次有效 */ }
};
/** 触屏设备通常散热与显存都紧张，自动时从低档开始 */
export const levelFor = (choice: QualityChoice, isCoarse: boolean): QualityLevel => {
  if (choice !== 'auto') return choice;
  return isCoarse ? 'low' : 'normal';
};
