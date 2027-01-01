import { afterEach, describe, expect, test, vi } from 'vitest';
import { kvDelete, kvGet, kvSet } from '../src/crypto/idb';
import { loadExchange } from '../src/app/exchange';
import { createMaterials, loadMaterials } from '../src/app/materials';
import { createMutualAid, loadReputation } from '../src/app/mutualAid';
import { createBackpack } from '../src/app/backpack';
import { packMemorySlice, parseMemorySlice, MAX_CHUNKS } from '../src/state/memorySlice';
import { readRoomStorage, roomStorageKey, writeRoomStorage } from '../src/state/roomStorage';
import { readCold, writeCold } from '../src/state/coldStore';
import { wipeLocalWorld } from '../src/state/yjsWorld';
import type { ChunkDigest, PeerId } from '../src/types/protocol';

const peer = (ch: string): PeerId => ch.repeat(64);
const RENEW = new Intl.DateTimeFormat('sv').format(new Date(0));

afterEach(async () => {
  vi.restoreAllMocks();
  await kvDelete('claims');
  await kvDelete('materials');
  await kvDelete('reputation');
  await kvDelete('backpack');
  await wipeLocalWorld('p0-mem-a');
  await wipeLocalWorld('p0-mem-b');
});

describe('P0.5 room-scoped local persistence and memory slices', () => {
  test('room KV helper uses the v2 namespace and never falls back to legacy bare keys', async () => {
    expect(roomStorageKey('claims', 'qa-room')).toBe('v2:qa-room:claims');
    expect(roomStorageKey('claims', undefined)).toBe('v2:town:claims');
    await kvSet(roomStorageKey('claims', 'town'), { kind: 'town-new' });
    await kvSet('claims', { kind: 'legacy' });
    expect(await readRoomStorage('claims')).toEqual({ kind: 'town-new' });
    expect(await readRoomStorage('claims', 'town')).toEqual({ kind: 'town-new' });
    expect(await readRoomStorage('claims', 'qa-room')).toBeUndefined();
    await kvDelete(roomStorageKey('claims', 'town'));
    expect(await readRoomStorage('claims')).toBeUndefined();
    expect(await readRoomStorage('claims', 'town')).toBeUndefined();
    await writeRoomStorage('claims', 'qa-room', { kind: 'qa' });
    expect(await readRoomStorage('claims', 'qa-room')).toEqual({ kind: 'qa' });
    await kvDelete(roomStorageKey('claims', 'qa-room'));
    await kvDelete('claims');
  });

  test('claims and materials for different rooms never overwrite each other', async () => {
    const ledgerA = { holdings: [], issued: [{ tag: 'A' }], given: [] };
    const ledgerB = { holdings: [], issued: [{ tag: 'B' }], given: [] };
    await kvSet(roomStorageKey('claims', 'claims-a'), ledgerA);
    await kvSet(roomStorageKey('claims', 'claims-b'), ledgerB);
    expect(await loadExchange('claims-a')).toEqual(ledgerA);
    expect(await loadExchange('claims-b')).toEqual(ledgerB);
    await kvDelete(roomStorageKey('claims', 'claims-a'));
    await kvDelete(roomStorageKey('claims', 'claims-b'));

    const legacyMaterials = { blocks: 777, day: RENEW, visited: ['0_0'] as const };
    await kvSet('materials', legacyMaterials);
    expect(await loadMaterials()).toBeUndefined();
    expect(await kvGet(roomStorageKey('materials', 'mat-a'))).toBeUndefined();

    const matA = createMaterials({ blocks: 100, day: RENEW, visited: [] }, () => 0, 'mat-a');
    matA.earn('remember');
    await vi.waitFor(async () => {
      expect(await kvGet(roomStorageKey('materials', 'mat-a'))).toMatchObject({ blocks: 116 });
    });
    expect(await kvGet(roomStorageKey('materials', 'mat-b'))).toBeUndefined();
    expect(await kvGet('materials')).toEqual(legacyMaterials);
    expect(await kvGet(roomStorageKey('materials', 'mat-a'))).not.toEqual(await kvGet(roomStorageKey('materials', 'mat-b')));
    await kvDelete(roomStorageKey('materials', 'mat-a'));
  });

  test('reputation and backpack metadata are stored per room', async () => {
    const provider = peer('2');
    const aidA = createMutualAid({}, {
      peerId: peer('1'),
      selfActorId: `${peer('1').slice(0, 24)}:self`,
      transport: () => ({ broadcast: () => ({ seq: 1, timestamp: Date.now() }) }) as never,
      agents: () => ({}) as never,
      chunk: () => '0_0',
      isMuted: () => false,
      isHosting: () => false,
      priorityOf: () => 1,
      roomId: 'aid-a',
    });
    aidA.vouch(provider, 'chunk_seed', '0_0');
    await vi.waitFor(async () => {
      const stored = await loadReputation('aid-a');
      expect(stored.vouches?.some((v) => v.provider === provider)).toBe(true);
    }, { timeout: 2_500 });
    expect(await loadReputation('aid-b')).toEqual({});
    await kvDelete(roomStorageKey('reputation', 'aid-a'));

    const digest: ChunkDigest = {
      chunk: '1_1', propCount: 3, stateHash: 'a'.repeat(32), updatedAt: 1, ruinCount: 0,
    };
    const makeBackpack = (roomId: string) => createBackpack({
      world: () => ({
        openChunks: () => ['1_1'],
        digestOf: () => digest,
        hasWorkOf: () => true,
      }) as never,
      transport: () => ({}) as never,
      peerId: peer('1'),
      isSeeding: () => false,
      onSeeded: () => {},
      onServed: () => {},
      onRuins: () => {},
      roomId,
    });
    const bpA = makeBackpack('bp-a');
    bpA.pack(true);
    await vi.waitFor(async () => {
      expect(await kvGet(roomStorageKey('backpack', 'bp-a'))).toHaveLength(1);
    });
    const bpB = makeBackpack('bp-b');
    await bpB.load();
    expect(bpB.carriedChunks()).toEqual([]);
    expect(bpA.carriedChunks()).toEqual(['1_1']);
    await kvDelete(roomStorageKey('backpack', 'bp-a'));

    await writeCold('3_3', (doc) => void doc.getMap('props').set('cold', { id: 'cold' }), 'bp-a');
    await writeRoomStorage('backpack', 'bp-a', [{ ...digest, chunk: '3_3', isMine: true }]);
    const bpColdA = makeBackpack('bp-a');
    await bpColdA.load();
    expect(await bpColdA.vectors()).toHaveProperty('3_3');
    const bpColdB = makeBackpack('bp-b');
    await bpColdB.load();
    expect(await bpColdB.vectors()).toEqual({});
    await kvDelete(roomStorageKey('backpack', 'bp-a'));
  });

  test('memory slices are room-scoped, reject cross-room imports before merging, and enforce the 625-chunk export cap', async () => {
    await writeCold('0_0', (doc) => void doc.getMap('props').set('a', { id: 'a' }), 'p0-mem-a');
    await writeCold('4_4', (doc) => void doc.getMap('props').set('b', { id: 'b' }), 'p0-mem-b');
    const packedA = await packMemorySlice('p0-mem-a');
    const packedB = await packMemorySlice('p0-mem-b');
    expect(packedA.count).toBe(1);
    expect(JSON.parse(packedA.json).roomId).toBe('p0-mem-a');
    expect(parseMemorySlice(packedA.json, 'p0-mem-a').map(([chunk]) => chunk)).toEqual(['0_0']);
    expect(parseMemorySlice(packedB.json, 'p0-mem-b').map(([chunk]) => chunk)).toEqual(['4_4']);
    expect(() => parseMemorySlice(packedA.json, 'p0-mem-b')).toThrow(/其他房间/);
    expect(parseMemorySlice(packedA.json).map(([chunk]) => chunk)).toEqual(['0_0']);
    expect(await readCold('4_4', (doc) => doc.getMap('props').size, 'p0-mem-b')).toBe(1);
    expect(await readCold('0_0', (doc) => doc.getMap('props').size, 'p0-mem-a')).toBe(1);

    expect(MAX_CHUNKS).toBe(625);
    const validNames: string[] = [];
    for (let cx = -12; cx <= 12; cx += 1) {
      for (let cz = -12; cz <= 12; cz += 1) validNames.push(`town-v2-chunk-${cx}_${cz}`);
    }
    expect(validNames).toHaveLength(MAX_CHUNKS);
    const fakeDatabases = [...validNames, validNames[0]!].map((name) => ({ name, version: 1 })) as IDBDatabaseInfo[];
    vi.spyOn(indexedDB, 'databases').mockResolvedValue(fakeDatabases);
    await expect(packMemorySlice()).rejects.toThrow(/区块过多/);
  });
});
