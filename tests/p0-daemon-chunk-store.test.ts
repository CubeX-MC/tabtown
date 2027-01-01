import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  CHUNK_STORE_DEBOUNCE_MS,
  chunkStatePath,
  createChunkStore,
} from '../packages/daemon/src/adapters/chunkStore';
import { createFileStorage, createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import type { ExtendedTransportAdapter } from '../packages/daemon/src/adapters/webrtc';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import {
  COLLECTION_LIMITS, countItemInInventory, createSigner, generateSeedSmallvilleArtifacts,
  inventoryFromPackSlots, toStateRecord, writeCollectionEntry, type ActorInventory,
  generateSecretKeyHex,
  type SignedEnvelope,
} from '../packages/core/src/index';
import { createYjsWorld } from '../src/state/yjsWorld';

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'tabtown-p0-4-'));
  dirs.push(dir);
  return dir;
};

const mockTransport = (roomId: string): ExtendedTransportAdapter => ({
  kind: 'node-datachannel',
  appId: 'test-app',
  roomId,
  start: async () => {},
  stop: async () => {},
  setChunks: () => {},
  send: (_to, _env: SignedEnvelope<unknown>) => {},
  broadcast: (_env: SignedEnvelope<unknown>) => {},
  onMessage: () => () => {},
  peers: () => [],
  peerMeta: () => undefined,
});

afterEach(() => {
  vi.restoreAllMocks();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('P0.4 chunkStore and state.json decoupling', () => {
  test.each([0, 1])('a bounded chunk with %i available state keys cannot grant a rejected action or claim', async (free) => {
    const dir = tempDir();
    const roomId = 'full-map-' + free;
    const store = createChunkStore({ rootDir: dir, roomId });
    const doc = new Y.Doc();
    const stove = generateSeedSmallvilleArtifacts('0_0').find(a => a.catalogId === 'cooking_stove')!;
    const { maxTotal, maxPerAuthor } = COLLECTION_LIMITS.artifactStates;
    const others = Array.from({ length: Math.ceil(maxTotal / maxPerAuthor) }, () => createSigner(generateSecretKeyHex()));
    for (let i = 0; i < maxTotal - free; i++) {
      const author = others[i % others.length]!;
      const record = toStateRecord({ ...stove, artifactId: 'fixture-' + i }, author.peerId);
      expect(writeCollectionEntry(doc, 'artifactStates', record.id, author.sign(record))).toBe(true);
    }
    store.markDirty('0_0', doc);
    await store.dispose();
    const secretKeyHex = generateSecretKeyHex();
    const signer = createSigner(secretKeyHex);
    const world = createYjsWorld({ signer, roomId, links: () => [], send: () => {}, onChange: () => {} });
    try {
      world.setWindow(['0_0']);
      Y.applyUpdate(world.docOf('0_0')!, Y.encodeStateAsUpdate(doc));
      expect(world.putArtifact('0_0', stove)).toBe(free === 1);
      expect(world.putArtifactClaim('0_0', stove, 'out:fixture:1')).toBe(false);
    } finally {
      await world.close();
      doc.destroy();
    }

    const storage = createMemoryStorage();
    await storage.set('state:citizen', {
      inventory: inventoryFromPackSlots([{ slotIndex: 0, itemId: 'flour', qty: 2 }]),
      pos: { x: 0, y: 0, z: 0 }, chunkKey: '0_0',
    });
    const daemon = await createDaemonCitizen({
      secretKeyHex, displayName: 'Baker', chunks: ['0_0'], storage, roomId, chunkStoreDir: dir,
      transport: createLoopbackBus().connect(signer.peerId), nativeStepMs: 0, antiEntropyMs: 0,
    });
    await daemon.start();
    try {
      const created = await daemon.callTool('create_artifact', {
        name: 'Oven', parentKind: 'chunk_ground', parentId: '0_0', stateText: 'idle',
        accessRule: 'public', catalogId: 'cooking_stove',
      });
      expect(created.ok).toBe(true);
      const { artifactId } = created.data as { artifactId: string };
      const left = daemon.budget.remaining().hourlyMutationsLeft;
      const baked = await daemon.callTool('artifact_action', { artifactId, action: 'bake_bread' });
      expect(baked).toMatchObject(free ? { ok: true } : { ok: false, error: 'full_chunk' });
      const taken = await daemon.callTool('artifact_action', { artifactId, action: 'take_output' });
      expect(taken).toMatchObject({ ok: false, error: free ? 'full_chunk' : 'not_available' });
      expect(daemon.budget.remaining().hourlyMutationsLeft).toBe(left - free);
      const inv = daemon.readResource('town://inventory') as ActorInventory;
      expect(countItemInInventory(inv, 'flour')).toBe(2 - free);
      expect(countItemInInventory(inv, 'bread')).toBe(0);
    } finally {
      await daemon.stop();
    }
    const disk = new Y.Doc();
    Y.applyUpdate(disk, readFileSync(chunkStatePath(dir, roomId, '0_0')));
    const own = [...disk.getMap<SignedEnvelope<unknown>>('artifactStates').values()].filter(e => e.senderPeerId === signer.peerId);
    expect(own).toHaveLength(free);
    expect(own.some(e => Object.hasOwn(e.payload as object, 'claimOutput'))).toBe(false);
    disk.destroy();
  }, 15_000);

  test('writes raw Yjs binary snapshots atomically under chunks-v2/<roomId>/<chunkKey>.ydoc after debounce', async () => {
    expect(CHUNK_STORE_DEBOUNCE_MS).toBeGreaterThanOrEqual(3_000);
    expect(CHUNK_STORE_DEBOUNCE_MS).toBeLessThanOrEqual(5_000);
    const dir = tempDir();
    const store = createChunkStore({ rootDir: dir, roomId: 'qa-room', debounceMs: 15 });
    const doc = new Y.Doc();
    doc.getMap('props').set('p', { id: 'p', label: 'stored' });
    store.markDirty('0_0', doc);
    const path = chunkStatePath(dir, 'qa-room', '0_0');
    expect(path).toBe(join(dir, 'chunks-v2', 'qa-room', '0_0.ydoc'));
    await vi.waitFor(() => expect(existsSync(path)).toBe(true));
    expect(existsSync(`${path}.tmp`)).toBe(false);
    const bytes = new Uint8Array(readFileSync(path));
    const restored = new Y.Doc();
    Y.applyUpdate(restored, bytes);
    expect(restored.getMap('props').get('p')).toEqual({ id: 'p', label: 'stored' });
    expect(bytes).toEqual(Y.encodeStateAsUpdate(doc));

    doc.getMap('props').set('p2', { id: 'p2' });
    store.markDirty('0_0', doc);
    await store.dispose();
    const reloaded = createChunkStore({ rootDir: dir, roomId: 'qa-room' });
    const persisted = reloaded.loadSync('0_0');
    expect(persisted).not.toBeNull();
    const check = new Y.Doc();
    Y.applyUpdate(check, persisted!);
    expect(check.getMap('props').get('p2')).toEqual({ id: 'p2' });
    doc.destroy();
    restored.destroy();
    check.destroy();
  });

  test('a failed flush rejects promptly and retries the latest snapshot on the next flush', async () => {
    const dir = tempDir();
    const blocked = join(dir, 'blocked');
    writeFileSync(blocked, 'directory temporarily unavailable');
    const store = createChunkStore({ rootDir: blocked, roomId: 'qa-room' });
    const doc = new Y.Doc();
    doc.getMap('notes').set('n', 'before');
    store.markDirty('0_0', doc);
    const unblock = () => renameSync(blocked, join(dir, 'unblocked'));
    // A regressing flush would retry forever. Restore the path so the test can fail cleanly.
    const recovery = setTimeout(unblock, 1_000);
    try {
      await expect(store.flush()).rejects.toThrow();
      expect(store.dirtyCount()).toBe(1);
    } finally {
      clearTimeout(recovery);
      if (!existsSync(join(dir, 'unblocked'))) unblock();
    }
    doc.getMap('notes').set('n', 'after');
    store.markDirty('0_0', doc);
    await store.flush();
    expect(store.dirtyCount()).toBe(0);
    const restored = new Y.Doc();
    Y.applyUpdate(restored, store.loadSync('0_0')!);
    expect(restored.getMap('notes').get('n')).toBe('after');
    await store.dispose();
    doc.destroy();
    restored.destroy();
  });

  test('evicts a borrowed chunk by snapshotting bytes without retaining its Y.Doc', async () => {
    const dir = tempDir();
    const store = createChunkStore({ rootDir: dir, roomId: 'town', debounceMs: 5_000 });
    const doc = new Y.Doc();
    doc.getMap('notes').set('n', { id: 'n', title: 'evicted' });
    store.evict('2_3', doc);
    doc.destroy();
    const path = chunkStatePath(dir, 'town', '2_3');
    await vi.waitFor(() => expect(existsSync(path)).toBe(true));
    const restored = new Y.Doc();
    Y.applyUpdate(restored, store.loadSync('2_3')!);
    expect(restored.getMap('notes').get('n')).toEqual({ id: 'n', title: 'evicted' });
    restored.destroy();
    await store.dispose();
  });

  test('retains failed evictions as bytes and reports a persistent error on shutdown', async () => {
    const dir = tempDir();
    const root = join(dir, 'occupied');
    writeFileSync(root, 'blocked');
    const onError = vi.fn();
    const store = createChunkStore({ rootDir: root, onError });
    const doc = new Y.Doc();
    doc.getMap('notes').set('n', 'evicted');
    store.evict('1_0', doc);
    doc.destroy();
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
    await expect(store.dispose()).rejects.toThrow();
    expect(store.dirtyCount()).toBe(1);
    const restored = new Y.Doc();
    Y.applyUpdate(restored, store.loadSync('1_0')!);
    expect(restored.getMap('notes').get('n')).toBe('evicted');
    restored.destroy();
  });

  test('returns a reconciliation id instead of claiming a failed native checkpoint was saved', async () => {
    const dir = tempDir();
    const root = join(dir, 'occupied');
    writeFileSync(root, 'blocked');
    const citizen = await createDaemonCitizen({
      secretKeyHex: generateSecretKeyHex(), displayName: 'SaveBot', storage: createFileStorage(dir),
      transport: mockTransport('checkpoint'), chunkStoreDir: root, nativeStepMs: 0, antiEntropyMs: 0,
    });
    await citizen.start();
    try {
      const born = await citizen.callTool('create_native', {
        name: 'Tester', temperament: 'calm', coreValues: ['listen'], goal: 'guard', ticks: 3,
      });
      expect(born).toMatchObject({
        ok: false, error: 'native_persistence_failed', data: { applied: true, nativeId: expect.any(String) },
      });
    } finally {
      renameSync(root, join(dir, 'recovered'));
      await citizen.stop();
    }
    expect(existsSync(chunkStatePath(root, 'checkpoint', '0_0'))).toBe(true);
  });

  test('offline recovery verifies native state and cannot overwrite a room or import other collections', async () => {
    const dir = tempDir();
    const roomId = 'native-recovery';
    const opts = { secretKeyHex: generateSecretKeyHex(), displayName: 'Restorer', roomId, nativeStepMs: 0, antiEntropyMs: 0 };
    const original = await createDaemonCitizen({ ...opts, storage: createFileStorage(dir), transport: mockTransport(roomId) });
    await original.start();
    const born = await original.callTool('create_native', {
      name: 'Tester', temperament: 'calm', coreValues: ['listen'], goal: 'guard', ticks: 3,
    });
    const { nativeId } = born.data as { nativeId: string };
    await original.callTool('sponsor_native', { nativeId, ticks: 2 });
    await original.stop();
    const source = new Y.Doc();
    Y.applyUpdate(source, readFileSync(chunkStatePath(dir, roomId, '0_0')));
    source.getMap('notes').set('omit', 'unrelated');
    const backup = join(dir, 'backup.json');
    const saveBackup = () => writeFileSync(backup, JSON.stringify({
      'state:natives': [['0_0', Buffer.from(Y.encodeStateAsUpdate(source)).toString('base64')]],
    }));
    saveBackup();
    const before = readFileSync(backup);
    const out = join(dir, 'export');
    const run = (room: string, dest = out) => spawnSync(process.execPath, [
      join(import.meta.dirname, '../scripts/export-legacy-natives.mjs'), '--state', backup, '--room', room, '--out', dest,
    ], { encoding: 'utf8' });
    expect(run('../invalid').status).not.toBe(0);
    expect(existsSync(out)).toBe(false);
    const exported = run(roomId);
    expect(exported.status, exported.stderr).toBe(0);
    expect(JSON.parse(exported.stdout)).toMatchObject({ room: roomId, chunks: 1, residents: 1 });
    const path = chunkStatePath(out, roomId, '0_0');
    const bytes = readFileSync(path);
    expect(existsSync(chunkStatePath(out, 'town', '0_0'))).toBe(false);
    expect(run(roomId).status).not.toBe(0);
    expect(readFileSync(path)).toEqual(bytes);
    expect(readFileSync(backup)).toEqual(before);
    const copy = new Y.Doc();
    Y.applyUpdate(copy, bytes);
    expect(copy.getMap('nativeAgents').has(nativeId)).toBe(true);
    expect(copy.getMap('nativeSponsors').size).toBeGreaterThan(0);
    expect(copy.getMap('notes').size).toBe(0);
    copy.destroy();
    source.getMap('nativeAgents').set(nativeId, {});
    saveBackup();
    const invalid = join(dir, 'invalid');
    expect(run(roomId, invalid).status).not.toBe(0);
    expect(existsSync(invalid)).toBe(false);
    source.destroy();
    const recovered = await createDaemonCitizen({ ...opts, storage: createFileStorage(out), transport: mockTransport(roomId) });
    await recovered.start();
    try {
      expect(recovered.readResource('town://natives')).toMatchObject({ natives: [{ nativeId }] });
    } finally {
      await recovered.stop();
    }
  }, 20_000);

  test('daemon restores chunk data and natives from .ydoc after restart, with no Y.Doc Base64 in state.json', async () => {
    const dir = tempDir();
    const storage = createFileStorage(dir);
    const secretKeyHex = generateSecretKeyHex();
    const roomId = 'p0-persist-room';
    const transport = mockTransport(roomId);
    const first = await createDaemonCitizen({
      secretKeyHex,
      displayName: 'PersistBot',
      storage,
      transport,
      dataDir: dir,
      roomId,
      nativeStepMs: 0,
      antiEntropyMs: 0,
      chunkFlushDebounceMs: 4_000,
    });
    await first.start();
    const built = await first.callTool('build_blueprint', { blueprintId: 'signpost', x: 0, z: 10, label: 'Persist Me' });
    expect(built.ok).toBe(true);
    const born = await first.callTool('create_native', {
      name: '守石', temperament: '安静', coreValues: ['守信'], goal: '看路', ticks: 5,
    });
    expect(born.ok).toBe(true);
    const nativeId = (born.data as { nativeId: string }).nativeId;
    const path = chunkStatePath(dir, roomId, '0_0');
    // A successful MCP result must survive an immediate restart, even before stop().
    const checkpoint = new Y.Doc();
    try {
      expect(existsSync(path)).toBe(true);
      Y.applyUpdate(checkpoint, readFileSync(path));
      expect(checkpoint.getMap('nativeAgents').has(nativeId)).toBe(true);
      const sponsored = await first.callTool('sponsor_native', { nativeId, ticks: 2 });
      expect(sponsored.ok).toBe(true);
      Y.applyUpdate(checkpoint, readFileSync(path));
      const claims = checkpoint.getMap<{ terms: { claimId: string } }>('nativeSponsors');
      expect([...claims.values()].map(c => c.terms.claimId)).toContain((sponsored.data as { claimId: string }).claimId);
    } finally {
      checkpoint.destroy();
      await first.stop();
    }
    const storedDoc = new Y.Doc();
    Y.applyUpdate(storedDoc, new Uint8Array(readFileSync(path)));
    expect(storedDoc.getMap('artifacts').size).toBeGreaterThan(0);
    expect(storedDoc.getMap('props').size).toBe(0);
    expect([...storedDoc.getMap('nativeAgents').values()].map((r) => (r as { state: { nativeId: string } }).state.nativeId))
      .toContain(nativeId);

    const stateRaw = readFileSync(join(dir, 'state.json'), 'utf8');
    const state = JSON.parse(stateRaw) as Record<string, unknown>;
    expect(state['state:natives']).toBeUndefined();
    const ydocB64 = Buffer.from(Y.encodeStateAsUpdate(storedDoc)).toString('base64');
    expect(stateRaw).not.toContain(ydocB64.slice(0, 120));
    expect(stateRaw).not.toContain('nativeAgents');
    storedDoc.destroy();

    const second = await createDaemonCitizen({
      secretKeyHex,
      displayName: 'PersistBot',
      storage: createFileStorage(dir),
      transport: mockTransport(roomId),
      dataDir: dir,
      roomId,
      nativeStepMs: 0,
      antiEntropyMs: 0,
      chunkFlushDebounceMs: 4_000,
    });
    await second.start();
    await vi.waitFor(() => {
      const map = second.readResource('town://world-map') as { props: Array<{ id: string; kind: string }> };
      expect(map.props.some((p) => p.kind === 'signpost')).toBe(true);
      const natives = second.readResource('town://natives') as { natives: Array<{ nativeId: string }> };
      expect(natives.natives.map((n) => n.nativeId)).toContain(nativeId);
    });
    await second.stop();
  });
});
