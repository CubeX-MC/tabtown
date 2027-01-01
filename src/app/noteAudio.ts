import { isSoundAudible, masterOutput, soundContext } from '../state/audioState';
import { melodyDurationMs, scheduleMelody, type Melody } from './noteBox';

/**
 * 音符盒发声：WebAudio 现场合成八音盒音色（基频 + 三次泛音，指数衰减），
 * 不加载任何音频文件。共享 audioState 的 AudioContext 与总音量闸门：
 * 全局静音、标签页切到后台时不出声；浏览器在用户操作之前不允许出声，
 * 无 WebAudio 的环境（测试、旧浏览器）静默跳过。
 */

interface NoteOutput {
  ctx: AudioContext;
  out: AudioNode;
}

const audioOutput = (): NoteOutput | null => {
  if (!isSoundAudible()) return null;
  try {
    const ctx = soundContext();
    if (!ctx) return null;
    const out = masterOutput(ctx);
    if (!out) return null;
    if (ctx.state === 'suspended') {
      const pending = ctx.resume();
      if (pending && typeof pending.catch === 'function') void pending.catch(() => { /* ignore autoplay restriction */ });
    }
    return { ctx, out };
  } catch {
    return null;
  }
};

const strike = (ctx: AudioContext, output: AudioNode, frequency: number, start: number): void => {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.32, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 1.6);
  gain.connect(output);
  for (const [multiple, level] of [[1, 1], [3, 0.28], [5, 0.08]] as const) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = frequency * multiple;
    const partial = ctx.createGain();
    partial.gain.value = level;
    osc.connect(partial).connect(gain);
    osc.start(start);
    osc.stop(start + 1.7);
  }
};

/** 立刻敲一个音 */
export const playFrequency = (frequency: number): void => {
  const audio = audioOutput();
  if (!audio) return;
  strike(audio.ctx, audio.out, frequency, audio.ctx.currentTime);
};

/** 街角钢琴：比音符盒更亮、衰减更短，按一下响一下 */
export const playPianoNote = (frequency: number): void => {
  const audio = audioOutput();
  if (!audio) return;
  const { ctx, out } = audio;
  const start = ctx.currentTime;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.28, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 1.15);
  gain.connect(out);
  for (const [multiple, level, type] of [[1, 1, 'triangle'], [2, 0.22, 'sine'], [3, 0.08, 'sine']] as const) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = frequency * multiple;
    const partial = ctx.createGain();
    partial.gain.value = level;
    osc.connect(partial).connect(gain);
    osc.start(start);
    osc.stop(start + 1.2);
  }
};

export interface MelodyPlayback {
  stop: () => void;
}

export interface PlaybackOptions {
  volume?: number;
  /** 每步（含休止）开始时回调下标，供界面高亮 */
  onStep?: (index: number) => void;
  /** 自然播完时回调；中途停下不会触发 */
  onDone?: () => void;
}

const LEAD_MS = 50;

/** 回放整段旋律。每次回放有自己的音量节点，停下一段不影响别的声音 */
export const playMelody = (melody: Melody, { volume = 1, onStep, onDone }: PlaybackOptions = {}): MelodyPlayback => {
  const audio = audioOutput();
  let output: GainNode | null = null;
  if (audio) {
    const { ctx, out } = audio;
    output = ctx.createGain();
    output.gain.value = volume;
    output.connect(out);
    const startAt = ctx.currentTime + LEAD_MS / 1000;
    for (const note of scheduleMelody(melody)) strike(ctx, output, note.frequency, startAt + note.atMs / 1000);
  }
  const stepMs = melody.length > 0 ? melodyDurationMs(melody) / melody.length : 0;
  const timers = [
    ...(onStep ? melody.map((_, i) => setTimeout(() => onStep(i), LEAD_MS + i * stepMs)) : []),
    setTimeout(() => onDone?.(), LEAD_MS + melodyDurationMs(melody)),
  ];
  return {
    stop: () => {
      timers.forEach(clearTimeout);
      output?.disconnect();
    },
  };
};
