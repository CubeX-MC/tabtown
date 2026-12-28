import type { TownClient } from '../../app/townClient';
import { chooseRenderMode, patchTown, useTownStore } from '../../state/useTownStore';

export const isTypingTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
/** 用键盘逐个切换按钮的人按空格是想按下按钮，不是跳 */
const isKeyboardOnButton = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && target.matches('button:focus-visible, [role="button"]:focus-visible, summary:focus-visible');

const MOVES: Record<string, readonly [number, number]> = {
  KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};
const DOUBLE_TAP_MS = 280;

export const toggleView = (): void =>
  patchTown((s) => {
    if (s.viewMode === 'iso25d') return { viewMode: 'visitor', isFirstPerson: false };
    if (s.viewMode === 'observer') return { viewMode: 'visitor', isFirstPerson: false };
    if (!s.isFirstPerson) return { isFirstPerson: true };
    return { viewMode: 'observer', isFirstPerson: false };
  });

export const toggleIso25d = (): void =>
  patchTown((s) => ({
    viewMode: s.viewMode === 'iso25d' ? 'visitor' : 'iso25d',
    isFirstPerson: false,
  }));

export const toggleObserver = (): void =>
  patchTown((s) => ({
    viewMode: s.viewMode === 'observer' ? 'visitor' : 'observer',
    isFirstPerson: false,
  }));

/** 单按钮循环切换三大渲染视角：2D 像素小镇 → 2.5D 等距箱庭 → 3D 自由视角 */
export const cycleRenderView = (): void => {
  const { renderMode, viewMode } = useTownStore.getState();
  if (renderMode === 'pixel2d') {
    chooseRenderMode('3d');
    patchTown({ viewMode: 'iso25d', isFirstPerson: false });
  } else if (viewMode === 'iso25d') {
    patchTown({ viewMode: 'visitor', isFirstPerson: false });
  } else {
    chooseRenderMode('pixel2d');
    patchTown({ viewMode: 'visitor', isFirstPerson: false });
  }
};

/** 键盘：移动、连按两下前进奔跑、Shift 蹲、空格跳（空中按住滑翔）、V 换视角（含上帝观测）、O 直达观测、X 动作、F 切磋 */
export const attachKeyboard = (town: TownClient) => {
  const pressed = new Set<string>();
  let releasedAt = -Infinity;
  let isRunning = false;
  const { controls } = town.body;

  const clear = () => {
    pressed.clear();
    isRunning = false;
    controls.isCrouching = false;
    controls.isGliding = false;
  };
  const act = (e: KeyboardEvent): boolean => {
    const { panel } = useTownStore.getState();
    if (e.repeat || (panel !== 'none' && panel !== 'debug')) return e.code === 'Space';
    switch (e.code) {
      case 'Space':
        if (useTownStore.getState().viewMode === 'observer') return true;
        town.touch();
        town.body.jump();
        controls.isGliding = true;
        return true;
      case 'KeyV': toggleView(); return true;
      case 'KeyO': toggleObserver(); return true;
      case 'KeyX': patchTown((s) => ({ isPoseMenuOpen: !s.isPoseMenuOpen })); return true;
      case 'KeyF':
        town.touch();
        town.spar.toggle();
        return true;
      default: return false;
    }
  };
  const onDown = (e: KeyboardEvent) => {
    if (isTypingTarget(e.target)) return;
    if (e.code.startsWith('Shift')) controls.isCrouching = true;
    if (e.ctrlKey || e.metaKey || e.altKey || (e.code === 'Space' && isKeyboardOnButton(e.target))) return;
    if (!(e.code in MOVES)) {
      if (act(e)) e.preventDefault();
      return;
    }
    e.preventDefault();
    if (MOVES[e.code]![1] === 1 && !e.repeat) {
      // 从松开算起：走着走着松一下再按住，也能接着跑起来
      if (performance.now() - releasedAt < DOUBLE_TAP_MS) isRunning = true;
    }
    pressed.add(e.code);
  };
  const onUp = (e: KeyboardEvent) => {
    if (pressed.delete(e.code) && MOVES[e.code]![1] === 1) releasedAt = performance.now();
    if (e.code.startsWith('Shift')) controls.isCrouching = false;
    if (e.code === 'Space') controls.isGliding = false;
    if (![...pressed].some((code) => MOVES[code]![1] === 1)) isRunning = false;
  };

  window.addEventListener('keydown', onDown);
  window.addEventListener('keyup', onUp);
  window.addEventListener('blur', clear);
  window.addEventListener('focusin', clear);
  return {
    /** 相对镜头的移动方向，已并入触屏摇杆 */
    read: () => {
      const moves = [...pressed].map((code) => MOVES[code]!);
      return {
        right: moves.reduce((sum, [x]) => sum + x, 0) + town.joystick.x,
        forward: moves.reduce((sum, [, z]) => sum + z, 0) + town.joystick.y,
        isRunning: isRunning || Math.hypot(town.joystick.x, town.joystick.y) > 0.97,
      };
    },
    detach: () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', clear);
      window.removeEventListener('focusin', clear);
    },
  };
};
