/**
 * P3-9 — Pointer-lock release / automatic relock policy.
 *
 * Pure decision helpers (no DOM) used by `lockedMouse.ts`:
 * - `isPointerLockBlocked`: a blocking panel / overlay currently owns the screen.
 * - `shouldRelockPointerLock`: a blocked→unblocked transition in 3D/1P `mc` mode should
 *   synchronously re-request pointer lock inside the closing key / click gesture.
 * - `createPointerLockRestorer`: stateful transition machine that arms when an overlay opens
 *   while the canvas is pointer-locked, and relocks once that overlay closes — but never if
 *   the pointer had been released intentionally (Esc while no overlay was open, Alt peek).
 *
 * Overlay state lives in the zustand store, so both key closes (Esc/E/F…) and click closes
 * (modal ×, backdrop, close-panel buttons) are observed through the single store subscription,
 * including modals that call `stopPropagation()` on their own listeners.
 */
import type { ControlScheme } from '../../state/controls';
import type { PointerLockGuardState } from '../../state/cameraMode';
import { isMcCameraMode, shouldReleasePointerLock } from '../../state/cameraMode';

export interface PointerLockPolicyState extends PointerLockGuardState {
  controls: ControlScheme;
}

/** True while any panel, modal, drawer, sheet, stage or postcard blocks the pointer-locked camera. */
export const isPointerLockBlocked = (s: PointerLockGuardState): boolean =>
  (s.panel !== 'none' && s.panel !== 'debug')
  || s.isPoseMenuOpen
  || s.isChatSheetOpen
  || s.isCraftOpen
  || s.isChronicleOpen
  || s.isArchiveMintOpen
  || !!s.inspectedArtifactId
  || !!s.inspectedRelicId
  || !!s.inspectedId
  || !!s.mediaStationId
  || !!s.stationModalId
  || !!s.containerModalId
  || !!s.postcard;

export interface PointerLockRelockContext {
  /** Coarse pointer / narrow viewport — never request pointer lock. */
  isTouch: boolean;
  /** True when the pointer was locked as the overlay opened and only released because of it. */
  wasLockedBeforeOverlay: boolean;
}

/**
 * Decide whether a blocked→unblocked store transition should re-request pointer lock.
 * Never relocks while still blocked, on touch, with `drag` controls, in 2.5D/overview,
 * or when the pointer was intentionally released (Esc with no overlay open / Alt peek).
 */
export const shouldRelockPointerLock = (
  s: PointerLockPolicyState,
  before: PointerLockPolicyState,
  ctx: PointerLockRelockContext,
): boolean => {
  if (ctx.isTouch || !ctx.wasLockedBeforeOverlay) return false;
  if (!isMcCameraMode(s.cameraMode)) return false;
  if (s.controls !== 'mc') return false;
  if (isPointerLockBlocked(s) || !isPointerLockBlocked(before)) return false;
  return true;
};

export type PointerLockTransition = 'none' | 'release' | 'relock';

export interface PointerLockTransitionContext {
  /** Whether the canvas currently holds pointer lock at the moment of the store update. */
  isLocked: boolean;
  isTouch: boolean;
}

export interface PointerLockRestorer {
  /** Feed every store update; returns the pointer-lock action to perform synchronously. */
  onStoreChange(
    s: PointerLockPolicyState,
    before: PointerLockPolicyState,
    ctx: PointerLockTransitionContext,
  ): PointerLockTransition;
  /** Pointer lock was lost while no overlay blocks the camera (intentional Esc / Alt) — disarm. */
  onPointerLockLost(): void;
  /** True when an open overlay auto-released the pointer and closing it should restore lock. */
  isArmed(): boolean;
}

export const createPointerLockRestorer = (): PointerLockRestorer => {
  let armed = false;
  return {
    isArmed: () => armed,
    onPointerLockLost: () => { armed = false; },
    onStoreChange(s, before, ctx) {
      const blockedNow = isPointerLockBlocked(s);
      const blockedBefore = isPointerLockBlocked(before);
      const shouldRelease = shouldReleasePointerLock(s, before) || s.controls !== before.controls;

      // Overlay closed: relock only when it had captured an active lock and the player is still
      // in a desktop 3D/1P `mc` view. Otherwise fall back to the normal release decision.
      if (blockedBefore && !blockedNow) {
        const relock = shouldRelockPointerLock(s, before, {
          isTouch: ctx.isTouch,
          wasLockedBeforeOverlay: armed,
        });
        armed = false;
        if (relock) return 'relock';
        return shouldRelease ? 'release' : 'none';
      }

      // Overlay opened while the pointer was locked → arm restoration for the eventual close.
      if (blockedNow && !blockedBefore && ctx.isLocked && !ctx.isTouch) armed = true;

      if (shouldRelease) {
        // Switching view / control scheme outside an overlay drops any stale restoration.
        if (!blockedNow) armed = false;
        return 'release';
      }
      return 'none';
    },
  };
};
