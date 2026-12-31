/**
 * Pure per-crop frame math for FarmingLayer's Layer-level frame scheduler (P3.4).
 * No three.js / R3F imports: the helpers only read numbers and write rotation fields
 * on a structurally-typed target, so they stay deterministic and unit-testable.
 */

/** Stage re-evaluation cadence (ms) for a crop's visual state. */
export const CROP_CHECK_INTERVAL_MS = 500;
/** Beyond this XZ distance (m) from the camera, crop foliage sway is skipped. */
export const CROP_DETAIL_CULL_M = 45;

/** Foliage sway amplitude (radians) per growth stage; stage 0 (seedling/bare) does not sway. */
export const cropSwayAmplitude = (stage: number): number =>
  stage === 3 ? 0.075 : stage === 2 ? 0.045 : stage === 1 ? 0.025 : 0;

/** True when the crop lies beyond the detail-cull radius from the camera. */
export const isCropDetailCulled = (plotX: number, plotZ: number, camX: number, camZ: number): boolean =>
  Math.hypot(plotX - camX, plotZ - camZ) > CROP_DETAIL_CULL_M;

/** True when the crop's stage view should be re-evaluated at `nowMs` given the last check time. */
export const shouldRefreshCropView = (lastCheckAtMs: number, nowMs: number): boolean =>
  nowMs - lastCheckAtMs >= CROP_CHECK_INTERVAL_MS;

/**
 * Writes the sway rotation onto a foliage group's Euler-like rotation (no allocation).
 * Identical math to the original per-crop useFrame.
 */
export const applyCropSway = (
  rotation: { x: number; z: number },
  elapsedSeconds: number,
  phase: number,
  amp: number,
): void => {
  rotation.z = Math.sin(elapsedSeconds * 1.85 + phase) * amp;
  rotation.x = Math.cos(elapsedSeconds * 1.35 + phase * 0.7) * amp * 0.55;
};
