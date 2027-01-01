/**
 * Zero-dependency spatial ambient Web Audio soundscape:
 * - Filtered pink-noise fountain water murmur (<= 14m)
 * - Gentle campfire crackle bursts near lit hearths / burning stoves (<= 10m)
 * - Ultra-soft daytime breeze crossfading into night crickets
 * - Smooth smart auto-ducking (~35%) whenever a nearby Gramophone is playing
 */
import { isAmbientAudible, masterOutput, onAudioStateChange, soundContext } from '../state/audioState';
import { getMasterVolume } from './foley';

export const FOUNTAIN_HEAR_RADIUS_M = 14;
export const CAMPFIRE_HEAR_RADIUS_M = 10;
export const GRAMOPHONE_DUCK_FACTOR = 0.35;

/** Pure smooth distance attenuation for fountain water murmur (1 -> 0 over 0..14m). */
export const fountainGainAt = (distM: number): number => {
  if (!Number.isFinite(distM) || distM >= FOUNTAIN_HEAR_RADIUS_M) return 0;
  if (distM <= 2) return 1;
  const t = 1 - (distM - 2) / (FOUNTAIN_HEAR_RADIUS_M - 2);
  return Math.max(0, Math.min(1, t * t));
};

/** Pure smooth distance attenuation for campfire crackle (1 -> 0 over 0..10m). */
export const campfireGainAt = (distM: number): number => {
  if (!Number.isFinite(distM) || distM >= CAMPFIRE_HEAR_RADIUS_M) return 0;
  if (distM <= 1.5) return 1;
  const t = 1 - (distM - 1.5) / (CAMPFIRE_HEAR_RADIUS_M - 1.5);
  return Math.max(0, Math.min(1, t * t));
};

/** Pure smart auto-duck factor when a nearby Gramophone is actively playing. */
export const ambientDuckFactor = (gramophonePlaying: boolean): number =>
  gramophonePlaying ? GRAMOPHONE_DUCK_FACTOR : 1;

/** Smooth crossfade between daytime breeze and night crickets from `night01` (0..1). */
export const ambientNightMix = (night01: number): { breeze: number; crickets: number } => {
  const n = Math.max(0, Math.min(1, Number.isFinite(night01) ? night01 : 0));
  return {
    breeze: 1 - n * 0.72,
    crickets: Math.max(0, (n - 0.25) / 0.75),
  };
};

export interface AmbientUpdateInput {
  fountainDistM: number;
  campfireDistM: number;
  night01: number;
  gramophonePlaying: boolean;
}

export interface AmbientSoundscape {
  update: (input: AmbientUpdateInput) => void;
  dispose: () => void;
}

const makePinkNoiseBuffer = (ctx: AudioContext): AudioBuffer => {
  const len = ctx.sampleRate * 2;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let b0 = 0; let b1 = 0; let b2 = 0; let b3 = 0; let b4 = 0; let b5 = 0; let b6 = 0;
  for (let i = 0; i < len; i += 1) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
    b6 = white * 0.115926;
  }
  return buf;
};

export const createAmbientSoundscape = (): AmbientSoundscape => {
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let fountainGain: GainNode | null = null;
  let breezeGain: GainNode | null = null;
  let nodesToStop: Array<AudioScheduledSourceNode> = [];
  let crackleTimer = 0;
  let cricketTimer = 0;
  let disposed = false;
  let lastInput: AmbientUpdateInput | null = null;

  const ensureStarted = (): AudioContext | null => {
    if (disposed || !isAmbientAudible()) return null;
    try {
      if (!ctx) {
        const shared = soundContext();
        if (!shared || shared.state === 'closed') return null;
        const output = masterOutput(shared);
        if (!output) return null;
        const audio = shared;
        const pink = makePinkNoiseBuffer(audio);
        masterGain = audio.createGain();
        masterGain.gain.value = 0.0001;
        masterGain.connect(output);

        // 1. Fountain water murmur (bandpass pink noise)
        const fSrc = audio.createBufferSource();
        fSrc.buffer = pink;
        fSrc.loop = true;
        const fFilter = audio.createBiquadFilter();
        fFilter.type = 'bandpass';
        fFilter.frequency.value = 620;
        fFilter.Q.value = 0.7;
        fountainGain = audio.createGain();
        fountainGain.gain.value = 0;
        fSrc.connect(fFilter).connect(fountainGain).connect(masterGain);
        fSrc.start();

        // 2. Soft daytime breeze (gentle low-mid filtered pink noise)
        const bSrc = audio.createBufferSource();
        bSrc.buffer = pink;
        bSrc.loop = true;
        const bFilter = audio.createBiquadFilter();
        bFilter.type = 'lowpass';
        bFilter.frequency.value = 340;
        breezeGain = audio.createGain();
        breezeGain.gain.value = 0;
        bSrc.connect(bFilter).connect(breezeGain).connect(masterGain);
        bSrc.start();

        ctx = audio;
        nodesToStop = [fSrc, bSrc];
      }
      return ctx;
    } catch {
      return null;
    }
  };

  const triggerCrackle = (audio: AudioContext, level: number) => {
    if (!masterGain || level < 0.02) return;
    const t0 = audio.currentTime;
    const osc = audio.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1100 + Math.random() * 1400, t0);
    osc.frequency.exponentialRampToValueAtTime(220, t0 + 0.024);
    const g = audio.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(level * 0.09, t0 + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.028);
    osc.connect(g).connect(masterGain);
    osc.start(t0);
    osc.stop(t0 + 0.032);
  };

  const triggerCricket = (audio: AudioContext, level: number) => {
    if (!masterGain || level < 0.05) return;
    const baseFreq = 3850 + Math.random() * 480;
    const t0 = audio.currentTime;
    for (let i = 0; i < 3; i += 1) {
      const start = t0 + i * 0.055;
      const osc = audio.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, start);
      const g = audio.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(level * 0.018, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.045);
      osc.connect(g).connect(masterGain);
      osc.start(start);
      osc.stop(start + 0.05);
    }
  };

  const silence = () => {
    if (ctx && masterGain) masterGain.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
  };

  const applyInput = (input: AmbientUpdateInput) => {
    const audio = ctx;
    if (!audio || !masterGain || !fountainGain || !breezeGain) return;
    const duck = ambientDuckFactor(input.gramophonePlaying);
    const master = getMasterVolume() * duck * 0.72;
    const { breeze, crickets } = ambientNightMix(input.night01);
    const fountain = fountainGainAt(input.fountainDistM);
    const fire = campfireGainAt(input.campfireDistM);
    const now = audio.currentTime;

    masterGain.gain.setTargetAtTime(Math.max(0.0001, master), now, 0.18);
    fountainGain.gain.setTargetAtTime(fountain * 0.55, now, 0.18);
    breezeGain.gain.setTargetAtTime(breeze * 0.24, now, 0.25);

    const wallMs = Date.now();
    if (fire > 0.05 && wallMs >= crackleTimer) {
      triggerCrackle(audio, fire);
      crackleTimer = wallMs + 220 + Math.random() * 520;
    }
    if (crickets > 0.12 && wallMs >= cricketTimer) {
      triggerCricket(audio, crickets);
      cricketTimer = wallMs + 950 + Math.random() * 1400;
    }
  };

  const update = (input: AmbientUpdateInput) => {
    if (disposed) return;
    lastInput = input;
    if (!isAmbientAudible()) {
      silence();
      return;
    }
    if (!ensureStarted()) return;
    applyInput(input);
  };

  const unsubscribeAudio = onAudioStateChange(() => {
    if (disposed) return;
    if (!isAmbientAudible()) {
      silence();
      return;
    }
    if (lastInput && ensureStarted()) applyInput(lastInput);
  });

  const dispose = () => {
    disposed = true;
    unsubscribeAudio();
    for (const node of nodesToStop) {
      try { node.stop(); } catch { /* ignore */ }
      try { node.disconnect(); } catch { /* ignore */ }
    }
    nodesToStop = [];
    try { fountainGain?.disconnect(); } catch { /* ignore */ }
    try { breezeGain?.disconnect(); } catch { /* ignore */ }
    try { masterGain?.disconnect(); } catch { /* ignore */ }
    ctx = null;
    masterGain = null;
    fountainGain = null;
    breezeGain = null;
  };

  return { update, dispose };
};
