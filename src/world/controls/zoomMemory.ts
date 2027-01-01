/**
 * P3-9 — Per-view camera zoom memory.
 *
 * - `2.5d`: isometric orbit distance in metres (`ISO_DIST_MIN..ISO_DIST_MAX`), default `31`.
 * - `overview`: spectator distance derived from altitude via `rig.dist = observerPos.y / 0.85`;
 *   the remembered distance is clamped so altitude stays inside `OVERVIEW_Y_MIN..OVERVIEW_Y_MAX`
 *   (`10..48 m` → `11.76..56.47`), default `32` (= 27.2 m).
 * - `3d` always uses the fixed `THIRD_PERSON_DIST` (4.2 m) and `1p` has no zoom, so neither
 *   owns a memory slot.
 *
 * Pure module (no DOM / React / Three.js) so the memory + clamping can be unit tested in Node.
 */
import type { CameraMode } from '../../state/cameraMode';
import { OVERVIEW_Y_MAX, OVERVIEW_Y_MIN } from '../directActions';

export type ZoomMemoryMode = '2.5d' | 'overview';
export type ZoomDistances = Record<ZoomMemoryMode, number>;

export const ISO_DIST_MIN = 18;
export const ISO_DIST_MAX = 48;
export const ISO_DEFAULT_DIST = 31;
export const OVERVIEW_DEFAULT_DIST = 32;
/** `observerPos.y = rig.dist * 0.85` — the altitude mapping used by the overview spectator camera. */
export const OVERVIEW_ALTITUDE_PER_DIST = 0.85;
export const OVERVIEW_ALTITUDE_MIN = OVERVIEW_Y_MIN;
export const OVERVIEW_ALTITUDE_MAX = OVERVIEW_Y_MAX;
export const OVERVIEW_DIST_MIN = OVERVIEW_ALTITUDE_MIN / OVERVIEW_ALTITUDE_PER_DIST;
export const OVERVIEW_DIST_MAX = OVERVIEW_ALTITUDE_MAX / OVERVIEW_ALTITUDE_PER_DIST;
export const ZOOM_DEFAULTS: Readonly<ZoomDistances> = {
  '2.5d': ISO_DEFAULT_DIST,
  overview: OVERVIEW_DEFAULT_DIST,
};

const RANGES: Readonly<Record<ZoomMemoryMode, readonly [number, number]>> = {
  '2.5d': [ISO_DIST_MIN, ISO_DIST_MAX],
  overview: [OVERVIEW_DIST_MIN, OVERVIEW_DIST_MAX],
};

/** Altitude in metres → `rig.dist` for the overview spectator camera. */
export const overviewAltitudeToDist = (altitude: number): number => altitude / OVERVIEW_ALTITUDE_PER_DIST;

/** `rig.dist` → actual observer altitude in metres for the overview spectator camera. */
export const overviewDistToAltitude = (dist: number): number => dist * OVERVIEW_ALTITUDE_PER_DIST;

/**
 * Clamp a zoom distance to the view's range. `NaN` (or non-number / missing) falls back to
 * that view's default; `±Infinity` clamps to the max / min bound.
 */
export const clampZoomDistance = (mode: ZoomMemoryMode, value: number): number => {
  const [min, max] = RANGES[mode];
  if (typeof value !== 'number' || Number.isNaN(value)) return ZOOM_DEFAULTS[mode];
  if (value === Number.POSITIVE_INFINITY) return max;
  if (value === Number.NEGATIVE_INFINITY) return min;
  return Math.min(max, Math.max(min, value));
};

/** Create an independent memory seeded with each view's initial default (or a clamped initial value). */
export const createZoomMemory = (initial: Partial<ZoomDistances> = {}): ZoomDistances => ({
  '2.5d': clampZoomDistance('2.5d', initial['2.5d'] ?? ZOOM_DEFAULTS['2.5d']),
  overview: clampZoomDistance('overview', initial.overview ?? ZOOM_DEFAULTS.overview),
});

/** Last remembered distance for a view (clamped on read, so corrupt stored values self-heal). */
export const getZoomDistance = (memory: ZoomDistances, mode: ZoomMemoryMode): number =>
  clampZoomDistance(mode, memory[mode]);

/** Remember a view's distance, clamped to that view's range. Returns the stored value. */
export const setZoomDistance = (memory: ZoomDistances, mode: ZoomMemoryMode, value: number): number => {
  const clamped = clampZoomDistance(mode, value);
  memory[mode] = clamped;
  return clamped;
};

/** Scale a view's remembered distance by `factor` (wheel / pinch / ± keys). Invalid factors are ignored. */
export const scaleZoomDistance = (memory: ZoomDistances, mode: ZoomMemoryMode, factor: number): number => {
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 0) return getZoomDistance(memory, mode);
  return setZoomDistance(memory, mode, getZoomDistance(memory, mode) * factor);
};

/** Map a camera mode to the zoom memory slot it owns (`null` for fixed `3d` and zoom-less `1p`). */
export const zoomModeForCamera = (mode: CameraMode): ZoomMemoryMode | null =>
  mode === '2.5d' || mode === 'overview' ? mode : null;
