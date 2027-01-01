import { isAmbientAudible, masterOutput, noiseOf, onAudioStateChange } from '../state/audioState';

/** 环境声：风、雨、水与虫鸟，全部现场合成，不下载任何音频文件。 */
export interface SoundScene {
  /** 0 为白天，1 为深夜 */
  night: number;
  isRaining: boolean;
  isIndoors: boolean;
  /** 离最近的喷泉或池塘多远（米） */
  waterM: number;
  /** 0 荒芜，1 草木茂盛 */
  green: number;
}
export interface SoundMix { wind: number; rain: number; water: number; birds: number; crickets: number }

const WATER_REACH_M = 22;
const INDOORS = 0.35;
export const mixOf = ({ night, isRaining, isIndoors, waterM, green }: SoundScene): SoundMix => {
  const outside = isIndoors ? INDOORS : 1;
  const near = Math.max(0, 1 - waterM / WATER_REACH_M);
  const life = isRaining ? 0 : green * outside;
  return {
    wind: (0.34 + (1 - green) * 0.3) * outside,
    rain: isRaining ? 0.62 * (isIndoors ? 0.5 : 1) : 0,
    water: near * near * 0.55 * outside,
    birds: life * Math.max(0, 1 - night * 1.6),
    crickets: life * Math.max(0, night * 1.6 - 0.6) * 0.5,
  };
};

const MASTER = 0.055;
const FADE_S = 1.4;
const SILENT: SoundMix = { wind: 0, rain: 0, water: 0, birds: 0, crickets: 0 };

type Bed = 'wind' | 'rain' | 'water';
const BEDS: Record<Bed, { type: BiquadFilterType; hz: number; q: number; gustHz: number; gust: number }> = {
  wind: { type: 'lowpass', hz: 380, q: 0.8, gustHz: 0.11, gust: 190 },
  rain: { type: 'highpass', hz: 1_900, q: 0.3, gustHz: 0.07, gust: 260 },
  water: { type: 'bandpass', hz: 880, q: 0.7, gustHz: 0.43, gust: 240 },
};

/** 一层循环的底噪，滤波后随阵风缓缓起伏 */
const createBed = (ctx: AudioContext, out: AudioNode, kind: Bed) => {
  const { type, hz, q, gustHz, gust } = BEDS[kind];
  const source = Object.assign(ctx.createBufferSource(), { buffer: noiseOf(ctx), loop: true });
  const filter = Object.assign(ctx.createBiquadFilter(), { type });
  filter.frequency.value = hz;
  filter.Q.value = q;
  const breath = ctx.createOscillator();
  breath.frequency.value = gustHz;
  const depth = ctx.createGain();
  depth.gain.value = gust;
  breath.connect(depth).connect(filter.frequency);
  const level = ctx.createGain();
  level.gain.value = 0;
  source.connect(filter).connect(level).connect(out);
  source.start();
  breath.start();
  return { gain: level.gain, stop: () => [source, breath].forEach((node) => node.stop()) };
};
/** 一声鸟叫：两三个快速上挑的短音 */
const chirp = (ctx: AudioContext, out: AudioNode, loudness: number) => {
  const base = 2_300 + Math.random() * 1_500;
  const pan = ctx.createStereoPanner();
  pan.pan.value = Math.random() * 1.6 - 0.8;
  pan.connect(out);
  const count = 2 + Math.floor(Math.random() * 3);
  for (let i = 0; i < count; i += 1) note(ctx, pan, { at: ctx.currentTime + i * 0.13, from: base, to: base * (1.12 + Math.random() * 0.3), length: 0.08, gain: loudness * 0.4 });
};
const note = (ctx: AudioContext, out: AudioNode, { at, from, to, length, gain }: { at: number; from: number; to: number; length: number; gain: number }) => {
  const tone = ctx.createOscillator();
  tone.frequency.setValueAtTime(from, at);
  tone.frequency.exponentialRampToValueAtTime(to, at + length);
  const level = ctx.createGain();
  level.gain.setValueAtTime(0.0001, at);
  level.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), at + length * 0.3);
  level.gain.exponentialRampToValueAtTime(0.0001, at + length);
  tone.connect(level).connect(out);
  tone.start(at);
  tone.stop(at + length + 0.02);
};
/** 蟋蟀：一串极短的高音 */
const trill = (ctx: AudioContext, out: AudioNode, loudness: number) => {
  for (let i = 0; i < 5; i += 1) note(ctx, out, { at: ctx.currentTime + i * 0.055, from: 4_300, to: 4_360, length: 0.035, gain: loudness * 0.28 });
};
const BIRD_CHANCE = 0.16;
const CRICKET_CHANCE = 0.55;

export const createAmbience = (ctx: AudioContext) => {
  let closed = false;
  let lastScene: SoundScene | null = null;
  const master = ctx.createGain();
  master.gain.value = MASTER;
  const output = masterOutput(ctx);
  if (output) master.connect(output);
  const beds = { wind: createBed(ctx, master, 'wind'), rain: createBed(ctx, master, 'rain'), water: createBed(ctx, master, 'water') };
  const apply = (mix: SoundMix) => (Object.keys(beds) as Bed[]).forEach((kind) => beds[kind].gain.setTargetAtTime(mix[kind], ctx.currentTime, FADE_S / 3));
  const applyScene = (scene: SoundScene | null, chirpNow: boolean) => {
    const mix = scene && isAmbientAudible() ? mixOf(scene) : SILENT;
    apply(mix);
    if (!chirpNow || !isAmbientAudible()) return;
    if (mix.birds > 0.05 && Math.random() < BIRD_CHANCE) chirp(ctx, master, mix.birds);
    if (mix.crickets > 0.05 && Math.random() < CRICKET_CHANCE) trill(ctx, master, mix.crickets);
  };
  const unsubscribe = onAudioStateChange(() => {
    if (closed) return;
    // 环境声开关 / 全局静音 / 前后台切换时立刻跟着变，不等下一次轮询
    applyScene(lastScene, false);
  });
  return {
    /** 每半秒左右调用一次；传 null 表示静音 */
    update: (scene: SoundScene | null) => {
      if (closed) return;
      if (scene) lastScene = scene;
      applyScene(scene, true);
    },
    close: () => {
      closed = true;
      unsubscribe();
      Object.values(beds).forEach((bed) => bed.stop());
      master.disconnect();
    },
  };
};
export type Ambience = ReturnType<typeof createAmbience>;
