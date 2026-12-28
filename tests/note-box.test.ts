import { describe, expect, test } from 'vitest';
import {
  appendStep, decodeMelody, encodeMelody, hasSound, MAX_MELODY_STEPS,
  melodyDurationMs, NOTE_SCALE, noteFrequency, PRESET_TUNES, REST,
  scheduleMelody, undoStep,
} from '../src/app/noteBox';
import { LANDMARKS, layoutOf } from '../src/world/layout';

describe('广场音符盒', () => {
  test('音阶：八音五声递增，高八度宫正好是低音宫两倍频率', () => {
    expect(NOTE_SCALE).toHaveLength(8);
    const freqs = NOTE_SCALE.map((_, i) => noteFrequency(i));
    expect(freqs).toEqual([...freqs].sort((a, b) => a - b));
    expect(noteFrequency(5) / noteFrequency(0)).toBeCloseTo(2, 6);
    expect(noteFrequency(0)).toBeCloseTo(261.63, 2);
  });

  test('录入：追加、撤销、休止；满 32 步或非法步不录', () => {
    let melody = appendStep([], 0);
    melody = appendStep(melody, REST);
    melody = appendStep(melody, 7);
    expect(melody).toEqual([0, REST, 7]);
    expect(undoStep(melody)).toEqual([0, REST]);
    expect(appendStep(melody, 8)).toBe(melody);
    expect(appendStep(melody, -2)).toBe(melody);
    const full = Array.from({ length: MAX_MELODY_STEPS }, () => 0);
    expect(appendStep(full, 1)).toBe(full);
    expect(hasSound([REST, REST])).toBe(false);
    expect(hasSound([REST, 3])).toBe(true);
  });

  test('分享码：往返一致，休止编为 8；坏码一律拒绝', () => {
    const melody = [0, 2, REST, 7, 5];
    expect(encodeMelody(melody)).toBe('TT1-02875');
    expect(decodeMelody('TT1-02875')).toEqual(melody);
    expect(decodeMelody('  tt1-02875 ')).toEqual(melody);
    expect(decodeMelody('TT1-')).toBeNull();
    expect(decodeMelody('TT1-029')).toBeNull();
    expect(decodeMelody('hello')).toBeNull();
    expect(decodeMelody(`TT1-${'0'.repeat(MAX_MELODY_STEPS + 1)}`)).toBeNull();
    for (const tune of PRESET_TUNES) {
      expect(decodeMelody(encodeMelody(tune.melody))).toEqual([...tune.melody]);
    }
  });

  test('回放排程：休止只占时间不出声，时刻按 BPM 等距', () => {
    const scheduled = scheduleMelody([0, REST, 4], 120);
    expect(scheduled.map((n) => n.atMs)).toEqual([0, 1000]);
    expect(scheduled[1]!.frequency).toBeCloseTo(noteFrequency(4), 6);
    expect(melodyDurationMs([0, REST, 4], 120)).toBe(1500);
    expect(scheduleMelody([])).toEqual([]);
  });

  test('预置小调都在音阶内且有真音；音符盒落在广场东南角并带碰撞', () => {
    for (const tune of PRESET_TUNES) {
      expect(tune.melody.length).toBeLessThanOrEqual(MAX_MELODY_STEPS);
      expect(hasSound(tune.melody)).toBe(true);
      for (const step of tune.melody) {
        expect(step === REST || (step >= 0 && step < NOTE_SCALE.length)).toBe(true);
      }
    }
    const layout = layoutOf('0_0');
    const box = layout.items.find((it) => it.kind === 'notebox');
    expect(box).toMatchObject({ x: LANDMARKS.noteBox.x, z: LANDMARKS.noteBox.z });
    expect(layout.colliders.some((c) =>
      c.type === 'circle' && c.x === LANDMARKS.noteBox.x && c.z === LANDMARKS.noteBox.z)).toBe(true);
  });
});
