import { readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import * as Y from 'yjs';
import { normalizeRoomId, type ChunkKey } from 'tabtown-core';
import { backupCorruptFile, isMissingFile } from './corruptBackup.js';

export const CHUNK_STORE_DEBOUNCE_MS = 4_000;

const CHUNK_KEY_RE = /^-?\d{1,3}_-?\d{1,3}$/;
const DEGRADED_FAIL_STREAK = 5;
const MAX_RETRY_DELAY_MS = 60_000;
const DISPOSE_RETRY_DELAYS_MS = [100, 300] as const;

export const validateChunkStoreKey = (chunk: ChunkKey): void => {
  if (!CHUNK_KEY_RE.test(chunk)) throw new Error(`invalid chunk key: ${chunk}`);
};

export const chunkStatePath = (rootDir: string, roomId: string, chunk: ChunkKey): string => {
  validateChunkStoreKey(chunk);
  return join(rootDir, 'chunks-v2', normalizeRoomId(roomId), `${chunk}.ydoc`);
};

export interface ChunkWriteFailure {
  chunk: ChunkKey;
  error: unknown;
}

/** One flush round failed; `failures` lists only the chunks that did not reach disk. */
export class ChunkFlushError extends Error {
  readonly failures: readonly ChunkWriteFailure[];

  constructor(failures: readonly ChunkWriteFailure[]) {
    super(`chunk flush failed: ${failures.map((failure) => failure.chunk).join(', ')}`, { cause: failures[0]?.error });
    this.name = 'ChunkFlushError';
    this.failures = failures;
  }
}

export interface ChunkStoreHealth {
  failStreak: number;
  degraded: boolean;
  dirty: number;
}

export interface ChunkStoreOptions {
  /** Root data directory; files live under `<rootDir>/chunks-v2/<roomId>/<chunkKey>.ydoc`. */
  rootDir: string;
  roomId?: string;
  debounceMs?: number;
  /** Optional hook for tests/diagnostics. */
  onError?: (error: unknown) => void;
}

export interface ChunkStore {
  readonly rootDir: string | null;
  readonly roomId: string;
  pathFor: (chunk: ChunkKey) => string | null;
  loadSync: (chunk: ChunkKey) => Uint8Array | null;
  load: (chunk: ChunkKey) => Promise<Uint8Array | null>;
  markDirty: (chunk: ChunkKey, doc: Y.Doc) => void;
  /** Persists a snapshot immediately without retaining the Y.Doc reference. */
  evict: (chunk: ChunkKey, doc: Y.Doc) => void;
  /** Flushes every dirty chunk; concurrent callers share the same serialized write chain. */
  flush: () => Promise<void>;
  /** Writes this one chunk now if it is still dirty; rejects if that write fails. */
  flushChunk: (chunk: ChunkKey) => Promise<void>;
  dispose: () => Promise<void>;
  dirtyCount: () => number;
  /** Read-only retry state for tests and diagnostics. */
  health: () => ChunkStoreHealth;
}

type DirtySource = Y.Doc | Uint8Array;

const copyBytes = (bytes: Uint8Array): Uint8Array => new Uint8Array(bytes);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** File-backed raw Y.Doc snapshot storage with debounced async atomic writes. */
export const createChunkStore = (options: ChunkStoreOptions): ChunkStore => {
  const rootDir = options.rootDir;
  const roomId = normalizeRoomId(options.roomId);
  const debounceMs = Math.max(1, options.debounceMs ?? CHUNK_STORE_DEBOUNCE_MS);
  const onError = options.onError ?? ((error: unknown) => console.warn('[chunkStore] 写盘失败', error));
  const dirty = new Map<ChunkKey, DirtySource>();
  const inflight = new Map<ChunkKey, Uint8Array>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closing = false;
  let disposed = false;
  let activeRounds = 0;
  let failStreak = 0;
  let flushChain: Promise<void> = Promise.resolve();
  let disposePromise: Promise<void> | null = null;

  const reportFailure = (error: unknown): void => {
    try {
      onError(error);
    } catch {
      // A broken diagnostic hook must not stop retries or reject an evict path.
    }
  };

  const pathFor = (chunk: ChunkKey) => chunkStatePath(rootDir, roomId, chunk);

  const clearTimer = (): void => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
  };

  const armTimer = (delayMs: number, replace: boolean): void => {
    if (closing || disposed) return;
    if (timer) {
      if (!replace) return;
      clearTimeout(timer);
      timer = null;
    }
    timer = setTimeout(() => {
      timer = null;
      void autoFlush();
    }, delayMs);
    (timer as unknown as { unref?: () => void }).unref?.();
  };

  const retryDelayMs = (): number => Math.min(debounceMs * 2 ** failStreak, MAX_RETRY_DELAY_MS);

  const encodeSource = (source: DirtySource): Uint8Array =>
    source instanceof Uint8Array ? copyBytes(source) : Y.encodeStateAsUpdate(source);

  const noteRound = (failures: readonly ChunkWriteFailure[]): void => {
    if (failures.length === 0) {
      const wasDegraded = failStreak >= DEGRADED_FAIL_STREAK;
      failStreak = 0;
      if (wasDegraded) console.warn('[chunkStore] 写盘已恢复');
      if (dirty.size > 0) armTimer(debounceMs, true);
      else clearTimer();
      return;
    }
    failStreak += 1;
    armTimer(retryDelayMs(), true);
  };

  const loadSync = (chunk: ChunkKey): Uint8Array | null => {
    validateChunkStoreKey(chunk);
    const pending = dirty.get(chunk);
    if (pending instanceof Uint8Array) return copyBytes(pending);
    if (pending) {
      try {
        return Y.encodeStateAsUpdate(pending);
      } catch {
        // Fall through to the last written snapshot if the live doc cannot be encoded.
      }
    }
    const writing = inflight.get(chunk);
    if (writing) return copyBytes(writing);
    const path = pathFor(chunk);
    try {
      const bytes = new Uint8Array(readFileSync(path));
      const probe = new Y.Doc();
      try {
        Y.applyUpdate(probe, bytes);
      } finally {
        probe.destroy();
      }
      return bytes;
    } catch (error) {
      if (!isMissingFile(error)) backupCorruptFile(path, error);
      return null;
    }
  };

  const writeSnapshot = async (chunk: ChunkKey, bytes: Uint8Array): Promise<void> => {
    const snapshot = copyBytes(bytes);
    inflight.set(chunk, snapshot);
    try {
      const path = pathFor(chunk);
      await mkdir(dirname(path), { recursive: true });
      const tmp = `${path}.tmp`;
      await writeFile(tmp, snapshot);
      await rename(tmp, path);
    } finally {
      if (inflight.get(chunk) === snapshot) inflight.delete(chunk);
    }
  };

  /** One round, one attempt per key, no implicit looping. */
  const flushOnce = async (keys: readonly ChunkKey[]): Promise<void> => {
    const failures: ChunkWriteFailure[] = [];
    for (const chunk of keys) {
      const source = dirty.get(chunk);
      if (!source) continue;
      dirty.delete(chunk);
      try {
        await writeSnapshot(chunk, encodeSource(source));
      } catch (error) {
        if (!dirty.has(chunk)) dirty.set(chunk, source);
        failures.push({ chunk, error });
      }
    }
    noteRound(failures);
    if (failures.length > 0) throw new ChunkFlushError(failures);
  };

  const runRound = async (keys: readonly ChunkKey[]): Promise<void> => {
    activeRounds += 1;
    try {
      await flushOnce(keys);
    } finally {
      activeRounds -= 1;
    }
  };

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = flushChain.then(task, task);
    flushChain = next.then(() => undefined, () => undefined);
    return next;
  };

  const flush = (): Promise<void> => enqueue(async () => {
    clearTimer();
    await runRound([...dirty.keys()]);
  });

  const flushChunk = (chunk: ChunkKey): Promise<void> => {
    validateChunkStoreKey(chunk);
    return enqueue(async () => {
      if (!dirty.has(chunk)) return;
      await runRound([chunk]);
    });
  };

  const autoFlush = async (): Promise<void> => {
    try {
      await flush();
    } catch (error) {
      reportFailure(error);
    }
  };

  const markDirty = (chunk: ChunkKey, doc: Y.Doc): void => {
    if (disposed) return;
    dirty.set(chunk, doc);
    if (closing) return;
    if (failStreak > 0) {
      if (!timer && activeRounds === 0) armTimer(retryDelayMs(), false);
      return;
    }
    if (activeRounds > 0) return;
    armTimer(debounceMs, true);
  };

  const evict = (chunk: ChunkKey, doc: Y.Doc): void => {
    if (disposed) return;
    try {
      dirty.set(chunk, encodeSource(doc));
    } catch (error) {
      dirty.set(chunk, doc);
      reportFailure(error);
      return;
    }
    try {
      void flushChunk(chunk).catch(reportFailure);
    } catch (error) {
      reportFailure(error);
    }
  };

  const disposeAttempt = (): Promise<ChunkFlushError | null> => enqueue(async () => {
    if (dirty.size === 0) return null;
    const keys = [...dirty.keys()];
    try {
      await runRound(keys);
      return null;
    } catch (error) {
      return error instanceof ChunkFlushError
        ? error
        : new ChunkFlushError(keys.map((chunk) => ({ chunk, error })));
    }
  });

  const disposeNow = async (): Promise<void> => {
    let lastError: ChunkFlushError | null = null;
    for (let attempt = 0; attempt < DISPOSE_RETRY_DELAYS_MS.length + 1; attempt += 1) {
      lastError = await disposeAttempt();
      if (lastError === null && dirty.size === 0) return;
      const delay = DISPOSE_RETRY_DELAYS_MS[attempt];
      if (lastError !== null && delay !== undefined) await sleep(delay);
    }
    if (lastError !== null) throw lastError;
    if (dirty.size > 0) {
      throw new ChunkFlushError(
        [...dirty.keys()].map((chunk) => ({ chunk, error: new Error(`chunk ${chunk} still dirty after dispose`) })),
      );
    }
  };

  return {
    rootDir,
    roomId,
    pathFor,
    loadSync,
    load: async (chunk) => loadSync(chunk),
    markDirty,
    evict,
    flush,
    flushChunk,
    dispose: () => {
      if (disposePromise) return disposePromise;
      closing = true;
      clearTimer();
      const pending = disposeNow().finally(() => {
        disposed = true;
      });
      disposePromise = pending;
      return pending;
    },
    dirtyCount: () => dirty.size,
    health: () => ({ failStreak, degraded: failStreak >= DEGRADED_FAIL_STREAK, dirty: dirty.size }),
  };
};

/** In-memory fallback used by tests/embedders that pass a memory StorageAdapter without dataDir. */
export const createMemoryChunkStore = (
  roomId = 'town',
  initial: Map<ChunkKey, Uint8Array> = new Map(),
): ChunkStore => {
  const snapshots = initial;
  const pending = new Map<ChunkKey, Uint8Array>();
  const store: ChunkStore = {
    rootDir: null,
    roomId: normalizeRoomId(roomId),
    pathFor: () => null,
    loadSync: (chunk) => {
      validateChunkStoreKey(chunk);
      const bytes = pending.get(chunk) ?? snapshots.get(chunk);
      return bytes ? copyBytes(bytes) : null;
    },
    load: async (chunk) => store.loadSync(chunk),
    markDirty: (chunk, doc) => {
      pending.set(chunk, copyBytes(Y.encodeStateAsUpdate(doc)));
    },
    evict: (chunk, doc) => {
      pending.set(chunk, copyBytes(Y.encodeStateAsUpdate(doc)));
    },
    flush: async () => {
      for (const [chunk, bytes] of pending) snapshots.set(chunk, copyBytes(bytes));
      pending.clear();
    },
    flushChunk: async (chunk) => {
      validateChunkStoreKey(chunk);
      const bytes = pending.get(chunk);
      if (!bytes) return;
      snapshots.set(chunk, copyBytes(bytes));
      pending.delete(chunk);
    },
    dispose: async () => {
      await store.flush();
    },
    dirtyCount: () => pending.size,
    health: () => ({ failStreak: 0, degraded: false, dirty: pending.size }),
  };
  return store;
};
