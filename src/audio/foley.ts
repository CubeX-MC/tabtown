/**
 * Zero-dependency procedural Web Audio API foley synthesizer.
 * Shares the gesture-safe `soundContext()` policy in `src/state/audioState.ts`:
 * emits zero warnings before user activation or in headless/Node environments.
 */
import { isSoundAudible, masterOutput, noiseOf, soundContext } from '../state/audioState';

export const DEFAULT_FOLEY_VOLUME = 0.35;
const VOLUME_KEY = 'tabtown-audio-vol';

let cachedVol: number | null = null;
export const getMasterVolume = (): number => {
  if (cachedVol !== null) return cachedVol;
  try {
    const raw = localStorage.getItem(VOLUME_KEY);
    const parsed = raw ? Number(raw) : Number.NaN;
    cachedVol = Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : DEFAULT_FOLEY_VOLUME;
  } catch {
    cachedVol = DEFAULT_FOLEY_VOLUME;
  }
  return cachedVol;
};

export const setMasterVolume = (next: number): void => {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(next) ? next : DEFAULT_FOLEY_VOLUME));
  cachedVol = clamped;
  try { localStorage.setItem(VOLUME_KEY, String(clamped)); } catch { /* ignore */ }
};

/** Classify ground surface locally for footsteps (zero core edits). */
export const surfaceKindAt = (x: number, z: number): 'stone' | 'grass' => {
  const cx = Math.round(x / 64) * 64;
  const cz = Math.round(z / 64) * 64;
  const lx = x - cx;
  const lz = z - cz;
  const isTown = cx === 0 && cz === 0;
  const plazaR = isTown ? 13 : 6.5;
  if (Math.hypot(lx, lz) <= plazaR) return 'stone';
  if (Math.min(Math.abs(lx), Math.abs(lz)) <= 2.6) return 'stone';
  return 'grass';
};

const safeOutput = (): { ctx: AudioContext; out: AudioNode } | null => {
  if (!isSoundAudible()) return null;
  try {
    const ctx = soundContext();
    if (!ctx || ctx.state === 'closed') return null;
    const out = masterOutput(ctx);
    if (!out) return null;
    if (ctx.state === 'suspended') {
      const pending = ctx.resume?.();
      if (pending && typeof pending.catch === 'function') void pending.catch(() => { /* ignore autoplay restriction */ });
    }
    return { ctx, out };
  } catch {
    return null;
  }
};

const playTone = (
  ctx: AudioContext,
  out: AudioNode,
  opts: { type: OscillatorType; from: number; to: number; dur: number; gain: number; delay?: number },
): void => {
  const t0 = ctx.currentTime + (opts.delay ?? 0);
  const t1 = t0 + opts.dur;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(opts.gain * getMasterVolume(), t0 + Math.min(0.012, opts.dur * 0.25));
  g.gain.exponentialRampToValueAtTime(0.0001, t1);
  g.connect(out);
  const osc = ctx.createOscillator();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.from, t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.to), t1);
  osc.connect(g);
  osc.start(t0);
  osc.stop(t1 + 0.01);
};

const playNoise = (
  ctx: AudioContext,
  out: AudioNode,
  opts: { filter: BiquadFilterType; from: number; to: number; dur: number; gain: number; q?: number; delay?: number },
): void => {
  const t0 = ctx.currentTime + (opts.delay ?? 0);
  const t1 = t0 + opts.dur;
  const src = ctx.createBufferSource();
  src.buffer = noiseOf(ctx);
  const f = ctx.createBiquadFilter();
  f.type = opts.filter;
  f.Q.value = opts.q ?? 1.2;
  f.frequency.setValueAtTime(opts.from, t0);
  f.frequency.exponentialRampToValueAtTime(Math.max(40, opts.to), t1);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(opts.gain * getMasterVolume(), t0 + Math.min(0.015, opts.dur * 0.3));
  g.gain.exponentialRampToValueAtTime(0.0001, t1);
  src.connect(f).connect(g).connect(out);
  src.start(t0);
  src.stop(t1 + 0.02);
};

/** Soft footsteps: crisp stone tap on plaza/road vs brushy rustle on meadow grass. */
export const playFootstep = (surface: 'stone' | 'grass', sprint = false): void => {
  const audio = safeOutput();
  if (!audio) return;
  const { ctx, out } = audio;
  const mult = sprint ? 1.25 : 0.85;
  const jitter = 0.92 + Math.random() * 0.16;
  if (surface === 'stone') {
    playNoise(ctx, out, { filter: 'bandpass', from: 1350 * jitter, to: 680 * jitter, dur: 0.045, gain: 0.14 * mult, q: 2.2 });
    playTone(ctx, out, { type: 'triangle', from: 165 * jitter, to: 90, dur: 0.04, gain: 0.08 * mult });
  } else {
    playNoise(ctx, out, { filter: 'bandpass', from: 820 * jitter, to: 420 * jitter, dur: 0.068, gain: 0.11 * mult, q: 0.85 });
  }
};

/** Crisp wooden ratchet click on `Q/R` rotate & double-tick on `F` cardinal snap. */
export const playHaulRotate = (snap = false): void => {
  const audio = safeOutput();
  if (!audio) return;
  const { ctx, out } = audio;
  playTone(ctx, out, { type: 'triangle', from: snap ? 460 : 380, to: 210, dur: 0.055, gain: 0.24 });
  playNoise(ctx, out, { filter: 'bandpass', from: 1600, to: 900, dur: 0.032, gain: 0.16, q: 2.0 });
  if (snap) {
    playTone(ctx, out, { type: 'triangle', from: 580, to: 280, dur: 0.05, gain: 0.2, delay: 0.055 });
  }
};

/** Warm cushioned wooden thud when dropping an artifact (`finish_haul`). */
export const playHaulDrop = (): void => {
  const audio = safeOutput();
  if (!audio) return;
  const { ctx, out } = audio;
  playTone(ctx, out, { type: 'sine', from: 170, to: 58, dur: 0.16, gain: 0.42 });
  playNoise(ctx, out, { filter: 'lowpass', from: 540, to: 180, dur: 0.11, gain: 0.24 });
};

/** Soft wooden creak strain cue when unable to rotate/move a heavy landmark (`!canMove`). */
export const playHaulStrain = (): void => {
  const audio = safeOutput();
  if (!audio) return;
  const { ctx, out } = audio;
  playTone(ctx, out, { type: 'sawtooth', from: 125, to: 96, dur: 0.17, gain: 0.1 });
  playNoise(ctx, out, { filter: 'bandpass', from: 420, to: 260, dur: 0.14, gain: 0.12, q: 4.5 });
};

/** Soft paper page-turn rustle when opening a book, lectern, or bookshelf. */
export const playPaperRustle = (): void => {
  const audio = safeOutput();
  if (!audio) return;
  const { ctx, out } = audio;
  playNoise(ctx, out, { filter: 'bandpass', from: 1900, to: 720, dur: 0.16, gain: 0.18, q: 1.0 });
  playNoise(ctx, out, { filter: 'highpass', from: 1400, to: 2400, dur: 0.12, gain: 0.08, delay: 0.04 });
};

/** Gentle water splash + bright bell chime on crop watering & fountain wish. */
export const playWaterChime = (): void => {
  const audio = safeOutput();
  if (!audio) return;
  const { ctx, out } = audio;
  playNoise(ctx, out, { filter: 'bandpass', from: 1100, to: 480, dur: 0.14, gain: 0.16, q: 1.8 });
  playTone(ctx, out, { type: 'sine', from: 660, to: 655, dur: 0.36, gain: 0.2, delay: 0.04 });
  playTone(ctx, out, { type: 'sine', from: 990, to: 985, dur: 0.28, gain: 0.12, delay: 0.1 });
};

/** Bright hollow wooden marimba pop on crop harvest. */
export const playHarvestPop = (): void => {
  const audio = safeOutput();
  if (!audio) return;
  const { ctx, out } = audio;
  playTone(ctx, out, { type: 'sine', from: 320, to: 620, dur: 0.095, gain: 0.26 });
  playTone(ctx, out, { type: 'triangle', from: 640, to: 520, dur: 0.12, gain: 0.16, delay: 0.04 });
};

/** Warm major triad mini-chord on animal breeding/feeding or reviving a player. */
export const playWarmChord = (): void => {
  const audio = safeOutput();
  if (!audio) return;
  const { ctx, out } = audio;
  playTone(ctx, out, { type: 'triangle', from: 523.25, to: 523.25, dur: 0.42, gain: 0.16, delay: 0 });
  playTone(ctx, out, { type: 'triangle', from: 659.25, to: 659.25, dur: 0.46, gain: 0.14, delay: 0.06 });
  playTone(ctx, out, { type: 'triangle', from: 783.99, to: 783.99, dur: 0.52, gain: 0.13, delay: 0.12 });
};

/** Crisp lantern mechanical click + soft warm swell when lit. */
export const playLampClick = (lit: boolean): void => {
  const audio = safeOutput();
  if (!audio) return;
  const { ctx, out } = audio;
  playTone(ctx, out, { type: 'square', from: lit ? 680 : 420, to: lit ? 440 : 210, dur: 0.032, gain: 0.12 });
  if (lit) {
    playTone(ctx, out, { type: 'sine', from: 392, to: 523, dur: 0.22, gain: 0.14, delay: 0.03 });
  }
};

/** Gentle nostalgic vinyl needle-drop click & micro-thump on Gramophone disc insert. */
export const playVinylNeedle = (): void => {
  const audio = safeOutput();
  if (!audio) return;
  const { ctx, out } = audio;
  playTone(ctx, out, { type: 'sine', from: 140, to: 52, dur: 0.09, gain: 0.26 });
  playNoise(ctx, out, { filter: 'highpass', from: 2600, to: 1800, dur: 0.05, gain: 0.18, delay: 0.02 });
  playNoise(ctx, out, { filter: 'highpass', from: 3200, to: 2100, dur: 0.028, gain: 0.1, delay: 0.11 });
};

/** Crisp wooden tap + bright golden shimmer on held-material artifact repair. */
export const playRepairChime = (): void => {
  const audio = safeOutput();
  if (!audio) return;
  const { ctx, out } = audio;
  playTone(ctx, out, { type: 'triangle', from: 290, to: 165, dur: 0.06, gain: 0.22 });
  playTone(ctx, out, { type: 'sine', from: 587.33, to: 587.33, dur: 0.28, gain: 0.16, delay: 0.04 });
  playTone(ctx, out, { type: 'sine', from: 880, to: 880, dur: 0.34, gain: 0.14, delay: 0.1 });
};
