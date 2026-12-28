import { melodyDurationMs, scheduleMelody, type Melody } from './noteBox';

/**
 * 音符盒发声：WebAudio 现场合成八音盒音色（基频 + 三次泛音，指数衰减），
 * 不加载任何音频文件。AudioContext 懒创建、只在用户敲击后 resume，
 * 符合浏览器自动播放策略；无 WebAudio 的环境（测试、旧浏览器）静默跳过。
 */

let context: AudioContext | null = null;

const audioContext = (): AudioContext | null => {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  context ??= new Ctor();
  if (context.state === 'suspended') void context.resume();
  return context;
};

/** 在指定时刻敲一个音；when 省略为立刻 */
export const playFrequency = (frequency: number, when?: number): void => {
  const ctx = audioContext();
  if (!ctx) return;
  const start = when ?? ctx.currentTime;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.32, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 1.6);
  gain.connect(ctx.destination);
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

export interface MelodyPlayback {
  stop: () => void;
}

/**
 * 回放整段旋律；onStep 在每步（含休止）开始时回调下标，供界面高亮，
 * onDone 在自然播完时回调。stop 后不再回调。
 */
export const playMelody = (
  melody: Melody,
  onStep: (index: number) => void,
  onDone: () => void,
): MelodyPlayback => {
  const ctx = audioContext();
  const timers: ReturnType<typeof setTimeout>[] = [];
  let stopped = false;
  const stepMs = melody.length > 0 ? melodyDurationMs(melody) / melody.length : 0;
  if (ctx) {
    const startAt = ctx.currentTime + 0.05;
    for (const note of scheduleMelody(melody)) {
      playFrequency(note.frequency, startAt + note.atMs / 1000);
    }
  }
  melody.forEach((_, i) => {
    timers.push(setTimeout(() => { if (!stopped) onStep(i); }, 50 + i * stepMs));
  });
  timers.push(setTimeout(() => { if (!stopped) onDone(); }, 50 + melodyDurationMs(melody)));
  return {
    stop: () => {
      stopped = true;
      timers.forEach(clearTimeout);
      // 已排进 AudioContext 的音无法逐个撤回；关掉并重建 context 是最干净的停法
      if (context) {
        void context.close().catch(() => undefined);
        context = null;
      }
    },
  };
};
