import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import type { ChunkKey } from '../packages/core/src/index';
import {
  ChunkFlushError,
  chunkStatePath,
  createChunkStore,
  createMemoryChunkStore,
  type ChunkStore,
  type ChunkStoreOptions,
} from '../packages/daemon/src/adapters/chunkStore';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    mkdir: vi.fn(actual.mkdir),
    writeFile: vi.fn(actual.writeFile),
  };
});

const mkdirMock = vi.mocked(mkdir);
const writeFileMock = vi.mocked(writeFile);
const realSetImmediate = setImmediate;
let actualFs: typeof import('node:fs/promises');

const tempDirs: string[] = [];
const stores: ChunkStore[] = [];

interface Fixture {
  root: string;
  roomId: string;
  store: ChunkStore;
}

const createFixture = (options: Partial<Omit<ChunkStoreOptions, 'rootDir'>> = {}): Fixture => {
  const { roomId = 'town', ...rest } = options;
  const parent = mkdtempSync(join(tmpdir(), 'tabtown-p8-4-chunk-'));
  tempDirs.push(parent);
  const root = join(parent, 'data');
  const store = createChunkStore({ rootDir: root, roomId, ...rest });
  stores.push(store);
  return { root, roomId, store };
};

const blockedFixture = (options: Partial<Omit<ChunkStoreOptions, 'rootDir'>> = {}): Fixture => {
  const fixture = createFixture(options);
  writeFileSync(fixture.root, 'not a directory');
  return fixture;
};

const unblock = (root: string): void => {
  rmSync(root, { recursive: true, force: true });
};

const decode = (bytes: Uint8Array): Y.Doc => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, bytes);
  return doc;
};

const readDiskDoc = (path: string): Y.Doc => decode(new Uint8Array(readFileSync(path)));

const within = async <T>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} did not settle within ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const settleWithin = async (work: Promise<unknown>, ms: number): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      work.then(() => undefined, () => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const errorSignals = () => {
  const waiters: Array<() => void> = [];
  const onError = vi.fn((_error: unknown) => {
    waiters.shift()?.();
  });
  return {
    onError,
    nextError: () => new Promise<void>((resolve) => {
      waiters.push(resolve);
    }),
  };
};

const yieldToIo = async (turns = 8): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await new Promise<void>((resolve) => {
      realSetImmediate(resolve);
    });
  }
};

const writeFirstEdit = (doc: Y.Doc, value = 1): void => {
  doc.getMap('notes').set('first', { value });
};

beforeEach(async () => {
  actualFs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  mkdirMock.mockReset();
  mkdirMock.mockImplementation(actualFs.mkdir);
  writeFileMock.mockReset();
  writeFileMock.mockImplementation(actualFs.writeFile);
});

afterEach(async () => {
  vi.useRealTimers();
  // Remove injected blockers first so pending legacy retry loops can settle.
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  for (const store of stores.splice(0)) await settleWithin(store.dispose(), 1_000);
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  tempDirs.length = 0;
  vi.restoreAllMocks();
});

describe('P8.4 #61 chunkStore resilience', () => {
  test('#1 blocked root rejects flush once with ChunkFlushError and one attempt', async () => {
    const { root, store } = blockedFixture({ debounceMs: 60_000 });
    const doc = new Y.Doc();
    writeFirstEdit(doc);
    store.markDirty('0_0', doc);

    const started = Date.now();
    const failure = await within(store.flush().then(() => null, (error: unknown) => error), 1_000, 'flush');
    const elapsed = Date.now() - started;

    expect(failure).toBeInstanceOf(ChunkFlushError);
    const flushFailure = failure as ChunkFlushError;
    expect(flushFailure.failures[0]?.chunk).toBe('0_0');
    expect(flushFailure.message).toContain('0_0');
    expect(elapsed).toBeLessThan(1_000);
    expect(store.dirtyCount()).toBe(1);
    expect(mkdirMock).toHaveBeenCalledTimes(1);
    expect(store.health()).toEqual({ failStreak: 1, degraded: false, dirty: 1 });
    expect(root).toBeTruthy();
  });

  test('#2 recovering the path lets the same dirty doc flush exact bytes', async () => {
    const { root, roomId, store } = blockedFixture({ debounceMs: 60_000 });
    const doc = new Y.Doc();
    writeFirstEdit(doc);
    store.markDirty('0_0', doc);

    const first = await store.flush().then(() => null, (error: unknown) => error);
    expect(first).toBeInstanceOf(ChunkFlushError);
    unblock(root);
    await store.flush();

    const persisted = new Uint8Array(readFileSync(chunkStatePath(root, roomId, '0_0')));
    expect(persisted).toEqual(Y.encodeStateAsUpdate(doc));
    expect(store.dirtyCount()).toBe(0);
    const restored = decode(persisted);
    expect(restored.getMap('notes').get('first')).toEqual({ value: 1 });
    restored.destroy();
  });

  test('#3 a doc edited while dirty after a failure writes the newer content on retry', async () => {
    const { root, roomId, store } = blockedFixture({ debounceMs: 60_000 });
    const doc = new Y.Doc();
    writeFirstEdit(doc);
    store.markDirty('0_0', doc);

    const first = await store.flush().then(() => null, (error: unknown) => error);
    expect(first).toBeInstanceOf(ChunkFlushError);
    doc.getMap('notes').set('second', { value: 2 });
    expect(store.dirtyCount()).toBe(1);

    unblock(root);
    await store.flush();
    const restored = readDiskDoc(chunkStatePath(root, roomId, '0_0'));
    expect(restored.getMap('notes').get('first')).toEqual({ value: 1 });
    expect(restored.getMap('notes').get('second')).toEqual({ value: 2 });
    restored.destroy();
  });

  test('#4 a bad chunk does not stop a healthy chunk in the same round', async () => {
    const { root, roomId, store } = createFixture({ debounceMs: 60_000 });
    const badPath = chunkStatePath(root, roomId, '1_0');
    mkdirSync(badPath, { recursive: true });
    const goodDoc = new Y.Doc();
    writeFirstEdit(goodDoc);
    const badDoc = new Y.Doc();
    badDoc.getMap('notes').set('second', { value: 2 });
    store.markDirty('0_0', goodDoc);
    store.markDirty('1_0', badDoc);

    const failure = await within(store.flush().then(() => null, (error: unknown) => error), 2_000, 'flush');
    expect(failure).toBeInstanceOf(ChunkFlushError);
    expect((failure as ChunkFlushError).failures.map((item) => item.chunk)).toEqual(['1_0']);
    const goodDisk = readDiskDoc(chunkStatePath(root, roomId, '0_0'));
    expect(goodDisk.getMap('notes').get('first')).toEqual({ value: 1 });
    goodDisk.destroy();
    expect(store.dirtyCount()).toBe(1);
    expect(store.loadSync('1_0')).toEqual(Y.encodeStateAsUpdate(badDoc));
  });

  test('#5 markDirty during a write stays dirty for the next round and is readable in flight', async () => {
    const { root, roomId, store } = createFixture({ debounceMs: 60_000 });
    const doc = new Y.Doc();
    writeFirstEdit(doc);
    store.markDirty('0_0', doc);

    const entered = deferred();
    const gate = deferred();
    let firstCall = true;
    mkdirMock.mockImplementation(async (path, options) => {
      if (firstCall) {
        firstCall = false;
        entered.resolve();
        await gate.promise;
      }
      return actualFs.mkdir(path, options);
    });

    const flushing = store.flush();
    await entered.promise;

    const inflight = store.loadSync('0_0');
    expect(inflight).toEqual(Y.encodeStateAsUpdate(doc));
    const inflightDoc = decode(inflight!);
    expect(inflightDoc.getMap('notes').get('first')).toEqual({ value: 1 });
    expect(inflightDoc.getMap('notes').get('second')).toBeUndefined();
    inflightDoc.destroy();

    doc.getMap('notes').set('second', { value: 2 });
    store.markDirty('0_0', doc);
    const dirtyDoc = decode(store.loadSync('0_0')!);
    expect(dirtyDoc.getMap('notes').get('second')).toEqual({ value: 2 });
    dirtyDoc.destroy();

    gate.resolve();
    await within(flushing, 2_000, 'flush');
    expect(store.dirtyCount()).toBe(1);
    const path = chunkStatePath(root, roomId, '0_0');
    const afterFirst = readDiskDoc(path);
    expect(afterFirst.getMap('notes').get('first')).toEqual({ value: 1 });
    expect(afterFirst.getMap('notes').get('second')).toBeUndefined();
    afterFirst.destroy();

    await store.flush();
    expect(store.dirtyCount()).toBe(0);
    const afterSecond = readDiskDoc(path);
    expect(afterSecond.getMap('notes').get('first')).toEqual({ value: 1 });
    expect(afterSecond.getMap('notes').get('second')).toEqual({ value: 2 });
    afterSecond.destroy();
  });

  test('#6 failures back off 2/4/8/16/32/60/60 seconds, each round reports once, degraded at five', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(0));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { onError, nextError } = errorSignals();
    const { root, store } = blockedFixture({ debounceMs: 1_000, onError });
    const doc = new Y.Doc();
    writeFirstEdit(doc);
    store.markDirty('0_0', doc);

    const steps = [1_000, 2_000, 4_000, 8_000,16_000, 32_000, 60_000, 60_000];
    const attemptsAt: number[] = [];
    for (let i = 0; i < steps.length; i += 1) {
      const failed = nextError();
      await vi.advanceTimersByTimeAsync(steps[i]!);
      await failed;
      attemptsAt.push(Date.now());
      expect(onError).toHaveBeenCalledTimes(i + 1);
      expect(onError.mock.calls.at(-1)?.[0]).toBeInstanceOf(ChunkFlushError);
      const health = store.health();
      expect(health).toEqual({ failStreak: i + 1, degraded: i + 1 >= 5, dirty: 1 });
      if (i === 4) expect(health.degraded).toBe(true);
    }

    expect(attemptsAt.slice(1).map((at, index) => at - attemptsAt[index]!)).toEqual([
      2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000,
    ]);
    expect(mkdirMock).toHaveBeenCalledTimes(8);
    expect(store.dirtyCount()).toBe(1);
    expect(root).toBeTruthy();
  });

  test('#7 recovering storage and flushing again clears degraded health and warns', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(0));
    const { onError, nextError } = errorSignals();
    const { root, roomId, store } = blockedFixture({ debounceMs: 1_000, onError });
    const doc = new Y.Doc();
    writeFirstEdit(doc);
    store.markDirty('0_0', doc);
    for (const step of [1_000, 2_000, 4_000, 8_000, 16_000]) {
      const failed = nextError();
      await vi.advanceTimersByTimeAsync(step);
      await failed;
    }
    expect(store.health()).toEqual({ failStreak: 5, degraded: true, dirty: 1 });

    unblock(root);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await store.flush();
    expect(store.health()).toEqual({ failStreak: 0, degraded: false, dirty: 0 });
    expect(warn).toHaveBeenCalledWith('[chunkStore] 写盘已恢复');
    const restored = readDiskDoc(chunkStatePath(root, roomId, '0_0'));
    expect(restored.getMap('notes').get('first')).toEqual({ value: 1 });
    restored.destroy();
    expect(onError).toHaveBeenCalledTimes(5);
  });

  test('#8 markDirty every 100ms during backoff never pulls the scheduled retry earlier', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(0));
    const { onError, nextError } = errorSignals();
    const { root, store } = blockedFixture({ debounceMs: 1_000, onError });
    const doc = new Y.Doc();
    writeFirstEdit(doc);
    store.markDirty('0_0', doc);
    for (const step of [1_000, 2_000, 4_000]) {
      const failed = nextError();
      await vi.advanceTimersByTimeAsync(step);
      await failed;
    }
    expect(store.health()).toEqual({ failStreak: 3, degraded: false, dirty: 1 });
    expect(mkdirMock).toHaveBeenCalledTimes(3);
    expect(onError).toHaveBeenCalledTimes(3);

    for (let i = 0; i < 50; i += 1) {
      await vi.advanceTimersByTimeAsync(100);
      doc.getMap('notes').set('edit', i);
      store.markDirty('0_0', doc);
    }
    expect(Date.now()).toBe(12_000);
    expect(mkdirMock).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(2_900);
    await yieldToIo();
    expect(Date.now()).toBe(14_900);
    expect(mkdirMock).toHaveBeenCalledTimes(3);
    expect(onError).toHaveBeenCalledTimes(3);
    expect(store.health()).toEqual({ failStreak: 3, degraded: false, dirty: 1 });

    const fourth = nextError();
    await vi.advanceTimersByTimeAsync(100);
    await fourth;
    expect(Date.now()).toBe(15_000);
    expect(mkdirMock).toHaveBeenCalledTimes(4);
    expect(store.health()).toEqual({ failStreak: 4, degraded: false, dirty: 1 });
    expect(root).toBeTruthy();
  });

  test('#9 failed evict retains bytes after doc.destroy and flushes once storage recovers', async () => {
    const onError = vi.fn();
    const { root, roomId, store } = blockedFixture({ debounceMs: 60_000, onError });
    const doc = new Y.Doc();
    doc.getMap('notes').set('evicted', { text: 'keep me' });
    store.evict('0_0', doc);
    doc.destroy();

    const loaded = store.loadSync('0_0');
    expect(loaded).not.toBeNull();
    const restored = decode(loaded!);
    expect(restored.getMap('notes').get('evicted')).toEqual({ text: 'keep me' });
    restored.destroy();
    await vi.waitFor(() => expect(store.health().failStreak).toBe(1));
    expect(store.dirtyCount()).toBe(1);
    expect(mkdirMock).toHaveBeenCalledTimes(1);

    unblock(root);
    await store.flush();
    expect(store.dirtyCount()).toBe(0);
    const persisted = readDiskDoc(chunkStatePath(root, roomId, '0_0'));
    expect(persisted.getMap('notes').get('evicted')).toEqual({ text: 'keep me' });
    persisted.destroy();
  });

  test('#10 reopening an evicted snapshot and marking it dirty keeps old and new content', async () => {
    const onError = vi.fn();
    const { root, roomId, store } = blockedFixture({ debounceMs: 60_000, onError });
    const original = new Y.Doc();
    original.getMap('notes').set('old', { text: 'from evict' });
    store.evict('0_0', original);
    original.destroy();
    await vi.waitFor(() => expect(store.health().failStreak).toBe(1));

    const loaded = store.loadSync('0_0');
    expect(loaded).not.toBeNull();
    const reopened = decode(loaded!);
    reopened.getMap('notes').set('new', { text: 'after reopen' });
    store.markDirty('0_0', reopened);
    expect(store.dirtyCount()).toBe(1);
    const preview = decode(store.loadSync('0_0')!);
    expect(preview.getMap('notes').get('old')).toEqual({ text: 'from evict' });
    expect(preview.getMap('notes').get('new')).toEqual({ text: 'after reopen' });
    preview.destroy();

    unblock(root);
    await store.flush();
    const persisted = readDiskDoc(chunkStatePath(root, roomId, '0_0'));
    expect(persisted.getMap('notes').get('old')).toEqual({ text: 'from evict' });
    expect(persisted.getMap('notes').get('new')).toEqual({ text: 'after reopen' });
    persisted.destroy();
    reopened.destroy();
  });

  test('#11 dispose retries at most three times, rejects in under 2s, then ignores markDirty and stays settled', async () => {
    const { root, store } = blockedFixture({ debounceMs: 60_000 });
    const doc = new Y.Doc();
    writeFirstEdit(doc);
    store.markDirty('0_0', doc);

    const started = Date.now();
    const first = store.dispose();
    const failure = await within(first.then(() => null, (error: unknown) => error), 2_000, 'dispose');
    expect(failure).toBeInstanceOf(ChunkFlushError);
    expect((failure as ChunkFlushError).failures.map((item) => item.chunk)).toContain('0_0');
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(mkdirMock).toHaveBeenCalledTimes(3);
    expect(store.dirtyCount()).toBe(1);

    store.markDirty('0_0', doc);
    store.markDirty('1_0', doc);
    expect(store.dirtyCount()).toBe(1);
    const second = store.dispose();
    expect(second).toBe(first);
    const secondFailure = await within(second.then(() => null, (error: unknown) => error), 500, 'second dispose');
    expect(secondFailure).toBe(failure);
    expect(mkdirMock).toHaveBeenCalledTimes(3);
    expect(root).toBeTruthy();
  });

  test('#12 dispose flushes edits made while its first write is in progress', async () => {
    const { root, roomId, store } = createFixture({ debounceMs: 60_000 });
    const doc = new Y.Doc();
    writeFirstEdit(doc);
    store.markDirty('0_0', doc);

    const entered = deferred();
    const gate = deferred();
    let firstCall = true;
    mkdirMock.mockImplementation(async (path, options) => {
      if (firstCall) {
        firstCall = false;
        entered.resolve();
        await gate.promise;
      }
      return actualFs.mkdir(path, options);
    });

    const disposing = store.dispose();
    await entered.promise;
    doc.getMap('notes').set('second', { value: 2 });
    store.markDirty('0_0', doc);
    gate.resolve();
    await within(disposing, 2_000, 'dispose');

    expect(store.dirtyCount()).toBe(0);
    const persisted = readDiskDoc(chunkStatePath(root, roomId, '0_0'));
    expect(persisted.getMap('notes').get('first')).toEqual({ value: 1 });
    expect(persisted.getMap('notes').get('second')).toEqual({ value: 2 });
    persisted.destroy();
  });

  test('#13 flushChunk writes only its chunk while another chunk stays dirty', async () => {
    const { root, roomId, store } = createFixture({ debounceMs: 60_000 });
    mkdirSync(chunkStatePath(root, roomId, '1_0'), { recursive: true });
    const firstDoc = new Y.Doc();
    writeFirstEdit(firstDoc);
    const brokenDoc = new Y.Doc();
    brokenDoc.getMap('notes').set('second', { value: 2 });
    store.markDirty('0_0', firstDoc);
    store.markDirty('1_0', brokenDoc);

    await within(store.flushChunk('0_0'), 2_000, 'flushChunk');
    const persisted = readDiskDoc(chunkStatePath(root, roomId, '0_0'));
    expect(persisted.getMap('notes').get('first')).toEqual({ value: 1 });
    persisted.destroy();
    expect(store.dirtyCount()).toBe(1);
    expect(store.loadSync('1_0')).toEqual(Y.encodeStateAsUpdate(brokenDoc));
    expect(store.health()).toEqual({ failStreak: 0, degraded: false, dirty: 1 });
    expect(mkdirMock).toHaveBeenCalledTimes(1);
  });

  test('#14 memory flushChunk moves only that chunk into snapshots', async () => {
    const snapshots = new Map<ChunkKey, Uint8Array>();
    const store = createMemoryChunkStore('town', snapshots);
    const first = new Y.Doc();
    writeFirstEdit(first);
    const second = new Y.Doc();
    second.getMap('notes').set('second', { value: 2 });
    store.markDirty('0_0', first);
    store.markDirty('1_0', second);
    expect(store.dirtyCount()).toBe(2);

    await store.flushChunk('0_0');
    expect([...snapshots.keys()]).toEqual(['0_0']);
    expect(store.dirtyCount()).toBe(1);
    expect(snapshots.has('1_0')).toBe(false);
    const restored = decode(snapshots.get('0_0')!);
    expect(restored.getMap('notes').get('first')).toEqual({ value: 1 });
    restored.destroy();
    expect(store.loadSync('1_0')).toEqual(Y.encodeStateAsUpdate(second));

    await store.flush();
    expect([...snapshots.keys()].sort()).toEqual(['0_0', '1_0']);
    expect(store.dirtyCount()).toBe(0);
  });
});
