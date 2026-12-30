import type { TownClient } from '../../app/townClient';
import { isInputFocused } from '../../state/ux';
import { patchTown, useTownStore } from '../../state/useTownStore';

export const isTypingTarget = (target: EventTarget | null): boolean =>
  isInputFocused(target, target, 'none');
/** 用键盘逐个切换按钮的人按空格是想按下按钮，不是跳 */
const isKeyboardOnButton = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && target.matches('button:focus-visible, [role="button"]:focus-visible, summary:focus-visible');

const MOVES: Record<string, readonly [number, number]> = {
  KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};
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

/** 单按钮切换 2.5D 固定视角箱庭与 3D 自由视角 */
export const cycleRenderView = (): void => {
  const { viewMode } = useTownStore.getState();
  patchTown({
    viewMode: viewMode === 'iso25d' ? 'visitor' : 'iso25d',
    isFirstPerson: false,
  });
};

/** 键盘：移动、Shift 冲刺、Ctrl 或 C 蹲、空格跳（空中按住滑翔）、V 换视角（含上帝观测）、O 直达观测、X 动作 */
export const attachKeyboard = (town: TownClient) => {
  const pressed = new Set<string>();
  let crouchToggle = false;
  let ctrlHeld = false;
  const { controls } = town.body;

  const syncCrouch = () => {
    controls.isCrouching = ctrlHeld || crouchToggle;
  };
  const clear = () => {
    pressed.clear();
    controls.isRunning = false;
    ctrlHeld = false;
    crouchToggle = false;
    controls.isCrouching = false;
    controls.isGliding = false;
  };
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    // Confirm only while crouched, so Ctrl+W during a sneak does not close the tab silently.
    if (!controls.isCrouching) return;
    e.preventDefault();
    e.returnValue = '';
  };
  const isLeadingHaul = () =>
    useTownStore.getState().activeHauls.some((h) => h.leaderId === town.peerId);
  const act = (e: KeyboardEvent): boolean => {
    const { panel } = useTownStore.getState();
    if (e.repeat || (panel !== 'none' && panel !== 'debug')) return e.code === 'Space';
    if (isLeadingHaul()) {
      switch (e.code) {
        case 'KeyQ':
          town.rotateHaul(e.shiftKey ? Math.PI / 12 : Math.PI / 4);
          return true;
        case 'KeyR':
          town.rotateHaul(e.shiftKey ? -Math.PI / 12 : -Math.PI / 4);
          return true;
        case 'KeyF':
          town.snapHaulFacing();
          return true;
        case 'ArrowUp':
          town.nudgeHaulOffset(0.6);
          return true;
        case 'ArrowDown':
          town.nudgeHaulOffset(-0.6);
          return true;
        default:
          break;
      }
    }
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
      default: return false;
    }
  };
  const onDown = (e: KeyboardEvent) => {
    const { panel } = useTownStore.getState();
    if (isInputFocused(e.target, document.activeElement, panel)) return;
    if (e.code.startsWith('Shift')) {
      const vitals = useTownStore.getState();
      const canSprint = vitals.hp >= 30 && vitals.hunger >= 30 && vitals.vitalState !== 'downed' && !controls.isCrouching;
      controls.isRunning = canSprint;
      if (!canSprint && !e.repeat) town.hintSprintLock?.();
      return;
    }
    if (e.code === 'ControlLeft' || e.code === 'ControlRight') {
      ctrlHeld = true;
      syncCrouch();
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyC' && !e.repeat) {
      crouchToggle = !crouchToggle;
      syncCrouch();
      e.preventDefault();
      return;
    }
    if (e.metaKey || e.altKey || (e.code === 'Space' && isKeyboardOnButton(e.target))) return;
    if (isLeadingHaul() && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) {
      if (act(e)) e.preventDefault();
      return;
    }
    if (!(e.code in MOVES)) {
      if (act(e)) e.preventDefault();
      return;
    }
    e.preventDefault();
    pressed.add(e.code);
  };
  const onUp = (e: KeyboardEvent) => {
    pressed.delete(e.code);
    if (e.code.startsWith('Shift')) controls.isRunning = false;
    if (e.code === 'ControlLeft' || e.code === 'ControlRight') {
      ctrlHeld = false;
      syncCrouch();
    }
    if (e.code === 'Space') controls.isGliding = false;
  };

  window.addEventListener('keydown', onDown);
  window.addEventListener('keyup', onUp);
  window.addEventListener('blur', clear);
  window.addEventListener('focusin', clear);
  window.addEventListener('beforeunload', onBeforeUnload);
  return {
    /** 相对镜头的移动方向，已并入触屏摇杆 */
    read: () => {
      const moves = [...pressed].map((code) => MOVES[code]!);
      return {
        right: moves.reduce((sum, [x]) => sum + x, 0) + town.joystick.x,
        forward: moves.reduce((sum, [, z]) => sum + z, 0) + town.joystick.y,
        isRunning: (() => {
          const want = controls.isRunning || Math.hypot(town.joystick.x, town.joystick.y) > 0.97;
          if (!want) return false;
          const vitals = useTownStore.getState();
          return vitals.hp >= 30 && vitals.hunger >= 30 && vitals.vitalState !== 'downed' && !controls.isCrouching;
        })(),
      };
    },
    detach: () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', clear);
      window.removeEventListener('focusin', clear);
      window.removeEventListener('beforeunload', onBeforeUnload);
    },
  };
};
