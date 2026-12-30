/**
 * Dedicated mouse-wheel hotbar controller with trackpad delta accumulation,
 * cooldown debounce, Alt+Wheel zoom bypass, and strict UI scroll isolation.
 */
export const WHEEL_HOTBAR_THRESHOLD = 45;
export const WHEEL_HOTBAR_COOLDOWN_MS = 60;
const LINE_DELTA_PX = 32;
const PAGE_DELTA_PX = 800;

const MODAL_OR_UI_SELECTOR =
  '[role="dialog"], [aria-modal="true"], .modal-backdrop, .chronicle-drawer, .chat, .chat-panel, .chat-log, .settings, .craft-popover, .poses, .mobile-menu-drawer, .build-bar, .actor-card';

export interface ScrollableElementLike {
  scrollHeight?: number;
  clientHeight?: number;
  closest?: (selector: string) => unknown;
  parentElement?: ScrollableElementLike | null;
  tagName?: string;
}

export const isScrollableOrModalTarget = (target: EventTarget | null | undefined): boolean => {
  if (!target || typeof target !== 'object') return false;
  const node = target as ScrollableElementLike;
  if (typeof node.closest === 'function' && node.closest(MODAL_OR_UI_SELECTOR)) return true;
  let cur: ScrollableElementLike | null | undefined = node;
  let depth = 0;
  while (cur && depth < 12) {
    depth += 1;
    const tag = cur.tagName?.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    const sh = cur.scrollHeight ?? 0;
    const ch = cur.clientHeight ?? 0;
    if (sh > ch + 2 && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function' && cur instanceof Element) {
      const oy = window.getComputedStyle(cur).overflowY;
      if (oy === 'auto' || oy === 'scroll') return true;
    }
    cur = cur.parentElement;
  }
  return false;
};

export interface WheelEventLike {
  deltaY: number;
  deltaMode?: number;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  target?: EventTarget | null;
}

export const normalizeWheelDelta = (deltaY: number, deltaMode = 0): number => {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 0;
  if (deltaMode === 1) return deltaY * LINE_DELTA_PX;
  if (deltaMode === 2) return deltaY * PAGE_DELTA_PX;
  return deltaY;
};

export interface WheelHotbarController {
  handle: (event: WheelEventLike, now?: number) => 'hotbar' | 'alt_zoom' | 'ignored';
  reset: () => void;
}

export const createWheelHotbarController = (opts: {
  onStep: (step: 1 | -1) => void;
  threshold?: number;
  cooldownMs?: number;
  isBlocked?: (target: EventTarget | null | undefined) => boolean;
}): WheelHotbarController => {
  const threshold = opts.threshold ?? WHEEL_HOTBAR_THRESHOLD;
  const cooldownMs = opts.cooldownMs ?? WHEEL_HOTBAR_COOLDOWN_MS;
  const isBlocked = opts.isBlocked ?? isScrollableOrModalTarget;
  let accum = 0;
  let lastStepAt = -Infinity;

  return {
    handle: (event, now = performance.now()) => {
      if (isBlocked(event.target)) return 'ignored';
      if (event.ctrlKey || event.metaKey) return 'ignored';
      if (event.altKey) return 'alt_zoom';
      const delta = normalizeWheelDelta(event.deltaY, event.deltaMode ?? 0);
      if (delta === 0) return 'ignored';
      // Reset accumulation when scroll direction reverses for crisp feel.
      if (accum !== 0 && Math.sign(delta) !== Math.sign(accum)) accum = 0;
      accum += delta;
      if (now - lastStepAt < cooldownMs) return 'ignored';
      if (Math.abs(accum) < threshold) return 'ignored';
      const step: 1 | -1 = accum > 0 ? 1 : -1;
      accum = 0;
      lastStepAt = now;
      opts.onStep(step);
      return 'hotbar';
    },
    reset: () => {
      accum = 0;
    },
  };
};
