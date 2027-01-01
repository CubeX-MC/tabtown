import { readFileSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import * as Y from 'yjs';
import { normalizeRoomId, type ChunkKey } from 'tabtown-core';

export const CHUNK_STORE_DEBOUNCE_MS = 4_000;

const CHUNK_KEY_RE = /^-?\d{1,3}_-?\d{1,3}$/;

export const validateChunkStoreKey = (chunk: ChunkKey): void => {
  if (!CHUNK_KEY_RE.test(chunk)) throw new Error(`invalid chunk key: ${chunk}`);
};

export const chunkStatePath = (rootDir: string, roomId: string, chunk: ChunkKey): string => {
  validateChunkStoreKey(chunk);
  return join(rootDir, 'chunks-v2', normalizeRoomId(roomId), `${chunk}.ydoc`);
};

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
  dispose: () => Promise<void>;
  dirtyCount: () => number;
}

const copyBytes = (bytes: Uint8Array): Uint8Array => new Uint8Array(bytes);

/** File-backed raw Y.Doc snapshot storage with debounced async atomic writes. */
export const createChunkStore = (options: ChunkStoreOptions): ChunkStore => {
  const rootDir = options.rootDir;
  const roomId = normalizeRoomId(options.roomId);
  const debounceMs = Math.max(1, options.debounceMs ?? CHUNK_STORE_DEBOUNCE_MS);
  const onError = options.onError ?? ((error: unknown) => console.warn('[chunkStore] 写盘失败', error));
  // Evicted documents may have been destroyed before their async write fails.
  const dirty = new Map<ChunkKey, Y.Doc | Uint8Array>();
  const pendingBytes = new Map<ChunkKey, Uint8Array>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let flushChain: Promise<void> = Promise.resolve();
  let writeChain: Promise<void> = Promise.resolve();

  const pathFor = (chunk: ChunkKey) => chunkStatePath(rootDir, roomId, chunk);

  const enqueueWrite = (chunk: ChunkKey, bytes: Uint8Array): Promise<void> => {
    const snapshot = copyBytes(bytes);
    pendingBytes.set(chunk, snapshot);
    const next = writeChain.then(async () => {
      const path = pathFor(chunk);
      await mkdir(dirname(path), { recursive: true });
      const tmp = `${path}.tmp`;
      await writeFile(tmp, snapshot);
      await rename(tmp, path);
    }).catch((error: unknown) => {
      // Never replace a newer edit or eviction with a failed, older snapshot.
      if (pendingBytes.get(chunk) === snapshot && !dirty.has(chunk)) {
        dirty.set(chunk, snapshot);
        schedule();
      }
      throw error;
    }).finally(() => {
      if (pendingBytes.get(chunk) === snapshot) pendingBytes.delete(chunk);
    });
    writeChain = next.catch(() => {});
    return next;
  };

  const loadSync = (chunk: ChunkKey): Uint8Array | null => {
    validateChunkStoreKey(chunk);
    const pending = pendingBytes.get(chunk);
    if (pending) return copyBytes(pending);
    const retry = dirty.get(chunk);
    if (retry instanceof Uint8Array) return copyBytes(retry);
    try {
      return new Uint8Array(readFileSync(pathFor(chunk)));
    } catch {
      return null;
    }
  };

  const schedule = () => {
    if (disposed || timer || dirty.size === 0) return;
    timer = setTimeout(() => {
      timer = null;
      void flush().catch(onError);
    }, debounceMs);
    (timer as unknown as { unref?: () => void }).unref?.();
  };

  const runFlush = async (): Promise<void> => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    await writeChain;
    let firstError: unknown;
    // One pass per request. Retries and new edits belong to the next flush.
    for (const [chunk, source] of [...dirty]) {
      if (dirty.get(chunk) !== source) continue;
      try {
        const bytes = source instanceof Uint8Array ? source : Y.encodeStateAsUpdate(source);
        dirty.delete(chunk);
        await enqueueWrite(chunk, bytes);
      } catch (error) {
        firstError ??= error;
      }
    }
    await writeChain;
    if (dirty.size > 0) schedule();
    if (firstError) throw firstError;
  };

  const flush = (): Promise<void> => {
    const next = flushChain.then(runFlush, runFlush);
    flushChain = next.catch(() => {});
    return next;
  };

  return {
    rootDir,
    roomId,
    pathFor,
    loadSync,
    load: async (chunk) => loadSync(chunk) ?? (await readFile(pathFor(chunk)).then((bytes) => new Uint8Array(bytes), () => null)),
    markDirty: (chunk, doc) => {
      if (disposed) return;
      dirty.set(chunk, doc);
      schedule();
    },
    evict: (chunk, doc) => {
      if (disposed) return;
      dirty.delete(chunk);
      let bytes: Uint8Array;
      try {
        bytes = Y.encodeStateAsUpdate(doc);
      } catch (error) {
        onError(error);
        return;
      }
      void enqueueWrite(chunk, bytes).catch(onError);
    },
    flush,
    dispose: async () => {
      disposed = true;
      await flush();
    },
    dirtyCount: () => dirty.size,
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
    dispose: async () => {
      await store.flush();
    },
    dirtyCount: () => pending.size,
  };
  return store;
};
