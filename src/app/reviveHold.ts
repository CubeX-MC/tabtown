import { showToast, useTownStore } from '../state/useTownStore';
import type { TownClient } from './townClient';

/** Single shared hold duration for reviving a downed neighbour. */
export const REVIVE_HOLD_MS = 1_500;
const TICK_MS = 40;

let timer: ReturnType<typeof setInterval> | null = null;
let startedAt = 0;
let progress = 0;
let targetId: string | null = null;
const listeners = new Set<() => void>();

const emit = (): void => {
  for (const listener of listeners) listener();
};

const clearTimer = (): void => {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
};

export const getReviveHoldProgress = (): number => progress;

export const subscribeReviveHold = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const isReviveHoldActive = (): boolean => timer !== null;

export const cancelReviveHold = (): void => {
  clearTimer();
  targetId = null;
  startedAt = 0;
  if (progress !== 0) {
    progress = 0;
    emit();
  }
};

/**
 * Start the one and only 1.5s revive hold. Repeated presses cannot stack timers;
 * releasing the pointer/key or walking away (nearby target changes) cancels it.
 */
export const startReviveHold = (town: TownClient): void => {
  if (timer !== null) return;
  const state = useTownStore.getState();
  if (state.nearby !== 'revive') return;
  startedAt = Date.now();
  targetId = state.nearbyId ?? null;
  progress = 0;
  emit();
  timer = setInterval(() => {
    const current = useTownStore.getState();
    if (current.nearby !== 'revive' || (current.nearbyId ?? null) !== targetId) {
      cancelReviveHold();
      return;
    }
    const next = Math.min(1, (Date.now() - startedAt) / REVIVE_HOLD_MS);
    progress = next;
    emit();
    if (next < 1) return;
    clearTimer();
    progress = 0;
    targetId = null;
    startedAt = 0;
    emit();
    const err = town.reviveNearest();
    if (err) showToast(err);
  }, TICK_MS);
};
