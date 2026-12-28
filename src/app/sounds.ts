/** 轻量音效：全部现场合成，不下载任何音频文件。 */
const KEY = 'tabtown-sound';
const AMBIENCE_KEY = 'tabtown-ambience';
const VOLUME = 0.14;

export type Effect = 'jump' | 'land' | 'step' | 'swing' | 'hit' | 'hurt' | 'place' | 'break' | 'tap' | 'sit';
interface Voice { type: OscillatorType | 'noise'; from: number; to: number; ms: number; gain: number }
const VOICES: Record<Effect, Voice> = {
  jump: { type: 'sine', from: 260, to: 430, ms: 110, gain: 0.5 },
  land: { type: 'noise', from: 420, to: 160, ms: 90, gain: 0.5 },
  step: { type: 'noise', from: 900, to: 380, ms: 45, gain: 0.16 },
  swing: { type: 'noise', from: 1_500, to: 500, ms: 130, gain: 0.35 },
  hit: { type: 'triangle', from: 210, to: 90, ms: 120, gain: 1 },
  hurt: { type: 'square', from: 170, to: 70, ms: 170, gain: 0.45 },
  place: { type: 'triangle', from: 330, to: 210, ms: 70, gain: 0.8 },
  break: { type: 'noise', from: 1_100, to: 300, ms: 120, gain: 0.6 },
  tap: { type: 'sine', from: 720, to: 820, ms: 45, gain: 0.35 },
  sit: { type: 'sine', from: 300, to: 220, ms: 120, gain: 0.4 },
};

let context: AudioContext | null = null;
let noise: AudioBuffer | null = null;

const createSwitch = (key: string) => {
  let isOn: boolean | null = null;
  const read = (): boolean => {
    try { return localStorage.getItem(key) !== 'off'; } catch { return true; }
  };
  return {
    isOn: (): boolean => {
      isOn ??= read();
      return isOn;
    },
    set: (next: boolean): void => {
      isOn = next;
      try { localStorage.setItem(key, next ? 'on' : 'off'); } catch { /* 隐私模式下只在本次有效 */ }
    },
  };
};
export const { isOn: isSoundOn, set: setSoundOn } = createSwitch(KEY);
/** 风声、雨声、水声与虫鸟，和音效分开开关 */
export const { isOn: isAmbienceOn, set: setAmbienceOn } = createSwitch(AMBIENCE_KEY);

export const noiseOf = (ctx: AudioContext): AudioBuffer => {
  if (noise) return noise;
  noise = ctx.createBuffer(1, ctx.sampleRate / 4, ctx.sampleRate);
  noise.getChannelData(0).forEach((_, i, data) => { data[i] = Math.random() * 2 - 1; });
  return noise;
};

/** 用户还没碰过页面时浏览器不许出声，此时不创建，免得控制台报警告 */
export const soundContext = (): AudioContext | null => {
  if (typeof AudioContext === 'undefined' || (!context && !navigator.userActivation?.hasBeenActive)) return null;
  context ??= new AudioContext();
  return context;
};

export const playEffect = (effect: Effect): void => {
  const ctx = isSoundOn() ? soundContext() : null;
  if (!ctx) return;
  const { type, from, to, ms, gain } = VOICES[effect];
  const [start, end] = [ctx.currentTime, ctx.currentTime + ms / 1000];
  const level = ctx.createGain();
  level.gain.setValueAtTime(VOLUME * gain, start);
  level.gain.exponentialRampToValueAtTime(0.0001, end);
  level.connect(ctx.destination);
  if (type === 'noise') {
    const source = Object.assign(ctx.createBufferSource(), { buffer: noiseOf(ctx) });
    const filter = Object.assign(ctx.createBiquadFilter(), { type: 'lowpass' as const });
    filter.frequency.setValueAtTime(from, start);
    filter.frequency.exponentialRampToValueAtTime(to, end);
    source.connect(filter).connect(level);
    source.start(start);
    source.stop(end);
    return;
  }
  const tone = Object.assign(ctx.createOscillator(), { type });
  tone.frequency.setValueAtTime(from, start);
  tone.frequency.exponentialRampToValueAtTime(to, end);
  tone.connect(level);
  tone.start(start);
  tone.stop(end);
};
