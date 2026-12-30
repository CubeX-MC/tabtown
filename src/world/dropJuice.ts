/** Pure presentation-only damped landing squash-and-stretch & drop dust queue. */
export const DROP_BOUNCE_MS = 180;

export interface DropDustEvent {
  x: number;
  z: number;
  radiusM: number;
  at: number;
}

const dropQueue: DropDustEvent[] = [];

export const enqueueDropDust = (x: number, z: number, radiusM = 0.75, now = performance.now()): void => {
  dropQueue.push({ x, z, radiusM, at: now });
  if (dropQueue.length > 16) dropQueue.shift();
};

export const drainDropDust = (): DropDustEvent[] => {
  if (!dropQueue.length) return [];
  return dropQueue.splice(0, dropQueue.length);
};

/** Volume-preserving ~180ms squash-and-stretch bounce: 1 -> 0.92 -> 1.03 -> 1.0. */
export const computeDropSquash = (elapsedMs: number): { sx: number; sy: number; sz: number } => {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs >= DROP_BOUNCE_MS) {
    return { sx: 1, sy: 1, sz: 1 };
  }
  const t = elapsedMs / DROP_BOUNCE_MS;
  let sy = 1;
  if (t < 0.35) {
    const k = t / 0.35;
    sy = 1 - 0.08 * Math.sin(k * Math.PI * 0.5);
  } else if (t < 0.72) {
    const k = (t - 0.35) / 0.37;
    sy = 0.92 + 0.11 * Math.sin(k * Math.PI * 0.5);
  } else {
    const k = (t - 0.72) / 0.28;
    sy = 1.03 - 0.03 * k;
  }
  const inv = 1 / Math.sqrt(Math.max(0.5, sy));
  return { sx: inv, sy, sz: inv };
};
