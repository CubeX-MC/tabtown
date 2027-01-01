/** 轻量音效：全部现场合成，不下载任何音频文件。 */
import { isSoundAudible, masterOutput, noiseOf, soundContext } from '../state/audioState';
export { isSoundOn, noiseOf, soundContext } from '../state/audioState';
export {
  isAmbienceOn, isAmbientAudible, isAudioMuted, isBackgroundMuted, isSoundAudible,
  setAmbienceOn, setSoundOn,
} from '../state/audioState';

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

export const playEffect = (effect: Effect): void => {
  if (!isSoundAudible()) return;
  const ctx = soundContext();
  if (!ctx) return;
  const out = masterOutput(ctx);
  if (!out) return;
  const { type, from, to, ms, gain } = VOICES[effect];
  const [start, end] = [ctx.currentTime, ctx.currentTime + ms / 1000];
  const level = ctx.createGain();
  level.gain.setValueAtTime(VOLUME * gain, start);
  level.gain.exponentialRampToValueAtTime(0.0001, end);
  level.connect(out);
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
