/**
 * 右键在镇上是游戏操作。按下时面板可能立刻打开，松开时光标已经在面板（或 <dialog>）上，
 * 所以只在画布上拦截不够：要在 window 上统一判断。
 */
const NATIVE_MENU_SELECTOR = 'input, textarea, select, [contenteditable="true"], a[href]';

export const shouldBlockContextMenu = (input: {
  target: EventTarget | null;
  /** 这次右键是在画布上按下的 */
  startedInWorld: boolean;
  hasSelection: boolean;
}): boolean => {
  if (input.startedInWorld) return true;
  const el = input.target as { closest?: (selector: string) => unknown } | null;
  const wantsNative = typeof el?.closest === 'function' && Boolean(el.closest(NATIVE_MENU_SELECTOR));
  // 打字框（粘贴、拼写）、链接和选中的文字仍用浏览器菜单。
  return !wantsNative && !input.hasSelection;
};

export const attachContextMenuGuard = (canvas: HTMLElement): (() => void) => {
  let startedInWorld = false;
  const onDown = (e: PointerEvent) => {
    startedInWorld = e.button === 2 && e.target === canvas;
  };
  const onContext = (e: MouseEvent) => {
    const hasSelection = Boolean(window.getSelection()?.toString());
    if (shouldBlockContextMenu({ target: e.target, startedInWorld, hasSelection })) e.preventDefault();
    startedInWorld = false;
  };
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('contextmenu', onContext, true);
  return () => {
    window.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('contextmenu', onContext, true);
  };
};
