import type { TownClient } from '../../app/townClient';
import { isBrowserShortcut, isKeyCode, MOVEMENT_VECTORS } from '../../state/keymap';
import { isInputFocused } from '../../state/ux';
import { chooseCameraMode, cycleCameraMode, patchTown, useTownStore } from '../../state/useTownStore';

/** 用键盘逐个切换按钮的人按空格是想按下按钮，不是跳 */
const isKeyboardOnButton = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && target.matches('button:focus-visible, [role="button"]:focus-visible, summary:focus-visible');

export const toggleView = (): void => {
  cycleCameraMode();
};

export const toggleIso25d = (): void => {
  const { cameraMode } = useTownStore.getState();
  chooseCameraMode(cameraMode === '2.5d' ? '3d' : '2.5d');
};

export const toggleObserver = (): void => {
  const { cameraMode } = useTownStore.getState();
  chooseCameraMode(cameraMode === 'overview' ? '2.5d' : 'overview');
};

/** 统一四预设循环切换：2.5D → 3D → 第一人称 → 俯瞰 → 2.5D */
export const cycleRenderView = (): void => {
  cycleCameraMode();
};

/**
 * 键盘：移动、Shift 冲刺、C 蹲、空格跳（空中按住滑翔）、V 换视角、O 直达俯瞰、+/- 微调缩放、X 动作。
 * 键位一律来自 `state/keymap.ts`（P1-3）；带 Ctrl/Meta/Alt 的组合键原样放行给浏览器（P1-13）。
 */
export const attachKeyboard = (town: TownClient, onZoomStep?: (factor: number) => void) => {
  const pressed = new Set<string>();
  let crouchToggle = false;
  let shiftHeld = false;
  let spaceHeld = false;
  const { controls } = town.body;

  const syncCrouch = () => {
    controls.isCrouching = crouchToggle;
  };
  const clear = () => {
    pressed.clear();
    controls.isRunning = false;
    shiftHeld = false;
    spaceHeld = false;
    crouchToggle = false;
    controls.isCrouching = false;
    controls.isGliding = false;
  };
  const isLeadingHaul = () =>
    useTownStore.getState().activeHauls.some((h) => h.leaderId === town.peerId);
  const act = (e: KeyboardEvent): boolean => {
    const { panel } = useTownStore.getState();
    if (e.repeat || (panel !== 'none' && panel !== 'debug')) return isKeyCode('jump', e.code);
    if (isLeadingHaul()) {
      if (isKeyCode('haulRotateCw', e.code)) {
        town.rotateHaul(e.shiftKey ? Math.PI / 12 : Math.PI / 4);
        return true;
      }
      if (isKeyCode('rotateBuild', e.code)) {
        town.rotateHaul(e.shiftKey ? -Math.PI / 12 : -Math.PI / 4);
        return true;
      }
      if (isKeyCode('interact', e.code)) {
        town.snapHaulFacing();
        return true;
      }
      if (isKeyCode('haulRaise', e.code)) {
        town.nudgeHaulOffset(0.6);
        return true;
      }
      if (isKeyCode('haulLower', e.code)) {
        town.nudgeHaulOffset(-0.6);
        return true;
      }
    }
    if (isKeyCode('jump', e.code)) {
      if (useTownStore.getState().cameraMode === 'overview') return true;
      town.touch();
      town.body.jump();
      controls.isGliding = true;
      return true;
    }
    if (isKeyCode('cycleView', e.code)) { toggleView(); return true; }
    if (isKeyCode('toggleOverview', e.code)) { toggleObserver(); return true; }
    if (isKeyCode('poseMenu', e.code)) { patchTown((s) => ({ isPoseMenuOpen: !s.isPoseMenuOpen })); return true; }
    if (isKeyCode('zoomIn', e.code) || isKeyCode('zoomOut', e.code)) {
      const mode = useTownStore.getState().cameraMode;
      if (mode === '2.5d' || mode === 'overview') {
        onZoomStep?.(isKeyCode('zoomIn', e.code) ? 0.88 : 1.14);
        return true;
      }
      return false;
    }
    return false;
  };
  const onDown = (e: KeyboardEvent) => {
    // P1-13：Ctrl/Meta/Alt 组合键（Ctrl+F/C/V/加减号/W 等）全部交还浏览器。
    if (isBrowserShortcut(e)) return;
    const st = useTownStore.getState();
    const { panel } = st;
    if (
      st.isArchiveMintOpen
      || st.isChronicleOpen
      || !!st.inspectedRelicId
      || !!st.mediaStationId
      || !!st.stationModalId
      || !!st.containerModalId
      || isInputFocused(e.target, document.activeElement, panel)
    ) return;
    if (e.code.startsWith('Shift')) {
      shiftHeld = true;
      const vitals = useTownStore.getState();
      if (vitals.cameraMode === 'overview') {
        controls.isRunning = false;
        e.preventDefault();
        return;
      }
      const canSprint = vitals.hp >= 30 && vitals.hunger >= 30 && vitals.vitalState !== 'downed' && !controls.isCrouching;
      controls.isRunning = canSprint;
      if (!canSprint && !e.repeat) town.hintSprintLock?.();
      return;
    }
    if (isKeyCode('jump', e.code) && !isKeyboardOnButton(e.target)) {
      spaceHeld = true;
      if (useTownStore.getState().cameraMode === 'overview') {
        e.preventDefault();
        return;
      }
    }
    if (isKeyCode('crouch', e.code) && !e.repeat) {
      crouchToggle = !crouchToggle;
      syncCrouch();
      e.preventDefault();
      return;
    }
    if (isKeyCode('jump', e.code) && isKeyboardOnButton(e.target)) return;
    if (isLeadingHaul() && (isKeyCode('haulRaise', e.code) || isKeyCode('haulLower', e.code))) {
      if (act(e)) e.preventDefault();
      return;
    }
    // P1-11：非模态侧栏（物件检查面板）打开时仍可用 WASD 走动；一按移动键就自动收起侧栏。
    if ((e.code in MOVEMENT_VECTORS) && useTownStore.getState().inspectedArtifactId) {
      patchTown({ inspectedArtifactId: null });
    }
    if (!(e.code in MOVEMENT_VECTORS)) {
      if (act(e)) e.preventDefault();
      return;
    }
    e.preventDefault();
    pressed.add(e.code);
  };
  const onUp = (e: KeyboardEvent) => {
    pressed.delete(e.code);
    if (e.code.startsWith('Shift')) {
      shiftHeld = false;
      controls.isRunning = false;
    }
    if (isKeyCode('jump', e.code)) {
      spaceHeld = false;
      controls.isGliding = false;
    }
  };

  window.addEventListener('keydown', onDown);
  window.addEventListener('keyup', onUp);
  window.addEventListener('blur', clear);
  window.addEventListener('focusin', clear);
  return {
    /** 相对镜头的移动方向，已并入触屏摇杆 */
    read: () => {
      const moves = [...pressed].map((code) => MOVEMENT_VECTORS[code]!);
      return {
        right: moves.reduce((sum, [x]) => sum + x, 0) + town.joystick.x,
        forward: moves.reduce((sum, [, z]) => sum + z, 0) + town.joystick.y,
        isSpaceHeld: spaceHeld,
        isShiftHeld: shiftHeld,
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
    },
  };
};
