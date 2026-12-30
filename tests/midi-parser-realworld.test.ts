import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildStarterLullabyMidi,
  parseSmfMidi,
  parseSmfMidiSafe,
} from '../packages/core/src/protocol/midiParser';
import { emptyInventory } from '../packages/core/src/protocol/items';
import { emptyGramophone } from '../packages/core/src/protocol/stations';
import type { MediaRelicMeta } from '../packages/core/src/protocol/mediaRelic';
import { interact } from '../src/app/interact';
import type { TownClient } from '../src/app/townClient';
import { createSpatialGramophoneController } from '../src/audio/gramophoneAudio';
import { patchTown, useTownStore } from '../src/state/useTownStore';
import { createYjsWorld } from '../src/state/yjsWorld';
import type { SemanticArtifact } from '../src/types/protocol';
import { makeProp, newSigner, wait } from './helpers';

const vlq = (v: number): number[] => {
  let n = Math.max(0, Math.floor(v));
  const buf = [n & 0x7f];
  n >>>= 7;
  while (n > 0) {
    buf.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  return buf.reverse();
};

const u16 = (v: number): number[] => [(v >>> 8) & 0xff, v & 0xff];
const u32 = (v: number): number[] => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];

const wrapTrack = (events: number[]): number[] => [
  0x4d, 0x54, 0x72, 0x6b,
  ...u32(events.length),
  ...events,
];

const buildSmf = (format: number, division: number, tracks: number[][]): Uint8Array => {
  const bytes: number[] = [
    0x4d, 0x54, 0x68, 0x64,
    ...u32(6),
    ...u16(format),
    ...u16(tracks.length),
    ...u16(division),
    ...tracks.flatMap(wrapTrack),
  ];
  return new Uint8Array(bytes);
};

/**
 * Real-world Format 1 fixture:
 * - Track 0: tempo map (120 BPM @ tick 0, 60 BPM @ tick 480) + Track Name Meta
 * - Track 1: melody using Running Status + Note On vel=0 as Note Off + PC/CC/PitchBend
 * - Track 2: harmony with Lyrics Meta (0xFF 0x05) + SysEx (0xF0) + Channel/Poly Pressure
 */
const buildFormat1RealWorldMidi = (): Uint8Array => {
  const tpq = 480;
  // Track 0: Track name + 120 BPM @ 0 + 60 BPM @ 480
  const t0 = [
    ...vlq(0), 0xff, 0x03, 0x05, 0x54, 0x65, 0x6d, 0x70, 0x6f,
    ...vlq(0), 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, // 500_000 us/qn (120 BPM)
    ...vlq(480), 0xff, 0x51, 0x03, 0x0f, 0x42, 0x40, // 1_000_000 us/qn (60 BPM)
    ...vlq(0), 0xff, 0x2f, 0x00,
  ];
  // Track 1: 3 melody notes with Running Status & Note On vel=0
  // Note 1: tick 0..480 (0.0s .. 0.5s @ 120 BPM)
  // Note 2: tick 480..960 (0.5s .. 1.5s @ 60 BPM)
  // Note 3: tick 960..1440 (1.5s .. 2.5s @ 60 BPM)
  const t1 = [
    ...vlq(0), 0xc0, 0x04, // Program Change (1 data byte)
    ...vlq(0), 0xb0, 0x07, 0x64, // CC volume (2 data bytes)
    ...vlq(0), 0xe0, 0x00, 0x40, // Pitch bend center (2 data bytes)
    ...vlq(0), 0x90, 60, 100, // Note On C4 (status 0x90)
    ...vlq(480), 60, 0, // Running status: Note On vel=0 -> Note Off C4 @ tick 480
    ...vlq(0), 64, 96, // Running status: Note On E4 @ tick 480
    ...vlq(480), 64, 0, // Running status: Note Off E4 @ tick 960
    ...vlq(0), 67, 92, // Running status: Note On G4 @ tick 960
    ...vlq(480), 67, 0, // Running status: Note Off G4 @ tick 1440
    ...vlq(0), 0xff, 0x2f, 0x00,
  ];
  // Track 2: 2 harmony notes interleaved with Lyrics Meta (0xFF 0x05), SysEx (0xF0), 0xD1, 0xA1
  const t2 = [
    ...vlq(0), 0x91, 48, 80, // Note On C3 ch1 @ tick 0
    ...vlq(120), 0xff, 0x05, 0x02, 0x6c, 0x61, // Lyrics "la" (clears running status!)
    ...vlq(120), 0xf0, 0x04, 0x7e, 0x7f, 0x09, 0xf7, // SysEx GM reset (clears running status!)
    ...vlq(0), 0xd1, 0x20, // Channel Pressure (1 data byte)
    ...vlq(0), 0xa1, 48, 0x10, // Poly Pressure (2 data bytes)
    ...vlq(240), 0x81, 48, 0, // Explicit status Note Off C3 @ tick 480
    ...vlq(0), 0x91, 55, 78, // Note On G3 @ tick 480
    ...vlq(480), 0x81, 55, 0, // Note Off G3 @ tick 960
    ...vlq(0), 0xff, 0x2f, 0x00,
  ];
  return buildSmf(1, tpq, [t0, t1, t2]);
};

const makeDisc = (id: string, title: string, cid = 'a'.repeat(64)): MediaRelicMeta => ({
  id,
  chunkKey: '0_0',
  x: 0,
  z: 0,
  title,
  kind: 'midi',
  form: 'disc',
  ext: '.mid',
  cid,
  byteLength: 120,
  authorId: '1'.repeat(64),
  authorName: 'Tester',
  createdAt: 1000,
  lastTouchedAt: 1000,
});

const makeGramophone = (disc: MediaRelicMeta | null, playing = false): SemanticArtifact => ({
  artifactId: 'sv_0_0_gramophone',
  name: 'Gramophone',
  catalogId: 'gramophone',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 0, y: 0, z: 0 },
  creatorPeerId: '0'.repeat(64),
  holderPeerId: '0'.repeat(64),
  stateText: 'Gramophone',
  accessRule: 'public',
  portable: false,
  createdAt: 0,
  lastMutatedAt: 0,
  lastWitnessedAt: 0,
  recentWitnesses: [],
  historyTail: [],
  station: {
    kind: 'gramophone',
    gramophone: disc
      ? { disc, playing, startedAt: playing ? Date.now() : null, durationSec: 2.5, loop: true }
      : emptyGramophone(),
  },
});

afterEach(() => {
  vi.useRealTimers();
  patchTown({
    nearby: null,
    nearbyId: null,
    artifacts: [],
    inventory: emptyInventory(8),
    mediaStationId: null,
    inspectedArtifactId: null,
    toast: null,
    activeHauls: [],
    vitalState: 'healthy',
  });
});

describe('v3.7.1 Real-world SMF MIDI parser', () => {
  it('parses Format 1 multi-track Running Status, NoteOn vel=0, Lyrics Meta, SysEx, and tempo map changes', () => {
    const parsed = parseSmfMidi(buildFormat1RealWorldMidi());
    expect(parsed.format).toBe(1);
    expect(parsed.trackCount).toBe(3);
    expect(parsed.noteCount).toBe(5);
    expect(parsed.notes.length).toBe(5);
    expect(parsed.error).toBeUndefined();

    // First melody note (C4): tick 0..480 @ 120 BPM => 0.0..0.5s
    const c4 = parsed.notes.find((n) => n.note === 60)!;
    expect(c4.startSec).toBeCloseTo(0, 4);
    expect(c4.durationSec).toBeCloseTo(0.5, 4);

    // Second melody note (E4): tick 480..960 @ 60 BPM => 0.5..1.5s
    const e4 = parsed.notes.find((n) => n.note === 64)!;
    expect(e4.startSec).toBeCloseTo(0.5, 4);
    expect(e4.durationSec).toBeCloseTo(1.0, 4);

    // Third melody note (G4): tick 960..1440 @ 60 BPM => 1.5..2.5s
    const g4 = parsed.notes.find((n) => n.note === 67)!;
    expect(g4.startSec).toBeCloseTo(1.5, 4);
    expect(g4.durationSec).toBeCloseTo(1.0, 4);

    // Total duration accurately reflects tempo shift: 2.5s
    expect(parsed.totalDurationSec).toBeCloseTo(2.5, 4);
  });

  it('handles Channel 10 percussion and clamps unclosed trailing notes to <= 2.5s', () => {
    // 1 track @ 480 tpq, 120 BPM (960 ticks = 1s)
    // Open kick (ch9 note 36) at tick 0, snare (ch9 note 38) at tick 240, unclosed C5 at tick 480,
    // track ends at tick 4800 (5.0s -> C5 held 4.5s unclosed -> MUST clamp to 2.5s!)
    const bytes = buildSmf(0, 480, [[
      ...vlq(0), 0x99, 36, 110, // ch10 kick unclosed
      ...vlq(240), 0x99, 38, 100, // ch10 snare
      ...vlq(240), 0x89, 38, 0, // close snare @ tick 480
      ...vlq(0), 0x90, 72, 90, // unclosed C5 @ tick 480
      ...vlq(4320), 0xff, 0x2f, 0x00, // end @ tick 4800 (5.0s)
    ]]);
    const parsed = parseSmfMidi(bytes);
    expect(parsed.noteCount).toBe(3);
    const kick = parsed.notes.find((n) => n.channel === 9 && n.note === 36)!;
    const snare = parsed.notes.find((n) => n.channel === 9 && n.note === 38)!;
    const c5 = parsed.notes.find((n) => n.channel === 0 && n.note === 72)!;
    expect(kick.durationSec).toBeLessThanOrEqual(2.5);
    expect(snare.durationSec).toBeCloseTo(0.25, 3);
    expect(c5.durationSec).toBeCloseTo(2.5, 4);
  });

  it('supports valid SMPTE time division fallback and reports structured errors on corrupt/empty MIDI', () => {
    // 0xe728 = -25 fps, 40 ticks/frame => 1000 ticks/sec
    const smpte = buildSmf(0, 0xe728, [[
      ...vlq(0), 0x90, 60, 80,
      ...vlq(1000), 0x80, 60, 0,
      ...vlq(0), 0xff, 0x2f, 0x00,
    ]]);
    const parsedSmpte = parseSmfMidi(smpte);
    expect(parsedSmpte.noteCount).toBe(1);
    expect(parsedSmpte.totalDurationSec).toBeCloseTo(1.0, 3);

    // Empty-note valid SMF returns structured error cleanly
    const empty = buildSmf(0, 480, [[...vlq(0), 0xff, 0x2f, 0x00]]);
    const parsedEmpty = parseSmfMidi(empty);
    expect(parsedEmpty.noteCount).toBe(0);
    expect(parsedEmpty.error).toBeTruthy();

    // Corrupt bytes handled safely without crashing
    const bad = parseSmfMidiSafe(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
    expect(bad.noteCount).toBe(0);
    expect(bad.error).toBeTruthy();

    // Division 0 throws
    expect(() => parseSmfMidi(buildSmf(0, 0, [[...vlq(0), 0xff, 0x2f, 0x00]]))).toThrow();
  });

  it('ignores running status reuse immediately after Meta or SysEx bytes', () => {
    // Meta cancels running status, so stray data bytes after Meta do not produce phantom notes
    const bytes = buildSmf(0, 480, [[
      ...vlq(0), 0x90, 60, 90,
      ...vlq(240), 0x80, 60, 0,
      ...vlq(0), 0xff, 0x01, 0x01, 0x41, // Text meta cancels running status
      ...vlq(0), 62, 90, // stray data byte without status -> stops safely
      ...vlq(0), 0xff, 0x2f, 0x00,
    ]]);
    const parsed = parseSmfMidi(bytes);
    expect(parsed.noteCount).toBe(1);
    expect(parsed.notes[0]!.note).toBe(60);
  });
});

describe('v3.7.1 Spatial Gramophone error diagnostics & status', () => {
  it('reports no_seeders and parse_error once per cooldown instead of looping silently', async () => {
    const errors: Array<{ kind: string; title: string }> = [];
    const ctrl = createSpatialGramophoneController({
      onError: (kind, title) => errors.push({ kind, title }),
    });
    ctrl.unlock();
    const disc = makeDisc('d1', 'Missing Track', 'b'.repeat(64));
    const snap = [{ artifactId: 'sv_0_0_gramophone', x: 0, z: 0, state: { disc, playing: true, startedAt: 1000, durationSec: 10, loop: true } }];

    ctrl.sync({ x: 0, z: 0 }, snap, async () => null, 1500);
    await wait(30);
    ctrl.sync({ x: 0, z: 0 }, snap, async () => null, 2000);
    await wait(30);
    expect(errors).toEqual([{ kind: 'no_seeders', title: 'Missing Track' }]);
    expect(ctrl.getStatus().lastError?.kind).toBe('no_seeders');

    const badDisc = makeDisc('d2', 'Corrupt Track', 'c'.repeat(64));
    const badSnap = [{ artifactId: 'sv_0_0_gramophone', x: 0, z: 0, state: { disc: badDisc, playing: true, startedAt: 1000, durationSec: 10, loop: true } }];
    ctrl.sync({ x: 0, z: 0 }, badSnap, async () => new Uint8Array([1, 2, 3]), 1500);
    await wait(30);
    expect(errors[1]).toEqual({ kind: 'parse_error', title: 'Corrupt Track' });

    const goodDisc = makeDisc('d3', 'Starter', 'd'.repeat(64));
    const goodSnap = [{ artifactId: 'sv_0_0_gramophone', x: 0, z: 0, state: { disc: goodDisc, playing: true, startedAt: 1000, durationSec: 8.4, loop: true } }];
    ctrl.sync({ x: 0, z: 0 }, goodSnap, async () => buildStarterLullabyMidi(), 2000);
    await wait(40);
    const status = ctrl.getStatus();
    expect(status.playing).toBe(true);
    expect(status.noteCount).toBeGreaterThan(10);
    expect(status.lastError).toBeNull();
    ctrl.dispose();
  });
});

describe('v3.7.1 Direct Minecraft-style Gramophone [E] interaction', () => {
  const makeMockTown = () => ({
    peerId: 'f'.repeat(64),
    unlockGramophoneAudio: vi.fn(),
    gramophoneInsert: vi.fn(async () => null),
    gramophoneSwap: vi.fn(async () => null),
    gramophoneEject: vi.fn(() => null),
    finishHaul: vi.fn(() => null),
  }) as unknown as TownClient & {
    unlockGramophoneAudio: ReturnType<typeof vi.fn>;
    gramophoneInsert: ReturnType<typeof vi.fn>;
    gramophoneSwap: ReturnType<typeof vi.fn>;
    gramophoneEject: ReturnType<typeof vi.fn>;
  };

  it('Case A: empty + holding disc inserts & plays immediately with zero modal', async () => {
    const disc = makeDisc('d1', 'Plaza Waltz');
    const inv = emptyInventory(8);
    inv.slots[0] = { kind: 'item', itemId: 'disc_relic', qty: 1, label: disc.title, relic: disc };
    inv.heldSlot = 0;
    patchTown({ nearby: 'artifact', nearbyId: 'sv_0_0_gramophone', artifacts: [makeGramophone(null)], inventory: inv });
    const town = makeMockTown();
    interact(town);
    await wait(10);
    expect(town.unlockGramophoneAudio).toHaveBeenCalledTimes(1);
    expect(town.gramophoneInsert).toHaveBeenCalledWith('sv_0_0_gramophone', 0);
    expect(useTownStore.getState().mediaStationId).toBeNull();
    expect(useTownStore.getState().inspectedArtifactId).toBeNull();
    expect(useTownStore.getState().toast).toContain('Plaza Waltz');
  });

  it('Case B: loaded + holding different disc performs 1-step swap with zero modal', async () => {
    const oldDisc = makeDisc('d1', 'Old Song');
    const newDisc = makeDisc('d2', 'New Song');
    const inv = emptyInventory(8);
    inv.slots[2] = { kind: 'item', itemId: 'disc_relic', qty: 1, label: newDisc.title, relic: newDisc };
    inv.heldSlot = 2;
    patchTown({ nearby: 'artifact', nearbyId: 'sv_0_0_gramophone', artifacts: [makeGramophone(oldDisc, true)], inventory: inv });
    const town = makeMockTown();
    interact(town);
    await wait(10);
    expect(town.gramophoneSwap).toHaveBeenCalledWith('sv_0_0_gramophone', 2);
    expect(useTownStore.getState().mediaStationId).toBeNull();
    expect(useTownStore.getState().toast).toContain('New Song');
  });

  it('Case C: loaded + not holding disc ejects immediately (full backpack defers to drop toast)', () => {
    const oldDisc = makeDisc('d1', 'Old Song');
    patchTown({ nearby: 'artifact', nearbyId: 'sv_0_0_gramophone', artifacts: [makeGramophone(oldDisc, true)], inventory: emptyInventory(8) });
    const town = makeMockTown();
    interact(town);
    expect(town.gramophoneEject).toHaveBeenCalledWith('sv_0_0_gramophone');
    expect(useTownStore.getState().mediaStationId).toBeNull();
    expect(useTownStore.getState().toast).toContain('Old Song');

    // Full backpack case: interact does not overwrite the ground-drop toast
    const full = emptyInventory(8);
    for (let i = 0; i < 8; i += 1) full.slots[i] = { kind: 'item', itemId: 'stone', qty: 1 };
    patchTown({ toast: null, inventory: full });
    interact(town);
    expect(town.gramophoneEject).toHaveBeenCalledTimes(2);
    expect(useTownStore.getState().toast).toBeNull();
  });

  it('Case D & Shift+E: empty without disc shows hint toast (mentioning slot if present); Shift+E opens ArtifactStage', () => {
    const inv = emptyInventory(8);
    const disc = makeDisc('d1', 'Hidden Disc');
    inv.slots[2] = { kind: 'item', itemId: 'disc_relic', qty: 1, label: disc.title, relic: disc };
    inv.heldSlot = 0;
    patchTown({ nearby: 'artifact', nearbyId: 'sv_0_0_gramophone', artifacts: [makeGramophone(null)], inventory: inv });
    const town = makeMockTown();
    interact(town);
    expect(useTownStore.getState().mediaStationId).toBeNull();
    expect(useTownStore.getState().toast).toContain('3');

    patchTown({ inventory: emptyInventory(8), toast: null });
    interact(town);
    expect(useTownStore.getState().mediaStationId).toBeNull();
    expect(useTownStore.getState().toast).toContain('.mid');

    interact(town, { shiftKey: true });
    expect(useTownStore.getState().inspectedArtifactId).toBe('sv_0_0_gramophone');
    expect(useTownStore.getState().mediaStationId).toBeNull();
  });
});

describe('Legacy prop CRDT state composition', () => {
  it('applies artifactStates written by another peer onto a migrated legacy prop', async () => {
    const creator = newSigner();
    const mover = newSigner();
    const world = createYjsWorld({ signer: creator, onChange: () => {}, links: () => [], send: () => {} });
    world.setWindow(['0_0']);
    await wait(30);
    const prop = makeProp(creator.peerId, { id: 'shared-bench', prefabId: 'bench', pos: { x: 2, y: 0, z: 3 } });
    expect(world.placeProp(prop)).toBe(true);
    world.flushView();
    const base = world.view('0_0').artifacts.find((a) => a.artifactId === 'prop_shared-bench')!;
    expect(base).toBeTruthy();

    const moved: SemanticArtifact = { ...base, pos: { x: 6, y: 0, z: 7 }, lastMutatedAt: Date.now() + 100 };
    expect(world.putArtifact('0_0', moved, mover)).toBe(true);
    world.flushView();
    const updated = world.view('0_0').artifacts.find((a) => a.artifactId === 'prop_shared-bench')!;
    expect(updated.pos?.x).toBe(6);
    expect(updated.pos?.z).toBe(7);
    world.close();
  });
});
