/**
 * Zero-dependency Standard MIDI File (SMF Type 0 & Type 1) parser and
 * deterministic cozy starter lullaby generator (zero DOM).
 */

export interface MidiNoteEvent {
  startSec: number;
  durationSec: number;
  note: number;
  velocity: number;
  channel: number;
}

export interface ParsedMidi {
  format: number;
  ticksPerQuarter: number;
  trackCount: number;
  noteCount: number;
  notes: MidiNoteEvent[];
  totalDurationSec: number;
  error?: string;
}

export const MAX_EVENTS_PER_TRACK = 65_536;
export const MAX_TOTAL_NOTES = 12_000;
const MAX_DURATION_SEC = 600; // 10 min safety cap against malformed MIDI bombs
const MAX_CLOSED_NOTE_SEC = 8;
const MAX_UNCLOSED_NOTE_SEC = 2.5;
const DEFAULT_TEMPO_US_PER_QN = 500_000; // 120 BPM
const VALID_SMPTE_FPS = new Set([24, 25, 29, 30]);

const readU16BE = (b: Uint8Array, off: number): number =>
  ((b[off]! << 8) | b[off + 1]!) >>> 0;

const readU32BE = (b: Uint8Array, off: number): number =>
  (((b[off]! << 24) | (b[off + 1]! << 16) | (b[off + 2]! << 8) | b[off + 3]!) >>> 0);

const readVlq = (b: Uint8Array, pos: number, end: number): { value: number; next: number } | null => {
  let value = 0;
  let i = pos;
  for (let count = 0; count < 4; count += 1) {
    if (i >= end) return null;
    const byte = b[i++]!;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) return { value, next: i };
  }
  return null;
};

export const isMidiHeader = (bytes: Uint8Array): boolean =>
  bytes.byteLength >= 4 &&
  bytes[0] === 0x4d && // M
  bytes[1] === 0x54 && // T
  bytes[2] === 0x68 && // h
  bytes[3] === 0x64;   // d

interface TempoPoint {
  tick: number;
  usPerQn: number;
}

interface RawNote {
  startTick: number;
  endTick: number;
  note: number;
  velocity: number;
  channel: number;
  unclosed: boolean;
}

const ticksToSeconds = (tick: number, tpq: number, tempos: readonly TempoPoint[]): number => {
  let sec = 0;
  let prevTick = 0;
  let curTempo = DEFAULT_TEMPO_US_PER_QN;
  for (const t of tempos) {
    if (t.tick >= tick) break;
    sec += ((t.tick - prevTick) * curTempo) / (tpq * 1_000_000);
    prevTick = t.tick;
    curTempo = t.usPerQn;
  }
  sec += ((tick - prevTick) * curTempo) / (tpq * 1_000_000);
  return Math.min(MAX_DURATION_SEC, Math.max(0, sec));
};

export const parseSmfMidi = (bytes: Uint8Array): ParsedMidi => {
  if (bytes.byteLength < 14 || !isMidiHeader(bytes)) {
    throw new Error('Invalid MIDI header (expected MThd)');
  }
  const headerLen = readU32BE(bytes, 4);
  if (headerLen < 6 || 8 + headerLen > bytes.byteLength) {
    throw new Error('Truncated MIDI header');
  }
  const format = readU16BE(bytes, 8);
  const trackCount = readU16BE(bytes, 10);
  const division = readU16BE(bytes, 12);
  if (format !== 0 && format !== 1 && format !== 2) {
    throw new Error(`Unsupported MIDI format: ${format}`);
  }
  if (division === 0) {
    throw new Error('Invalid MIDI time division (0)');
  }
  let ticksPerQuarter = division;
  let isSmpte = false;
  let smpteTicksPerSec = 0;
  if ((division & 0x8000) !== 0) {
    const fpsByte = (division >> 8) & 0xff;
    const fpsSigned = fpsByte >= 128 ? fpsByte - 256 : fpsByte;
    const fpsAbs = -fpsSigned;
    const ticksPerFrame = division & 0xff;
    if (!VALID_SMPTE_FPS.has(fpsAbs) || ticksPerFrame === 0) {
      throw new Error('Unsupported MIDI time division (SMPTE)');
    }
    isSmpte = true;
    smpteTicksPerSec = (fpsAbs === 29 ? 29.97 : fpsAbs) * ticksPerFrame;
    // Equivalent ticks-per-quarter at default 120 BPM (2 quarter-notes/sec)
    ticksPerQuarter = Math.max(1, Math.round(smpteTicksPerSec / 2));
  }

  const tempos: TempoPoint[] = [{ tick: 0, usPerQn: DEFAULT_TEMPO_US_PER_QN }];
  const rawNotes: RawNote[] = [];
  let offset = 8 + headerLen;
  let parsedTracks = 0;

  for (let trk = 0; trk < trackCount && offset + 8 <= bytes.byteLength; trk += 1) {
    const isMTrk =
      bytes[offset] === 0x4d &&
      bytes[offset + 1] === 0x54 &&
      bytes[offset + 2] === 0x72 &&
      bytes[offset + 3] === 0x6b;
    const trkLen = readU32BE(bytes, offset + 4);
    offset += 8;
    const trkEnd = Math.min(bytes.byteLength, offset + trkLen);
    if (!isMTrk) {
      offset = trkEnd;
      continue;
    }
    parsedTracks += 1;
    let pos = offset;
    let tick = 0;
    let runningStatus = 0;
    const active = new Map<number, { startTick: number; velocity: number }[]>();
    let events = 0;

    while (pos < trkEnd && events < MAX_EVENTS_PER_TRACK) {
      events += 1;
      const delta = readVlq(bytes, pos, trkEnd);
      if (!delta) break;
      tick += delta.value;
      pos = delta.next;
      if (pos >= trkEnd) break;

      let status = bytes[pos]!;
      if (status < 0x80) {
        if (runningStatus === 0) break;
        status = runningStatus;
      } else {
        pos += 1;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        // Meta events cancel running status per SMF specification.
        runningStatus = 0;
        if (pos >= trkEnd) break;
        const metaType = bytes[pos++]!;
        const lenRes = readVlq(bytes, pos, trkEnd);
        if (!lenRes) break;
        pos = lenRes.next;
        const metaEnd = Math.min(trkEnd, pos + lenRes.value);
        if (metaType === 0x51 && lenRes.value === 3 && pos + 3 <= trkEnd) {
          const usPerQn = ((bytes[pos]! << 16) | (bytes[pos + 1]! << 8) | bytes[pos + 2]!) >>> 0;
          if (usPerQn > 0) tempos.push({ tick, usPerQn });
        } else if (metaType === 0x2f) {
          pos = metaEnd;
          break;
        }
        pos = metaEnd;
      } else if (status === 0xf0 || status === 0xf7) {
        // SysEx events cancel running status per SMF specification.
        runningStatus = 0;
        const lenRes = readVlq(bytes, pos, trkEnd);
        if (!lenRes) break;
        pos = Math.min(trkEnd, lenRes.next + lenRes.value);
      } else if (status >= 0xf1) {
        // Other system common/realtime messages cancel running status (skip safely).
        if (status < 0xf8) runningStatus = 0;
        if (status === 0xf1 || status === 0xf3) pos = Math.min(trkEnd, pos + 1);
        else if (status === 0xf2) pos = Math.min(trkEnd, pos + 2);
      } else {
        const type = status & 0xf0;
        const channel = status & 0x0f;
        const needsOne = type === 0xc0 || type === 0xd0;
        const needed = needsOne ? 1 : 2;
        if (pos + needed > trkEnd) break;
        const d1 = bytes[pos++]!;
        const d2 = needsOne ? 0 : bytes[pos++]!;

        const key = (channel << 8) | d1;
        if (type === 0x90 && d2 > 0) {
          const stack = active.get(key) ?? [];
          stack.push({ startTick: tick, velocity: d2 });
          active.set(key, stack);
        } else if (type === 0x80 || (type === 0x90 && d2 === 0)) {
          const stack = active.get(key);
          const started = stack?.shift();
          if (started && rawNotes.length < MAX_TOTAL_NOTES) {
            rawNotes.push({
              startTick: started.startTick,
              endTick: Math.max(started.startTick + 1, tick),
              note: d1,
              velocity: started.velocity,
              channel,
              unclosed: false,
            });
          }
        }
      }
    }

    // Close any hanging notes gracefully at end of track (clamped to MAX_UNCLOSED_NOTE_SEC).
    for (const [key, stack] of active.entries()) {
      const channel = (key >> 8) & 0x0f;
      const note = key & 0xff;
      for (const started of stack) {
        if (rawNotes.length < MAX_TOTAL_NOTES) {
          rawNotes.push({
            startTick: started.startTick,
            endTick: Math.max(started.startTick + 1, tick),
            note,
            velocity: started.velocity,
            channel,
            unclosed: true,
          });
        }
      }
    }

    offset = trkEnd;
  }

  if (parsedTracks === 0) {
    throw new Error('MIDI file contains no valid MTrk chunks');
  }

  tempos.sort((a, b) => a.tick - b.tick);
  const toSec = (t: number): number =>
    isSmpte
      ? Math.min(MAX_DURATION_SEC, Math.max(0, t / smpteTicksPerSec))
      : ticksToSeconds(t, ticksPerQuarter, tempos);
  const notes: MidiNoteEvent[] = rawNotes
    .map((n) => {
      const startSec = toSec(n.startTick);
      const endSec = toSec(n.endTick);
      const maxDur = n.unclosed ? MAX_UNCLOSED_NOTE_SEC : MAX_CLOSED_NOTE_SEC;
      return {
        startSec,
        durationSec: Math.max(0.05, Math.min(maxDur, endSec - startSec)),
        note: n.note,
        velocity: n.velocity,
        channel: n.channel,
      };
    })
    .filter((n) => n.startSec < MAX_DURATION_SEC)
    .sort((a, b) => a.startSec - b.startSec || a.note - b.note);

  const totalDurationSec = notes.reduce(
    (max, n) => Math.max(max, Math.min(MAX_DURATION_SEC, n.startSec + n.durationSec)),
    0,
  );

  return {
    format,
    ticksPerQuarter,
    trackCount: parsedTracks,
    noteCount: notes.length,
    notes,
    totalDurationSec,
    ...(notes.length === 0 ? { error: 'No playable notes found in MIDI file' } : {}),
  };
};

export const parseSmfMidiSafe = (bytes: Uint8Array): ParsedMidi => {
  try {
    return parseSmfMidi(bytes);
  } catch (err) {
    return {
      format: -1,
      ticksPerQuarter: 480,
      trackCount: 0,
      noteCount: 0,
      notes: [],
      totalDurationSec: 0,
      error: err instanceof Error ? err.message : 'Invalid MIDI file',
    };
  }
};

const writeVlq = (out: number[], value: number): void => {
  let v = Math.max(0, Math.floor(value));
  const buf = [v & 0x7f];
  v >>>= 7;
  while (v > 0) {
    buf.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  for (let i = buf.length - 1; i >= 0; i -= 1) out.push(buf[i]!);
};

const writeU32BE = (out: number[], value: number): void => {
  out.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
};

const writeU16BE = (out: number[], value: number): void => {
  out.push((value >>> 8) & 0xff, value & 0xff);
};

/**
 * Deterministic ~8-second cozy music-box lullaby ("TabTown Plaza Lullaby")
 * encoded as valid Standard MIDI File Type 0 bytes.
 */
export const buildStarterLullabyMidi = (): Uint8Array => {
  const tpq = 480;
  // Tempo: 100 BPM -> 600,000 us per quarter note
  const tempoUs = 600_000;
  const track: number[] = [];

  // Set tempo meta event at tick 0
  writeVlq(track, 0);
  track.push(0xff, 0x51, 0x03, (tempoUs >>> 16) & 0xff, (tempoUs >>> 8) & 0xff, tempoUs & 0xff);

  // Warm C major pentatonic music-box events (startTick, durTick, note, vel, ch)
  const events: Array<{ tick: number; type: 'on' | 'off'; note: number; vel: number; ch: number }> = [];
  const add = (startBeat: number, durBeat: number, note: number, vel: number, ch = 0) => {
    const t0 = Math.round(startBeat * tpq);
    const t1 = Math.round((startBeat + durBeat) * tpq);
    events.push({ tick: t0, type: 'on', note, vel, ch });
    events.push({ tick: t1, type: 'off', note, vel: 0, ch });
  };

  // Gentle melody (14 beats @ 100 BPM = 8.4s)
  const melody: Array<[number, number, number, number]> = [
    [0.0, 0.9, 64, 78], [1.0, 0.9, 67, 74], [2.0, 0.9, 72, 82], [3.0, 0.9, 71, 72],
    [4.0, 0.9, 69, 76], [5.0, 0.9, 67, 74], [6.0, 1.8, 64, 70],
    [8.0, 0.9, 65, 76], [9.0, 0.9, 69, 78], [10.0, 0.9, 72, 80], [11.0, 0.9, 74, 76],
    [12.0, 1.8, 72, 82],
  ];
  for (const [b, d, n, v] of melody) add(b, d, n, v, 0);

  // Soft bass accompaniment
  const chords: Array<[number, number, number]> = [
    [0.0, 3.8, 48], [0.0, 3.8, 55],
    [4.0, 3.8, 57], [4.0, 3.8, 60],
    [8.0, 3.8, 53], [8.0, 3.8, 57],
    [12.0, 2.0, 48], [12.0, 2.0, 55],
  ];
  for (const [b, d, n] of chords) add(b, d, n, 46, 1);

  events.sort((a, b) => a.tick - b.tick || (a.type === 'off' ? -1 : 1));
  let prevTick = 0;
  for (const ev of events) {
    writeVlq(track, ev.tick - prevTick);
    prevTick = ev.tick;
    if (ev.type === 'on') track.push(0x90 | ev.ch, ev.note, ev.vel);
    else track.push(0x80 | ev.ch, ev.note, 0);
  }

  // End of track
  writeVlq(track, 0);
  track.push(0xff, 0x2f, 0x00);

  const out: number[] = [];
  // MThd
  out.push(0x4d, 0x54, 0x68, 0x64);
  writeU32BE(out, 6);
  writeU16BE(out, 0); // format 0
  writeU16BE(out, 1); // 1 track
  writeU16BE(out, tpq);
  // MTrk
  out.push(0x4d, 0x54, 0x72, 0x6b);
  writeU32BE(out, track.length);
  for (const byte of track) out.push(byte);
  return new Uint8Array(out);
};
