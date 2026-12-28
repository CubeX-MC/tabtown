/** v2.0 默认“开放观测模式”（false = 展示 AgentCard 标识）；用户可随时切换回图灵迷雾（true） */
const KEY = 'tabtown-fog';
export const loadFog = (): boolean => {
  try { return localStorage.getItem(KEY) === 'on'; } catch { return false; }
};
export const saveFog = (isOn: boolean): void => {
  try { localStorage.setItem(KEY, isOn ? 'on' : 'off'); } catch { /* 隐私模式下只在本次有效 */ }
};
