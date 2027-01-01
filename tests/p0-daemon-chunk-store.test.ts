import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  CHUNK_STORE_DEBOUNCE_MS,
  chunkStatePath,
  createChunkStore,
} from '../packages/daemon/src/adapters/chunkStore';
import { createFileStorage } from '../packages/daemon/src/adapters/fileStorage';
import type { ExtendedTransportAdapter } from '../packages/daemon/src/adapters/webrtc';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import {
  generateSecretKeyHex,
  type SignedEnvelope,
} from '../packages/core/src/index';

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
  });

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
    await first.stop();

    const path = chunkStatePath(dir, roomId, '0_0');
    expect(existsSync(path)).toBe(true);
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
