/**
 * Unified pure-timestamp fading engine (zero DOM, zero Three.js).
 * Shared by environment neglect-fading and Decentralized Lost Media aging.
 */

export type FadeProfile =
  | 'environment'
  | 'relic_shell'
  | 'text_ink'
  | 'midi_tape'
  | 'pointer_freshness';

export type FadeTier = 'fresh' | 'aged' | 'faded' | 'forgotten';

const HOUR_MS = 3_600_000;

export const FADE_HALF_LIFE: Readonly<Record<FadeProfile, number>> = {
  environment: 48 * HOUR_MS,
  relic_shell: 36 * HOUR_MS,
  text_ink: 72 * HOUR_MS,
  midi_tape: 24 * HOUR_MS,
  pointer_freshness: 7 * 24 * HOUR_MS,
};

export interface FadeResult {
  /** Normalized fade value in [0, 1], saturating smoothly via exponential decay. */
  fade01: number;
  /** Non-negative elapsed milliseconds since `lastTouchedAt`. */
  ageMs: number;
  /** Human-readable archival aging tier. */
  tier: FadeTier;
}

export const fadeTierOf = (fade01: number): FadeTier => {
  if (fade01 < 0.25) return 'fresh';
  if (fade01 < 0.55) return 'aged';
  if (fade01 < 0.85) return 'faded';
  return 'forgotten';
};

/**
 * Compute deterministic fade from timestamps only (zero periodic Yjs writes).
 * Formula: `1 - Math.exp(-Math.max(0, nowMs - lastTouchedAt) * Math.LN2 / halfLifeMs)`
 */
export const computeFade = (
  lastTouchedAt: number,
  nowMs: number,
  halfLifeMs: number,
): FadeResult => {
  const safeLast = Number.isFinite(lastTouchedAt) ? lastTouchedAt : nowMs;
  const safeNow = Number.isFinite(nowMs) ? nowMs : safeLast;
  const ageMs = Math.max(0, safeNow - safeLast);
  if (!Number.isFinite(halfLifeMs) || halfLifeMs <= 0) {
    const fade01 = ageMs > 0 ? 1 : 0;
    return { fade01, ageMs, tier: fadeTierOf(fade01) };
  }
  const raw = 1 - Math.exp((-ageMs * Math.LN2) / halfLifeMs);
  const fade01 = Math.min(1, Math.max(0, raw));
  return { fade01, ageMs, tier: fadeTierOf(fade01) };
};

export const computeFadeForProfile = (
  lastTouchedAt: number,
  nowMs: number,
  profile: FadeProfile,
): FadeResult => computeFade(lastTouchedAt, nowMs, FADE_HALF_LIFE[profile]);

/**
 * Pure RGB tinting helper shifting `baseHex` (0xRRGGBB) toward warm archival
 * parchment or dusty stone grey without any Three.js dependency.
 */
export const applyFadeTint = (
  baseHex: number,
  fade01: number,
  warmth = 0.5,
): number => {
  const f = Math.min(1, Math.max(0, Number.isFinite(fade01) ? fade01 : 0));
  const w = Math.min(1, Math.max(0, Number.isFinite(warmth) ? warmth : 0.5));
  const r = (baseHex >> 16) & 0xff;
  const g = (baseHex >> 8) & 0xff;
  const b = baseHex & 0xff;

  // Blend target between dusty grey (0x8e8d8a) and warm parchment (0xd9ccb2)
  const tr = Math.round(0x8e + (0xd9 - 0x8e) * w);
  const tg = Math.round(0x8d + (0xcc - 0x8d) * w);
  const tb = Math.round(0x8a + (0xb2 - 0x8a) * w);

  const strength = f * 0.72;
  const nr = Math.round(r + (tr - r) * strength);
  const ng = Math.round(g + (tg - g) * strength);
  const nb = Math.round(b + (tb - b) * strength);
  return ((nr & 0xff) << 16) | ((ng & 0xff) << 8) | (nb & 0xff);
};

export const hexToCss = (hex: number): string =>
  `#${(hex & 0xffffff).toString(16).padStart(6, '0')}`;
