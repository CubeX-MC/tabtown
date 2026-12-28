/** 图灵迷雾：默认不标明谁是真人、谁由模型操作，留给大家自己猜；主人可以关掉 */
const KEY = 'tabtown-fog';
export const loadFog = (): boolean => {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
};
export const saveFog = (isOn: boolean): void => {
  try { localStorage.setItem(KEY, isOn ? 'on' : 'off'); } catch { /* 隐私模式下只在本次有效 */ }
};
