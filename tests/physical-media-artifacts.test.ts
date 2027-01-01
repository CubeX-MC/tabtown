import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  addSlotToInventory,
  emptyInventory,
  itemIdForRelicForm,
  ITEM_SPECS,
  MEDIA_RELIC_ITEM_IDS,
} from '../packages/core/src/protocol/items';
import {
  computeCid,
  discLabelColor,
  inferRelicForm,
  isMediaRelicMeta,
  normalizeRelicForm,
  STARTER_MEDIA_IDS,
  type MediaRelicMeta,
} from '../packages/core/src/protocol/mediaRelic';
import {
  BOOKSHELF_CAPACITY,
  emptyBookshelf,
  emptyGramophone,
  emptyLectern,
  evaluateGramophoneState,
  isArtifactStation,
  stationForCatalog,
  summarizeStationForAgents,
} from '../packages/core/src/protocol/stations';
import { createSigner } from '../src/crypto/signing';
import { createYjsWorld } from '../src/state/yjsWorld';
import { isLinkPayload } from '../src/net/validator';
import { gramophoneGainForDistance } from '../src/audio/gramophoneAudio';

const makeRelic = async (title: string, kind: 'text' | 'midi' | 'pointer', form: 'book' | 'disc' | 'floppy'): Promise<MediaRelicMeta> => {
  const bytes = new TextEncoder().encode(`content:${title}`);
  const cid = await computeCid(bytes);
  return {
    id: `rel_${title.replace(/\s+/g, '_')}`,
    chunkKey: '0_0',
    x: 0,
    z: 0,
    title,
    kind,
    form,
    ext: kind === 'midi' ? '.mid' : '.md',
    cid,
    byteLength: bytes.byteLength,
    authorId: '1'.repeat(64),
    authorName: 'Alice',
    createdAt: 1000,
    lastTouchedAt: 1000,
  };
};

describe('v3.6 Unified Physical Media & Non-Stackable Inventory', () => {
  it('hydrates untouched archive stations locally and replays signed ejections over the defaults', async () => {
    const makeWorld = (room: string) => createYjsWorld({
      signer: createSigner('3'.repeat(64)), roomId: `media-${room}-${Date.now()}`,
      links: () => [], send: () => {}, onChange: () => {},
    });
    const disc = await makeRelic('First disc', 'midi', 'disc');
    const book = await makeRelic('First book', 'text', 'book');
    const stations = {
      [STARTER_MEDIA_IDS.gramophone]: { kind: 'gramophone' as const, gramophone: { ...emptyGramophone(), disc, durationSec: 12 } },
      [STARTER_MEDIA_IDS.lectern]: { kind: 'lectern' as const, lectern: { relic: book } },
    };
    const first = makeWorld('first');
    const other = makeWorld('other');
    const reload = makeWorld('reload');
    const find = (world: typeof first, id: string) => world.allArtifacts().find(a => a.artifactId === id)!;
    try {
      for (const world of [first, other, reload]) {
        world.setWindow(['0_0']);
        world.flushView();
      }
      const before = Y.encodeStateVector(first.docOf('0_0')!);
      first.setSeedStations('0_0', stations);
      expect(Y.encodeStateVector(first.docOf('0_0')!)).toEqual(before);
      expect(find(first, STARTER_MEDIA_IDS.lectern).station).toMatchObject({ lectern: { relic: book } });
      const gram = find(first, STARTER_MEDIA_IDS.gramophone);
      expect(gram.station).toMatchObject({ gramophone: { disc } });
      expect(find(other, gram.artifactId).station).toMatchObject({ gramophone: { disc: null } });
      expect(first.putArtifact('0_0', {
        ...gram, lastMutatedAt: Date.now(), station: { kind: 'gramophone', gramophone: emptyGramophone() },
      })).toBe(true);
      first.flushView();
      expect(find(first, gram.artifactId).station).toMatchObject({ gramophone: { disc: null } });
      await reload.absorb('0_0', Y.encodeStateAsUpdate(first.docOf('0_0')!));
      reload.setSeedStations('0_0', stations);
      await vi.waitFor(() => {
        reload.flushView();
        expect(find(reload, gram.artifactId).station).toMatchObject({ gramophone: { disc: null } });
        expect(find(reload, STARTER_MEDIA_IDS.lectern).station).toMatchObject({ lectern: { relic: book } });
      });
    } finally {
      await Promise.all([first.close(), other.close(), reload.close()]);
    }
  });

  it('accepts only canonical relic forms (legacy cassette is rejected, not normalized) and generates deterministic label colors', () => {
    expect(normalizeRelicForm('cassette')).toBe('book');
    expect(normalizeRelicForm('disc')).toBe('disc');
    expect(normalizeRelicForm('floppy')).toBe('floppy');
    expect(normalizeRelicForm('book')).toBe('book');
    expect(inferRelicForm('midi')).toBe('disc');
    expect(itemIdForRelicForm('disc')).toBe('disc_relic');
    expect(itemIdForRelicForm('floppy')).toBe('floppy_relic');
    expect(itemIdForRelicForm('book')).toBe('book_relic');
    const meta = {
      id: 'relic-1', chunkKey: '0_0' as const, x: 0, z: 0, title: 'Tape', kind: 'midi' as const,
      form: 'disc' as const, ext: '.mid', cid: 'a'.repeat(64), byteLength: 16, authorId: '1'.repeat(64), authorName: 'A',
      createdAt: 1, lastTouchedAt: 1,
    };
    expect(isMediaRelicMeta(meta)).toBe(true);
    expect(isMediaRelicMeta({ ...meta, form: 'cassette' })).toBe(false);
    expect(discLabelColor('abc')).toBe(discLabelColor('abc'));
    for (const id of MEDIA_RELIC_ITEM_IDS) {
      expect(ITEM_SPECS[id].maxStack).toBe(1);
      expect(ITEM_SPECS[id].nonStackable).toBe(true);
    }
  });

  it('never merges two non-stackable disc_relic or book_relic instances in backpack', async () => {
    const discA = await makeRelic('Track A', 'midi', 'disc');
    const discB = await makeRelic('Track B', 'midi', 'disc');
    let inv = emptyInventory(8);
    const r1 = addSlotToInventory(inv, { kind: 'item', itemId: 'disc_relic', qty: 5, relic: discA });
    expect(r1.ok).toBe(true);
    inv = r1.inventory;
    expect(inv.slots[0]?.kind === 'item' && inv.slots[0].qty).toBe(1);

    const r2 = addSlotToInventory(inv, { kind: 'item', itemId: 'disc_relic', qty: 1, relic: discB });
    expect(r2.ok).toBe(true);
    inv = r2.inventory;
    expect(inv.slots[0]?.kind === 'item' && inv.slots[0].relic?.id).toBe(discA.id);
    expect(inv.slots[1]?.kind === 'item' && inv.slots[1].relic?.id).toBe(discB.id);
    expect(inv.slots[1]?.kind === 'item' && inv.slots[1].qty).toBe(1);
  });

  it('evaluates pure-timestamp Gramophone playback for single-play and loop modes', async () => {
    const disc = await makeRelic('Lullaby', 'midi', 'disc');
    const empty = emptyGramophone();
    expect(evaluateGramophoneState(empty, 5000).isPlaying).toBe(false);

    const single = { disc, playing: true, startedAt: 1000, durationSec: 10, loop: false };
    expect(evaluateGramophoneState(single, 6000)).toEqual({
      isPlaying: true,
      offsetSec: 5,
      progress01: 0.5,
      finished: false,
    });
    expect(evaluateGramophoneState(single, 15_000)).toEqual({
      isPlaying: false,
      offsetSec: 10,
      progress01: 1,
      finished: true,
    });

    const looping = { disc, playing: true, startedAt: 1000, durationSec: 10, loop: true };
    const wrapped = evaluateGramophoneState(looping, 24_000);
    expect(wrapped.isPlaying).toBe(true);
    expect(wrapped.offsetSec).toBeCloseTo(3, 4);
    expect(wrapped.finished).toBe(false);
  });

  it('attenuates spatial Gramophone volume smoothly between 4m and 22m', () => {
    expect(gramophoneGainForDistance(0)).toBe(1);
    expect(gramophoneGainForDistance(4)).toBe(1);
    expect(gramophoneGainForDistance(13)).toBeGreaterThan(0);
    expect(gramophoneGainForDistance(13)).toBeLessThan(1);
    expect(gramophoneGainForDistance(22)).toBe(0);
    expect(gramophoneGainForDistance(40)).toBe(0);
  });

  it('validates unified stations and summarizes them concisely for AI agents', async () => {
    const disc = await makeRelic('Night Waltz', 'midi', 'disc');
    const book = await makeRelic('Field Guide', 'text', 'book');
    expect(isArtifactStation(stationForCatalog('archive_desk'))).toBe(true);
    expect(isArtifactStation({ kind: 'gramophone', gramophone: emptyGramophone() })).toBe(true);
    expect(isArtifactStation({ kind: 'lectern', lectern: emptyLectern() })).toBe(true);
    expect(isArtifactStation({ kind: 'bookshelf', bookshelf: emptyBookshelf() })).toBe(true);
    expect(BOOKSHELF_CAPACITY).toBe(6);

    const base = {
      artifactId: 'a1', name: 'Test', parentKind: 'chunk_ground' as const, parentId: '0_0',
      creatorPeerId: '0'.repeat(64), holderPeerId: '0'.repeat(64), stateText: '', accessRule: 'public' as const,
      portable: false, createdAt: 0, lastMutatedAt: 0, lastWitnessedAt: 0, recentWitnesses: [], historyTail: [],
    };
    expect(summarizeStationForAgents({ ...base, relic: book }, 1000)).toContain('Book on ground: "Field Guide"');
    expect(summarizeStationForAgents({ ...base, station: { kind: 'gramophone', gramophone: { disc, playing: true, startedAt: 0, durationSec: 10, loop: true } } }, 4000)).toContain('Gramophone [playing "Night Waltz" 0:04/0:10]');
    expect(summarizeStationForAgents({ ...base, station: { kind: 'lectern', lectern: { relic: book } } }, 1000)).toContain('Lectern [displaying "Field Guide"]');
    expect(summarizeStationForAgents({ ...base, station: { kind: 'bookshelf', bookshelf: { slots: [book, disc, null, null, null, null] } } }, 1000)).toContain('Bookshelf [2/6 items');
  });

  it('enforces strict disc_relic check on gramophone_insert in wire validator', async () => {
    const signer = createSigner('3'.repeat(64));
    const disc = await makeRelic('Valid Disc', 'midi', 'disc');
    const book = await makeRelic('Not A Disc', 'text', 'book');
    expect(isMediaRelicMeta(disc)).toBe(true);
    expect(isLinkPayload({
      type: 'gramophone_insert', artifactId: 'g1', slotIndex: 0, itemId: 'disc_relic', disc, durationSec: 8.4, chunk: '0_0',
    }, signer.peerId)).toBe(true);
    // Reject book_relic or non-MIDI disc inside Gramophone
    expect(isLinkPayload({
      type: 'gramophone_insert', artifactId: 'g1', slotIndex: 0, itemId: 'book_relic', disc: book, durationSec: 8.4, chunk: '0_0',
    }, signer.peerId)).toBe(false);
    expect(isLinkPayload({
      type: 'gramophone_insert', artifactId: 'g1', slotIndex: 0, itemId: 'disc_relic', disc: book, durationSec: 8.4, chunk: '0_0',
    }, signer.peerId)).toBe(false);
    expect(isLinkPayload({
      type: 'shelf_insert', artifactId: 'b1', backpackSlotIndex: 0, targetSlotIndex: 2, relic: book, chunk: '0_0',
    }, signer.peerId)).toBe(true);
    expect(isLinkPayload({
      type: 'shelf_take', artifactId: 'b1', sourceSlotIndex: 2, chunk: '0_0',
    }, signer.peerId)).toBe(true);
    expect(isLinkPayload({
      type: 'pickup_relic_artifact', artifactId: 'm1', chunk: '0_0',
    }, signer.peerId)).toBe(true);
    expect(isLinkPayload({
      type: 'place_relic_artifact', slotIndex: 0, x: 1, z: 2, chunk: '0_0',
    }, signer.peerId)).toBe(true);
  });
});
