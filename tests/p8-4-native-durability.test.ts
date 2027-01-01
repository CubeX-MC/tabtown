import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  NATIVE_MAP,
  SPONSOR_MAP,
  createSigner,
  generateSecretKeyHex,
  type ChunkKey,
  type CoreSignedClaim,
  type NativeRecord,
  type StorageAdapter,
} from '../packages/core/src/index';
import { chunkStatePath } from '../packages/daemon/src/adapters/chunkStore';
import { createFileStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus, type LoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen, type DaemonOptions } from '../packages/daemon/src/daemon';

type Citizen = Awaited<ReturnType<typeof createDaemonCitizen>>;

interface NativesView {
  natives: Array<{ nativeId: string; chunk: string; stateVersion: number }>;
  invites: Array<{ nativeId: string }>;
}

interface SpawnOptions {
  dir?: string;
  roomId?: string;
  bus?: LoopbackBus;
  storage?: StorageAdapter;
  chunkStoreDir?: string;
  daemon?: Partial<DaemonOptions>;
}

interface SpawnedDaemon {
  citizen: Citizen;
  dir: string;
  roomId: string;
}

const tempDirs: string[] = [];
const citizens: Citizen[] = [];

const dataDirFor = (): string => {
  const parent = mkdtempSync(join(tmpdir(), 'tabtown-p8-4-native-'));
  tempDirs.push(parent);
  return join(parent, 'data');
};

const spawnDaemon = async (options: SpawnOptions = {}): Promise<SpawnedDaemon> => {
  const dir = options.dir ?? dataDirFor();
  const roomId = options.roomId ?? 'p84-room';
  const storage = options.storage ?? createFileStorage(dir);
  const secretKeyHex = (await storage.get<string>('identity:secretKeyHex')) ?? generateSecretKeyHex();
  const peerId = createSigner(secretKeyHex).peerId;
  const transport = (options.bus ?? createLoopbackBus()).connect(peerId);
  const citizen = await createDaemonCitizen({
    secretKeyHex,
    storage,
    transport,
    dataDir: dir,
    roomId,
    nativeStepMs: 0,
    antiEntropyMs: 0,
    chunkFlushDebounceMs: 60_000,
    ...(options.chunkStoreDir ? { chunkStoreDir: options.chunkStoreDir } : {}),
    ...options.daemon,
  });
  citizens.push(citizen);
  await citizen.start();
  return { citizen, dir, roomId };
};

const nativesOf = (citizen: Citizen): NativesView => citizen.readResource('town://natives') as NativesView;

const readStoredChunk = (dir: string, roomId: string, chunk: ChunkKey): Y.Doc => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, new Uint8Array(readFileSync(chunkStatePath(dir, roomId, chunk))));
  return doc;
};

const nativeIds = (doc: Y.Doc): string[] => [...doc.getMap<NativeRecord>(NATIVE_MAP).keys()];

const sponsorClaims = (doc: Y.Doc): CoreSignedClaim[] => [...doc.getMap<CoreSignedClaim>(SPONSOR_MAP).values()];

const NATIVE_ARGS: Record<string, unknown> = {
  name: '守石',
  temperament: '安静',
  coreValues: ['守信'],
  goal: '看路',
  ticks: 5,
};

const DRAFT = { name: '石榴', temperament: '爱记事', coreValues: ['守信'], goal: '认识邻居' };

afterEach(async () => {
  while (citizens.length) {
    const citizen = citizens.pop()!;
    await citizen.stop().catch(() => {});
  }
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('P8.4 #60 native durability', () => {
  test('#15 create_native writes its chunk before returning, without stop()', async () => {
    const dir = dataDirFor();
    const roomId = 'p84-room-15';
    const { citizen } = await spawnDaemon({ dir, roomId });
    const res = await citizen.callTool('create_native', NATIVE_ARGS);
    expect(res.ok).toBe(true);
    const data = res.data as { nativeId: string; persisted?: boolean };
    expect(data.nativeId).toBeTruthy();

    const stored = readStoredChunk(dir, roomId, '0_0');
    expect(nativeIds(stored)).toContain(data.nativeId);
    expect(sponsorClaims(stored).some((claim) =>
      claim.terms.beneficiaryPeerId === data.nativeId && claim.terms.claimId.startsWith('endow-'))).toBe(true);
    stored.destroy();
    expect(data.persisted).toBe(true);
  });

  test('#16 a second daemon on the same directory restores the just-created native', async () => {
    const dir = dataDirFor();
    const roomId = 'p84-room-16';
    const first = await spawnDaemon({ dir, roomId });
    const created = await first.citizen.callTool('create_native', NATIVE_ARGS);
    expect(created.ok).toBe(true);
    const nativeId = (created.data as { nativeId: string }).nativeId;

    const second = await spawnDaemon({ dir, roomId });
    await vi.waitFor(() => {
      expect(nativesOf(second.citizen).natives.map((native) => native.nativeId)).toContain(nativeId);
    });
  });

  test('#17 sponsor_native writes the returned claim to disk immediately, without stop()', async () => {
    const dir = dataDirFor();
    const roomId = 'p84-room-17';
    const { citizen } = await spawnDaemon({ dir, roomId });
    const created = await citizen.callTool('create_native', NATIVE_ARGS);
    expect(created.ok).toBe(true);
    const nativeId = (created.data as { nativeId: string }).nativeId;

    const res = await citizen.callTool('sponsor_native', { nativeId, ticks: 2 });
    expect(res.ok).toBe(true);
    const data = res.data as { claimId: string; nativeId?: string; persisted?: boolean };
    expect(data.claimId).toBeTruthy();
    expect(data.nativeId).toBe(nativeId);

    const stored = readStoredChunk(dir, roomId, '0_0');
    expect(sponsorClaims(stored).some((claim) =>
      claim.terms.claimId === data.claimId && claim.terms.beneficiaryPeerId === nativeId)).toBe(true);
    stored.destroy();
    expect(data.persisted).toBe(true);
  });

  test('#18 a fourth native overflows into the adjacent chunk and lands in its .ydoc', async () => {
    const roomId = 'p84-room-18';
    const bus = createLoopbackBus();
    const dirs = [dataDirFor(), dataDirFor(), dataDirFor(), dataDirFor()];
    const daemons: SpawnedDaemon[] = [];
    for (const dir of dirs) daemons.push(await spawnDaemon({ dir, roomId, bus }));

    for (let i = 0; i < 3; i += 1) {
      const res = await daemons[i]!.citizen.callTool('create_native', { ...NATIVE_ARGS, name: `居民${i + 1}` });
      expect(res.ok).toBe(true);
      await vi.waitFor(() => {
        expect(nativesOf(daemons[3]!.citizen).natives).toHaveLength(i + 1);
      });
    }
    expect(nativesOf(daemons[3]!.citizen).natives.map((native) => native.chunk)).toEqual(['0_0', '0_0', '0_0']);

    const fourth = await daemons[3]!.citizen.callTool('create_native', { ...NATIVE_ARGS, name: '居民四' });
    expect(fourth.ok).toBe(true);
    const data = fourth.data as { nativeId: string; persisted?: boolean };
    expect(data.nativeId).toBeTruthy();
    expect(nativesOf(daemons[3]!.citizen).natives.find((native) => native.nativeId === data.nativeId)?.chunk).toBe('1_0');

    const stored = readStoredChunk(dirs[3]!, roomId, '1_0');
    expect(nativeIds(stored)).toContain(data.nativeId);
    stored.destroy();
    expect(data.persisted).toBe(true);
  });

  test('#19 a blocked chunk path returns persist_failed with the created native id and retry hint', async () => {
    const dir = dataDirFor();
    const roomId = 'p84-room-19';
    const chunkRoot = join(dirname(dir), 'blocked-chunks-19');
    writeFileSync(chunkRoot, 'not a directory');
    const { citizen } = await spawnDaemon({ dir, roomId, chunkStoreDir: chunkRoot });
    const claimsBefore = citizen.budget.remaining().dailyClaimsLeft;

    const res = await citizen.callTool('create_native', NATIVE_ARGS);
    expect(res.ok).toBe(false);
    expect(res.error).toBe('persist_failed');
    const data = res.data as {
      nativeId?: string;
      chunk?: string;
      created?: boolean;
      persisted?: boolean;
      retry?: string;
    };
    expect(data.nativeId).toBeTruthy();
    expect(data.chunk).toBe('0_0');
    expect(data.created).toBe(true);
    expect(data.persisted).toBe(false);
    expect(data.retry).toBe('same_args');
    expect(citizen.budget.remaining().dailyClaimsLeft).toBe(claimsBefore - 1);
    expect(nativesOf(citizen).natives.map((native) => native.nativeId)).toContain(data.nativeId);

    rmSync(chunkRoot, { force: true });
  });

  test('#20 retrying with identical args after recovery reuses the native, persists it, and charges once', async () => {
    const dir = dataDirFor();
    const roomId = 'p84-room-20';
    const chunkRoot = join(dirname(dir), 'blocked-chunks-20');
    writeFileSync(chunkRoot, 'not a directory');
    const { citizen } = await spawnDaemon({ dir, roomId, chunkStoreDir: chunkRoot });
    const claimsBefore = citizen.budget.remaining().dailyClaimsLeft;

    const first = await citizen.callTool('create_native', NATIVE_ARGS);
    expect(first.ok).toBe(false);
    expect(first.error).toBe('persist_failed');
    const firstData = first.data as { nativeId: string };
    expect(firstData.nativeId).toBeTruthy();
    expect(citizen.budget.remaining().dailyClaimsLeft).toBe(claimsBefore - 1);

    rmSync(chunkRoot, { force: true });
    const retried = await citizen.callTool('create_native', NATIVE_ARGS);
    expect(retried.ok).toBe(true);
    const retryData = retried.data as { nativeId?: string; persisted?: boolean };
    expect(retryData.nativeId).toBe(firstData.nativeId);
    expect(retryData.persisted).toBe(true);
    expect(nativesOf(citizen).natives).toHaveLength(1);
    expect(nativesOf(citizen).natives[0]?.nativeId).toBe(firstData.nativeId);
    expect(citizen.budget.remaining().dailyClaimsLeft).toBe(claimsBefore - 1);

    const stored = readStoredChunk(chunkRoot, roomId, '0_0');
    expect(nativeIds(stored)).toContain(firstData.nativeId);
    stored.destroy();
  });

  test('#21 after the durable retry, the same args create another resident elsewhere and charge again', async () => {
    const dir = dataDirFor();
    const roomId = 'p84-room-21';
    const chunkRoot = join(dirname(dir), 'blocked-chunks-21');
    writeFileSync(chunkRoot, 'not a directory');
    let clock = 1_800_000_000_000;
    const { citizen } = await spawnDaemon({
      dir,
      roomId,
      chunkStoreDir: chunkRoot,
      daemon: { now: () => clock },
    });
    const claimsBefore = citizen.budget.remaining().dailyClaimsLeft;

    const failed = await citizen.callTool('create_native', NATIVE_ARGS);
    expect(failed.ok).toBe(false);
    expect(failed.error).toBe('persist_failed');
    const firstId = (failed.data as { nativeId: string }).nativeId;

    rmSync(chunkRoot, { force: true });
    const retried = await citizen.callTool('create_native', NATIVE_ARGS);
    expect(retried.ok).toBe(true);
    const retryData = retried.data as { nativeId?: string; persisted?: boolean };
    expect(retryData.nativeId).toBe(firstId);
    expect(retryData.persisted).toBe(true);
    expect(nativesOf(citizen).natives).toHaveLength(1);
    expect(citizen.budget.remaining().dailyClaimsLeft).toBe(claimsBefore - 1);

    // A founder may hold one native per chunk; move to the next chunk so the third
    // identical call can succeed and reveal whether the unpersisted-dedup entry was cleared.
    const moved = await citizen.callTool('travel_chunk', { cx: 1, cz: 0 });
    expect(moved.ok).toBe(true);
    clock += 1_000;
    const third = await citizen.callTool('create_native', NATIVE_ARGS);
    expect(third.ok).toBe(true);
    const thirdData = third.data as { nativeId?: string; persisted?: boolean };
    expect(thirdData.nativeId).toBeTruthy();
    expect(thirdData.nativeId).not.toBe(firstId);
    expect(thirdData.persisted).toBe(true);
    const residents = nativesOf(citizen).natives;
    expect(residents).toHaveLength(2);
    expect(residents.some((native) => native.nativeId === thirdData.nativeId && native.chunk === '1_0')).toBe(true);
    expect(citizen.budget.remaining().dailyClaimsLeft).toBe(claimsBefore - 2);
  });

  test('#22 a citizen-state write failure still reports persisted=true after the chunk, with one warning', async () => {
    const dir = dataDirFor();
    const roomId = 'p84-room-22';
    const base = createFileStorage(dir);
    let failStateWrites = true;
    const storage: StorageAdapter = {
      get: <T>(key: string) => base.get<T>(key),
      set: async <T>(key: string, value: T) => {
        if (failStateWrites && key === 'state:citizen') throw new Error('simulated state.json write failure');
        await base.set(key, value);
      },
      delete: (key) => base.delete(key),
      keys: (prefix) => base.keys(prefix),
      exportSnapshot: (chunk, bytes) => base.exportSnapshot!(chunk, bytes),
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { citizen } = await spawnDaemon({ dir, roomId, storage });

    const res = await citizen.callTool('create_native', NATIVE_ARGS);
    expect(res.ok).toBe(true);
    const data = res.data as { nativeId?: string; persisted?: boolean };
    expect(data.persisted).toBe(true);
    expect(data.nativeId).toBeTruthy();
    const stored = readStoredChunk(dir, roomId, '0_0');
    expect(nativeIds(stored)).toContain(data.nativeId);
    stored.destroy();
    const warnings = warn.mock.calls.filter(([message]) => message === '[citizen] 状态保存失败');
    expect(warnings).toHaveLength(1);
    failStateWrites = false;
  });

  test('#23 an unrelated broken, dirty chunk does not prevent create_native from persisting its own chunk', async () => {
    const roomId = 'p84-room-23';
    const bus = createLoopbackBus();
    const dirA = dataDirFor();
    const dirB = dataDirFor();
    const a = await spawnDaemon({ dir: dirA, roomId, bus });
    const b = await spawnDaemon({ dir: dirB, roomId, bus, daemon: { chunks: ['1_0'] } });

    const brokenPath = chunkStatePath(dirA, roomId, '1_0');
    mkdirSync(brokenPath, { recursive: true });
    const neighbour = await b.citizen.callTool('create_native', { ...NATIVE_ARGS, name: '邻区居民' });
    expect(neighbour.ok).toBe(true);
    const neighbourId = (neighbour.data as { nativeId: string }).nativeId;
    await vi.waitFor(() => {
      expect(nativesOf(a.citizen).natives.find((native) => native.nativeId === neighbourId)?.chunk).toBe('1_0');
    });

    const res = await a.citizen.callTool('create_native', { ...NATIVE_ARGS, name: '本区居民' });
    expect(res.ok).toBe(true);
    const data = res.data as { nativeId?: string; persisted?: boolean };
    expect(data.persisted).toBe(true);
    expect(data.nativeId).toBeTruthy();
    const stored = readStoredChunk(dirA, roomId, '0_0');
    expect(nativeIds(stored)).toContain(data.nativeId);
    stored.destroy();
    const after = nativesOf(a.citizen).natives;
    expect(after.map((native) => native.nativeId)).toContain(neighbourId);
    expect(after).toHaveLength(2);

    rmSync(brokenPath, { recursive: true, force: true });
  });

  test('#24 cradle birth flushes the born native chunk before any stop()', async () => {
    const roomId = 'p84-room-24';
    const bus = createLoopbackBus();
    let clock = 1_800_000_000_000;
    const now = () => clock;
    const dirs = [dataDirFor(), dataDirFor(), dataDirFor()];
    const daemons: SpawnedDaemon[] = [];
    for (const dir of dirs) daemons.push(await spawnDaemon({ dir, roomId, bus, daemon: { now } }));
    const [a, b, c] = daemons as [SpawnedDaemon, SpawnedDaemon, SpawnedDaemon];

    expect((await a.citizen.callTool('move_to', { x: 18, z: 18 })).ok).toBe(true);
    const built = await a.citizen.callTool('build_blueprint', { blueprintId: 'native_cradle', x: 20, z: 20 });
    expect(built.ok).toBe(true);
    const cradlePropId = (built.data as { propId: string }).propId;
    for (const daemon of daemons) {
      expect((await daemon.citizen.callTool('move_to', { x: 21, z: 20 })).ok).toBe(true);
    }
    for (let round = 0; round < 4; round += 1) {
      for (const daemon of daemons) {
        expect((await daemon.citizen.callTool('join_ritual', { blueprintPropId: cradlePropId })).ok).toBe(true);
      }
      if (round < 3) clock += 1_800;
    }

    const started = await a.citizen.callTool('gather_native', { ...DRAFT, cradlePropId });
    expect(started.ok).toBe(true);
    const nativeId = (started.data as { nativeId: string }).nativeId;
    await vi.waitFor(() => expect(nativesOf(b.citizen).invites).toHaveLength(1));
    expect((await b.citizen.callTool('cosign_native', { nativeId })).ok).toBe(true);
    await vi.waitFor(() => expect(nativesOf(c.citizen).invites).toHaveLength(1));
    expect((await c.citizen.callTool('cosign_native', { nativeId })).ok).toBe(true);

    await vi.waitFor(() => {
      const stored = readStoredChunk(dirs[0]!, roomId, '0_0');
      try {
        expect(nativeIds(stored)).toContain(nativeId);
      } finally {
        stored.destroy();
      }
    }, { timeout: 2_000, interval: 20 });
    expect(existsSync(chunkStatePath(dirs[0]!, roomId, '0_0'))).toBe(true);
  });
});
