/** 视角操作方式：mc 为点一下画面后鼠标直接转视角，drag 为按住拖动 */
export type ControlScheme = 'mc' | 'drag';
const KEY = 'tabtown-controls';

const hasMouse = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;
export const loadControls = (): ControlScheme => {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'mc' || saved === 'drag') return saved;
  } catch { /* 读不到就用默认 */ }
  return hasMouse() ? 'mc' : 'drag';
};
export const saveControls = (scheme: ControlScheme): void => {
  try { localStorage.setItem(KEY, scheme); } catch { /* 隐私模式下只在本次有效 */ }
};
