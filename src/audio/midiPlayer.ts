/**
 * Zero-dependency Cozy Web Audio MIDI Synth with live fade degradation.
 * - Plays Standard MIDI Files parsed by `parseSmfMidi`.
 * - fade01 = 0: crisp, clear music-box / soft Rhodes playback.
 * - fade01 > 0.35: warm low-pass rolloff (14000 -> 1400 Hz), gentle tape wow/flutter LFO,
 *   and ultra-soft analog hiss. Calling `setFade(0)` clears it up in real time!
 */
import { parseSmfMidi, type ParsedMidi } from '../../packages/core/src/protocol/midiParser';

export interface MidiPlayerState {
  playing: boolean;
  currentSec: number;
  durationSec: number;
  fade01: number;
  clarityPct: number;
  activeNotes: number[];
}

export interface MidiPlayer {
  play: () => void;
  pause: () => void;
  stop: () => void;
  seek: (sec: number) => void;
  setFade: (fade01: number) => void;
  getState: () => MidiPlayerState;
  dispose: () => void;
}

const midiNoteToFreq = (note: number): number => 440 * Math.pow(2, (note - 69) / 12);

const lowpassFreqForFade = (fade01: number): number => {
  const f = Math.min(1, Math.max(0, fade01));
  if (f <= 0.1) return 14_000;
  // Smooth exponential rolloff from 14000 Hz down to 1400 Hz
  return Math.round(14_000 * Math.pow(1_400 / 14_000, f));
};

export const createMidiPlayer = (
  midiBytesOrParsed: Uint8Array | ParsedMidi,
  initialFade01 = 0,
  onStateChange?: (state: MidiPlayerState) => void,
): MidiPlayer => {
  const parsed: ParsedMidi =
    midiBytesOrParsed instanceof Uint8Array ? parseSmfMidi(midiBytesOrParsed) : midiBytesOrParsed;

  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let lowpass: BiquadFilterNode | null = null;
  let hissGain: GainNode | null = null;
  let hissSource: AudioBufferSourceNode | null = null;
  let activeVoices: Array<{ stop: () => void; detune?: AudioParam }> = [];
  let timerId: ReturnType<typeof setInterval> | null = null;

  let playing = false;
  let fade01 = Math.min(1, Math.max(0, initialFade01));
  let offsetSec = 0;
  let startedAtCtxTime = 0;
  let scheduledUpTo = 0;

  const ensureAudio = () => {
    if (ctx) return ctx;
    const AC = globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = lowpassFreqForFade(fade01);
    lowpass.Q.value = 0.7;

    masterGain = ctx.createGain();
    masterGain.gain.value = 0.34;
    lowpass.connect(masterGain);
    masterGain.connect(ctx.destination);

    // Ultra-soft tape hiss buffer (only audible when fade01 > 0.35)
    const sampleRate = ctx.sampleRate || 44100;
    const len = sampleRate * 2;
    const noiseBuf = ctx.createBuffer(1, len, sampleRate);
    const data = noiseBuf.getChannelData(0);
    let b0 = 0;
    for (let i = 0; i < len; i += 1) {
      const white = Math.random() * 2 - 1;
      b0 = 0.92 * b0 + white * 0.08;
      data[i] = b0;
    }
    hissGain = ctx.createGain();
    hissGain.gain.value = 0;
    hissGain.connect(masterGain);
    hissSource = ctx.createBufferSource();
    hissSource.buffer = noiseBuf;
    hissSource.loop = true;
    hissSource.connect(hissGain);
    hissSource.start();
    updateTapeEffects();
    return ctx;
  };

  const updateTapeEffects = () => {
    if (!ctx || !lowpass || !hissGain) return;
    const now = ctx.currentTime;
    lowpass.frequency.setTargetAtTime(lowpassFreqForFade(fade01), now, 0.08);
    const hissLevel = fade01 > 0.35 ? (fade01 - 0.35) * 0.045 : 0;
    hissGain.gain.setTargetAtTime(hissLevel, now, 0.08);
  };

  const currentSec = (): number => {
    if (!playing || !ctx) return offsetSec;
    return Math.min(parsed.totalDurationSec, Math.max(0, offsetSec + (ctx.currentTime - startedAtCtxTime)));
  };

  const activeNotesAt = (sec: number): number[] => {
    const out: number[] = [];
    for (const n of parsed.notes) {
      if (n.startSec <= sec && n.startSec + n.durationSec >= sec) out.push(n.note);
      if (out.length >= 8) break;
    }
    return out;
  };

  const getState = (): MidiPlayerState => {
    const sec = currentSec();
    return {
      playing,
      currentSec: sec,
      durationSec: parsed.totalDurationSec,
      fade01,
      clarityPct: Math.round((1 - fade01) * 100),
      activeNotes: playing ? activeNotesAt(sec) : [],
    };
  };

  const emit = () => onStateChange?.(getState());

  const stopVoices = () => {
    for (const v of activeVoices) {
      try { v.stop(); } catch { /* ignore already stopped */ }
    }
    activeVoices = [];
  };

  const scheduleWindow = () => {
    if (!playing || !ctx || !lowpass) return;
    const nowSec = currentSec();
    const horizon = nowSec + 0.4;
    const baseCtx = startedAtCtxTime - offsetSec;

    for (const n of parsed.notes) {
      if (n.startSec < scheduledUpTo) continue;
      if (n.startSec > horizon) break;
      const startTime = Math.max(ctx.currentTime + 0.01, baseCtx + n.startSec);
      const endTime = startTime + n.durationSec;

      const osc = ctx.createOscillator();
      const sub = ctx.createOscillator();
      const env = ctx.createGain();

      // Warm Rhodes / music-box blend
      osc.type = n.channel === 1 ? 'sine' : 'triangle';
      sub.type = 'sine';
      const freq = midiNoteToFreq(n.note);
      osc.frequency.setValueAtTime(freq, startTime);
      sub.frequency.setValueAtTime(freq * 2, startTime);

      // Analog tape wow/flutter when fade01 > 0.35
      if (fade01 > 0.35) {
        const lfo = ctx.createOscillator();
        const lfoDepth = ctx.createGain();
        lfo.frequency.value = 1.6 + fade01 * 2.1;
        lfoDepth.gain.value = (fade01 - 0.35) * 28; // subtle cents wobble
        lfo.connect(lfoDepth);
        lfoDepth.connect(osc.detune);
        lfoDepth.connect(sub.detune);
        lfo.start(startTime);
        lfo.stop(endTime + 0.25);
      }

      const peak = (n.velocity / 127) * (n.channel === 1 ? 0.16 : 0.24);
      const subGain = ctx.createGain();
      subGain.gain.value = n.channel === 1 ? 0.08 : 0.22;

      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peak, startTime + 0.018);
      env.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak * 0.42), startTime + Math.min(0.18, n.durationSec * 0.5));
      env.gain.exponentialRampToValueAtTime(0.0001, endTime + 0.2);

      osc.connect(env);
      sub.connect(subGain);
      subGain.connect(env);
      env.connect(lowpass);

      osc.start(startTime);
      sub.start(startTime);
      osc.stop(endTime + 0.24);
      sub.stop(endTime + 0.24);
      activeVoices.push({
        stop: () => {
          osc.stop();
          sub.stop();
        },
      });
    }
    scheduledUpTo = horizon;
    if (activeVoices.length > 64) {
      activeVoices = activeVoices.slice(-32);
    }

    if (nowSec >= parsed.totalDurationSec - 0.02) {
      playing = false;
      offsetSec = 0;
      scheduledUpTo = 0;
      if (timerId) {
        clearInterval(timerId);
        timerId = null;
      }
      stopVoices();
    }
    emit();
  };

  const play = () => {
    const c = ensureAudio();
    if (c && c.state === 'suspended') {
      void c.resume();
    }
    if (playing) return;
    if (offsetSec >= parsed.totalDurationSec - 0.05) offsetSec = 0;
    playing = true;
    scheduledUpTo = offsetSec;
    startedAtCtxTime = c ? c.currentTime : 0;
    scheduleWindow();
    if (!timerId) {
      timerId = setInterval(scheduleWindow, 120);
    }
    emit();
  };

  const pause = () => {
    if (!playing) return;
    offsetSec = currentSec();
    playing = false;
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
    stopVoices();
    emit();
  };

  const stop = () => {
    pause();
    offsetSec = 0;
    scheduledUpTo = 0;
    emit();
  };

  const seek = (sec: number) => {
    const clamped = Math.min(parsed.totalDurationSec, Math.max(0, sec));
    const wasPlaying = playing;
    if (wasPlaying) pause();
    offsetSec = clamped;
    scheduledUpTo = clamped;
    if (wasPlaying) play();
    else emit();
  };

  const setFade = (nextFade01: number) => {
    fade01 = Math.min(1, Math.max(0, nextFade01));
    updateTapeEffects();
    emit();
  };

  const dispose = () => {
    stop();
    if (hissSource) {
      try { hissSource.stop(); } catch { /* ignore */ }
      hissSource = null;
    }
    if (ctx) {
      void ctx.close();
      ctx = null;
    }
    masterGain = null;
    lowpass = null;
    hissGain = null;
  };

  return { play, pause, stop, seek, setFade, getState, dispose };
};
