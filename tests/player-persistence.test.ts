import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKPACK_SLOTS,
  addSlotToInventory,
  emptyInventory,
  type ActorInventory,
  type ItemSlot,
} from '../packages/core/src/protocol/items';
import { computeCid, type MediaRelicMeta } from '../packages/core/src/protocol/mediaRelic';
import { computeDecayedVitals } from '../packages/core/src/protocol/vitals';
import { createMediaBlobStore } from '../src/state/mediaBlobStore';
import {
  PLAYER_STATE_VERSION,
  buildPlayerSnapshot,
  createPlayerPersistence,
  hydratePlayerState,
  loadPlayerState,
  normalizeRoomKey,
  parsePlayerSnapshot,
  playerStateKey,
  sanitizeInventory,
  savePlayerStateNow,
} from '../src/state/playerPersistence';
import { kvDelete, kvSet } from '../src/crypto/idb';

const AUTHOR_ID = 'a'.repeat(64);
const OTHER_ACTOR_ID = 'b'.repeat(64);
const POINTER_HTTPS = 'https://archive.example.org/relic/notes';
const POINTER_MAGNET = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567';

const makeLocalStorageMock = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
};

describe('playerPersistence', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeLocalStorageMock());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('round-trips stackable items + multiple non-stackable disc/book/floppy relics with full MediaRelicMeta', async () => {
    const discABytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0]);
    const discBBytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 1, 1, 0xe0]);
    const bookBytes = new TextEncoder().encode('# Field Guide\nHello world');
    const [discACid, discBCid, bookCid] = await Promise.all([
      computeCid(discABytes),
      computeCid(discBBytes),
      computeCid(bookBytes),
    ]);

    const discA: MediaRelicMeta = {
      id: 'rel_disc_a',
      chunkKey: '0_0',
      x: -11.4,
      z: -10.8,
      title: 'Format1 Groove',
      kind: 'midi',
      form: 'disc',
      ext: '.mid',
      cid: discACid,
      byteLength: discABytes.byteLength,
      authorId: AUTHOR_ID,
      authorName: 'VinylListener',
      createdAt: 1_700_000_000_000,
      lastTouchedAt: 1_700_000_050_000,
      pointerUri: POINTER_HTTPS,
      pointerVerifiedAt: 1_700_000_060_000,
      copyOfId: 'rel_origin_0',
    };
    const discB: MediaRelicMeta = {
      id: 'rel_disc_b',
      chunkKey: '0_0',
      x: -10.2,
      z: -9.5,
      title: 'Midnight Waltz',
      kind: 'midi',
      form: 'disc',
      ext: '.mid',
      cid: discBCid,
      byteLength: discBBytes.byteLength,
      authorId: AUTHOR_ID,
      authorName: 'VinylListener',
      createdAt: 1_700_000_010_000,
      lastTouchedAt: 1_700_000_070_000,
    };
    const book: MediaRelicMeta = {
      id: 'rel_book_1',
      chunkKey: '0_0',
      x: -10.0,
      z: -12.6,
      title: 'Archive Handbook',
      kind: 'text',
      form: 'book',
      ext: '.md',
      cid: bookCid,
      byteLength: bookBytes.byteLength,
      authorId: AUTHOR_ID,
      authorName: 'VinylListener',
      createdAt: 1_700_000_020_000,
      lastTouchedAt: 1_700_000_080_000,
    };
    const floppy: MediaRelicMeta = {
      id: 'rel_floppy_1',
      chunkKey: '0_0',
      x: -8.6,
      z: -10.8,
      title: 'Magnet Pointer Zine',
      kind: 'pointer',
      form: 'floppy',
      ext: '.txt',
      byteLength: 0,
      authorId: AUTHOR_ID,
      authorName: 'VinylListener',
      createdAt: 1_700_000_030_000,
      lastTouchedAt: 1_700_000_090_000,
      pointerUri: POINTER_MAGNET,
      pointerVerifiedAt: 1_700_000_095_000,
      copyOfId: 'rel_floppy_src',
    };

    let inv = emptyInventory(BACKPACK_SLOTS);
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'timber', qty: 5 }).inventory;
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'disc_relic', qty: 1, label: discA.title, relic: discA }).inventory;
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'disc_relic', qty: 1, label: discB.title, relic: discB }).inventory;
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'book_relic', qty: 1, label: book.title, relic: book }).inventory;
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'floppy_relic', qty: 1, label: floppy.title, relic: floppy }).inventory;
    inv = addSlotToInventory(inv, { kind: 'artifact', artifactId: 'micro_1', name: 'Clay Fox' }).inventory;

    // Deliberately attach unexpected raw bytes on a copy to verify zero raw bytes enter storage.
    const dirtyInv: ActorInventory = {
      ...inv,
      slots: inv.slots.map((s) => (s?.kind === 'item' && s.relic?.id === discA.id
        ? { ...s, relic: { ...s.relic, rawBytes: Array.from(discABytes) } as unknown as MediaRelicMeta }
        : s)),
    };

    const snapshot = buildPlayerSnapshot({
      roomId: 'town-room-1',
      actorId: AUTHOR_ID,
      inventory: dirtyInv,
      selectedSlot: 2,
      vitals: { hp: 76, hunger: 58, state: 'healthy', lastUpdatedAt: 1_700_000_100_000 },
      pos: { x: -11.2, y: 0, z: -9.4 },
      chunkKey: '0_0',
      savedAt: 1_700_000_100_000,
    });

    await savePlayerStateNow(snapshot);

    // Ensure zero rawBytes property survived in localStorage JSON
    const rawJson = localStorage.getItem(playerStateKey('town-room-1', AUTHOR_ID))!;
    expect(rawJson).not.toContain('rawBytes');

    const loaded = await loadPlayerState('town-room-1', AUTHOR_ID);
    expect(loaded).not.toBeNull();
    expect(loaded!.schemaVersion).toBe(PLAYER_STATE_VERSION);
    expect(loaded!.selectedSlot).toBe(2);
    expect(loaded!.inventory.heldSlot).toBe(2);
    expect(loaded!.pos).toEqual({ x: -11.2, y: 0, z: -9.4 });
    expect(loaded!.chunkKey).toBe('0_0');

    expect(loaded!.inventory.slots[0]).toEqual({ kind: 'item', itemId: 'timber', qty: 5 });
    expect(loaded!.inventory.slots[1]).toEqual({ kind: 'item', itemId: 'disc_relic', qty: 1, label: discA.title, relic: discA });
    expect(loaded!.inventory.slots[2]).toEqual({ kind: 'item', itemId: 'disc_relic', qty: 1, label: discB.title, relic: discB });
    expect(loaded!.inventory.slots[3]).toEqual({ kind: 'item', itemId: 'book_relic', qty: 1, label: book.title, relic: book });
    expect(loaded!.inventory.slots[4]).toEqual({ kind: 'item', itemId: 'floppy_relic', qty: 1, label: floppy.title, relic: floppy });
    expect(loaded!.inventory.slots[5]).toEqual({ kind: 'artifact', artifactId: 'micro_1', name: 'Clay Fox' });
    expect(loaded!.inventory.slots[6]).toBeNull();
    expect(loaded!.inventory.slots[7]).toBeNull();

    // Non-stackable relics remain distinct slots with qty=1
    const discs = loaded!.inventory.slots.filter((s): s is Extract<ItemSlot, { kind: 'item' }> => s?.kind === 'item' && s.itemId === 'disc_relic');
    expect(discs).toHaveLength(2);
    expect(discs[0]!.relic?.cid).toBe(discACid);
    expect(discs[1]!.relic?.cid).toBe(discBCid);
    expect(discs[0]!.qty).toBe(1);
    expect(discs[1]!.qty).toBe(1);

    // Reload from IndexedDB only (clear localStorage) to prove IDB persistence works independently too
    localStorage.clear();
    const fromIdbOnly = await loadPlayerState('town-room-1', AUTHOR_ID);
    expect(fromIdbOnly?.inventory.slots[1]).toEqual(loaded!.inventory.slots[1]);
    expect(fromIdbOnly?.inventory.slots[4]).toEqual(loaded!.inventory.slots[4]);
  });

  it('freezes offline vitals so returning 24 hours later does not starve or kill the player', () => {
    const logoutAt = 1_700_000_000_000;
    const returnAt = logoutAt + 24 * 60 * 60 * 1000;

    const saved = buildPlayerSnapshot({
      roomId: 'alpha',
      actorId: AUTHOR_ID,
      inventory: emptyInventory(BACKPACK_SLOTS),
      selectedSlot: 0,
      vitals: { hp: 82, hunger: 41, state: 'healthy', lastUpdatedAt: logoutAt },
      pos: { x: 2, y: 0, z: -3 },
      savedAt: logoutAt,
    });

    const hydrated = hydratePlayerState(saved, returnAt);
    expect(hydrated.restoredFromSave).toBe(true);
    expect(hydrated.vitals.hp).toBe(82);
    expect(hydrated.vitals.hunger).toBe(41);
    expect(hydrated.vitals.state).toBe('healthy');
    expect(hydrated.vitals.lastVitalSyncAt).toBe(returnAt);

    // Next foreground tick immediately after returning must NOT starve the player
    const afterTick = computeDecayedVitals(hydrated.vitals, returnAt + 500, {
      isMoving: false,
      isSprinting: false,
      isCrouching: false,
      isOnline: true,
    });
    expect(afterTick.state).toBe('healthy');
    expect(afterTick.hp).toBe(82);
    expect(afterTick.hunger).toBeGreaterThan(40);

    // Downed player stays downed with reason preserved
    const downedSnap = buildPlayerSnapshot({
      roomId: 'alpha',
      actorId: AUTHOR_ID,
      inventory: emptyInventory(BACKPACK_SLOTS),
      vitals: { hp: 0, hunger: 10, state: 'downed', lastUpdatedAt: logoutAt, downedReason: 'starvation' },
      pos: { x: 0, y: 0, z: 0 },
      savedAt: logoutAt,
    });
    const downedHydrated = hydratePlayerState(downedSnap, returnAt);
    expect(downedHydrated.vitals.state).toBe('downed');
    expect(downedHydrated.vitals.downedReason).toBe('starvation');
    expect(downedHydrated.vitals.downedAt).toBe(logoutAt);
  });

  it('does not overwrite a returning player inventory with starter defaults', async () => {
    const bytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0]);
    const cid = await computeCid(bytes);
    let savedInv = emptyInventory(BACKPACK_SLOTS);
    savedInv = addSlotToInventory(savedInv, {
      kind: 'item',
      itemId: 'disc_relic',
      qty: 1,
      label: 'Saved Disc',
      relic: {
        id: 'rel_saved',
        chunkKey: '0_0',
        x: 0,
        z: 0,
        title: 'Saved Disc',
        kind: 'midi',
        form: 'disc',
        ext: '.mid',
        cid,
        byteLength: bytes.byteLength,
        authorId: AUTHOR_ID,
        authorName: 'Alice',
        createdAt: 100,
        lastTouchedAt: 100,
      },
    }).inventory;

    const saved = buildPlayerSnapshot({
      roomId: 'main',
      actorId: AUTHOR_ID,
      inventory: savedInv,
      selectedSlot: 0,
      vitals: { hp: 90, hunger: 70, state: 'healthy', lastUpdatedAt: 1000 },
      pos: { x: 4, y: 0, z: -2 },
      savedAt: 1000,
    });

    const starterInventory = vi.fn(() => addSlotToInventory(emptyInventory(BACKPACK_SLOTS), { kind: 'item', itemId: 'bread', qty: 3 }).inventory);
    const starterPos = vi.fn(() => ({ x: 99, y: 0, z: 99 }));
    const hydrated = hydratePlayerState(saved, 5000, { inventory: starterInventory, pos: starterPos });

    expect(hydrated.restoredFromSave).toBe(true);
    expect(starterInventory).not.toHaveBeenCalled();
    expect(starterPos).not.toHaveBeenCalled();
    expect(hydrated.inventory.slots[0]?.kind === 'item' && hydrated.inventory.slots[0].relic?.cid).toBe(cid);
    expect(hydrated.inventory.slots.some((s) => s?.kind === 'item' && s.itemId === 'bread')).toBe(false);

    // First-time player (null snapshot) DOES receive starter defaults
    const fresh = hydratePlayerState(null, 5000, { inventory: starterInventory, pos: starterPos });
    expect(fresh.restoredFromSave).toBe(false);
    expect(starterInventory).toHaveBeenCalledTimes(1);
    expect(fresh.inventory.slots[0]).toEqual({ kind: 'item', itemId: 'bread', qty: 3 });
    expect(fresh.pos).toEqual({ x: 99, y: 0, z: 99 });
  });

  it('scopes storage cleanly by room + actorId, rejects bad versions, and picks newer save', async () => {
    expect(normalizeRoomKey(undefined)).toBe('town');
    expect(normalizeRoomKey('default')).toBe('town');
    expect(normalizeRoomKey('main')).toBe('town');
    expect(normalizeRoomKey('bad room with spaces!')).toBe('town');
    expect(normalizeRoomKey('  plaza_2  ')).toBe('plaza_2');

    const snapA = buildPlayerSnapshot({
      roomId: 'room-a',
      actorId: AUTHOR_ID,
      inventory: addSlotToInventory(emptyInventory(BACKPACK_SLOTS), { kind: 'item', itemId: 'timber', qty: 3 }).inventory,
      selectedSlot: 0,
      vitals: { hp: 80, hunger: 80, state: 'healthy', lastUpdatedAt: 10 },
      pos: { x: 1, y: 0, z: 2 },
      savedAt: 100,
    });
    const snapB = buildPlayerSnapshot({
      roomId: 'room-b',
      actorId: AUTHOR_ID,
      inventory: addSlotToInventory(emptyInventory(BACKPACK_SLOTS), { kind: 'item', itemId: 'stone', qty: 7 }).inventory,
      selectedSlot: 0,
      vitals: { hp: 60, hunger: 50, state: 'healthy', lastUpdatedAt: 20 },
      pos: { x: 5, y: 0, z: 6 },
      savedAt: 200,
    });

    await savePlayerStateNow(snapA);
    await savePlayerStateNow(snapB);
    expect((await loadPlayerState('room-a', AUTHOR_ID))?.inventory.slots[0]).toEqual({ kind: 'item', itemId: 'timber', qty: 3 });
    expect((await loadPlayerState('room-b', AUTHOR_ID))?.inventory.slots[0]).toEqual({ kind: 'item', itemId: 'stone', qty: 7 });
    expect(await loadPlayerState('room-a', OTHER_ACTOR_ID)).toBeNull();

    // Wrong schemaVersion / corrupted payloads rejected cleanly
    expect(parsePlayerSnapshot({ ...snapA, schemaVersion: 99 }, 'room-a', AUTHOR_ID)).toBeNull();
    expect(parsePlayerSnapshot(null, 'room-a', AUTHOR_ID)).toBeNull();
    expect(parsePlayerSnapshot({ ...snapA, pos: { x: Number.NaN, y: 0, z: 0 } }, 'room-a', AUTHOR_ID)).toBeNull();
    expect(parsePlayerSnapshot({ ...snapA, vitals: { ...snapA.vitals, state: 'invalid' } }, 'room-a', AUTHOR_ID)).toBeNull();
    expect(parsePlayerSnapshot({ ...snapA, inventory: null }, 'room-a', AUTHOR_ID)).toBeNull();
    expect(parsePlayerSnapshot({ ...snapA, savedAt: 'bad' }, 'room-a', AUTHOR_ID)).toBeNull();

    // Newer localStorage snapshot wins over older IndexedDB snapshot (simulating synchronous pagehide flush)
    const newer = { ...snapA, savedAt: 500, selectedSlot: 4 };
    localStorage.setItem(playerStateKey('room-a', AUTHOR_ID), JSON.stringify(newer));
    const winner = await loadPlayerState('room-a', AUTHOR_ID);
    expect(winner?.savedAt).toBe(500);
    expect(winner?.selectedSlot).toBe(4);

    // Newer IDB snapshot wins over older localStorage snapshot
    const evenNewer = { ...snapA, savedAt: 900, selectedSlot: 6 };
    await kvSet(playerStateKey('room-a', AUTHOR_ID), evenNewer);
    expect((await loadPlayerState('room-a', AUTHOR_ID))?.selectedSlot).toBe(6);

    // Corrupted individual slot becomes null without wiping valid sibling slots
    const sanitized = sanitizeInventory({
      capacity: 8,
      heldSlot: 99,
      slots: [
        { kind: 'item', itemId: 'timber', qty: 4 },
        { kind: 'item', itemId: 'disc_relic', qty: 9 }, // invalid: non-stackable maxStack=1
        { kind: 'item', itemId: 'unknown_item', qty: 1 },
      ],
    });
    expect(sanitized.heldSlot).toBe(7);
    expect(sanitized.slots[0]).toEqual({ kind: 'item', itemId: 'timber', qty: 4 });
    expect(sanitized.slots[1]).toBeNull();
    expect(sanitized.slots[2]).toBeNull();

    await kvDelete(playerStateKey('room-a', AUTHOR_ID));
  });

  it('debounces scheduled writes and flushes immediately on flushNow / dispose', async () => {
    const ctrl = createPlayerPersistence({ roomId: 'debounce-room', actorId: AUTHOR_ID, debounceMs: 120 });
    const makeSnap = (slot: number, savedAt: number) => buildPlayerSnapshot({
      roomId: 'debounce-room',
      actorId: AUTHOR_ID,
      inventory: emptyInventory(BACKPACK_SLOTS),
      selectedSlot: slot,
      vitals: { hp: 100, hunger: 100, state: 'healthy', lastUpdatedAt: savedAt },
      pos: { x: 0, y: 0, z: 0 },
      savedAt,
    });

    await ctrl.flushNow(); // no-op when nothing pending
    ctrl.schedule(makeSnap(1, 100));
    ctrl.schedule(makeSnap(3, 200));
    expect(localStorage.getItem(ctrl.key)).toBeNull();

    await new Promise((r) => setTimeout(r, 200));
    expect(JSON.parse(localStorage.getItem(ctrl.key)!).selectedSlot).toBe(3);

    // Synchronous flushNow bypasses debounce (pagehide / visibilitychange)
    ctrl.schedule(makeSnap(5, 300));
    await ctrl.flushNow();
    expect(JSON.parse(localStorage.getItem(ctrl.key)!).selectedSlot).toBe(5);

    // dispose flushes and ignores further schedules
    await ctrl.dispose(makeSnap(7, 400));
    expect(JSON.parse(localStorage.getItem(ctrl.key)!).selectedSlot).toBe(7);
    ctrl.schedule(makeSnap(2, 500));
    await new Promise((r) => setTimeout(r, 180));
    expect(JSON.parse(localStorage.getItem(ctrl.key)!).selectedSlot).toBe(7);
  });

  it('persists optional title, ext, and kind metadata inside mediaBlobStore.listMeta()', async () => {
    const store = createMediaBlobStore();
    await store.clearAll();
    const midiBytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0]);
    const cid = await computeCid(midiBytes);
    expect((await store.put(cid, midiBytes, { pinned: true, title: 'Vault Groove', ext: '.MID', kind: 'midi' })).ok).toBe(true);
    // Re-putting without metadata keeps existing title/ext/kind
    expect((await store.put(cid, midiBytes, { pinned: true })).ok).toBe(true);
    const meta = await store.listMeta();
    expect(meta).toHaveLength(1);
    expect(meta[0]).toMatchObject({ cid, pinned: true, title: 'Vault Groove', ext: '.mid', kind: 'midi' });
  });
});
