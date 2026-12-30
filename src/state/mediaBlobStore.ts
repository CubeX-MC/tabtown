/**
 * Browser content-addressed Blob store (`tabtown-media-blobs` IndexedDB).
 * - Strictly separate from Yjs chunk docs (zero raw file bytes ever enter Yjs!).
 * - Enforces 20 MB LRU eviction cap on unpinned blobs (pinned blobs exempt).
 * - Supports 1-click Local Block / Shred CID so no node is forced to seed unwanted content.
 */
import {
  computeCid,
  isCidHex,
  MAX_RELIC_BYTES,
  MAX_UNPINNED_BLOB_BYTES,
} from '../../packages/core/src/protocol/mediaRelic';

const DB_NAME = 'tabtown-media-blobs';
const DB_VERSION = 1;
const STORE_BLOBS = 'blobs';
const STORE_BLOCKED = 'blocked';

export interface StoredMediaBlob {
  cid: string;
  bytes: Uint8Array;
  byteLength: number;
  lastAccessedAt: number;
  pinned: boolean;
  title?: string;
  ext?: string;
  kind?: 'text' | 'midi';
}

export interface MediaBlobStore {
  get: (cid: string) => Promise<Uint8Array | null>;
  has: (cid: string) => Promise<boolean>;
  put: (
    cid: string,
    bytes: Uint8Array,
    opts?: { pinned?: boolean; title?: string; ext?: string; kind?: 'text' | 'midi' },
  ) => Promise<{ ok: boolean; error?: string }>;
  setPinned: (cid: string, pinned: boolean) => Promise<boolean>;
  isPinned: (cid: string) => Promise<boolean>;
  delete: (cid: string) => Promise<void>;
  block: (cid: string) => Promise<void>;
  unblock: (cid: string) => Promise<void>;
  isBlocked: (cid: string) => Promise<boolean>;
  listMeta: () => Promise<Array<Omit<StoredMediaBlob, 'bytes'>>>;
  listBlocked: () => Promise<string[]>;
  getStats: () => Promise<{ count: number; totalBytes: number; unpinnedBytes: number; pinnedCount: number }>;
  clearAll: () => Promise<void>;
}

const openDb = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS, { keyPath: 'cid' });
      }
      if (!db.objectStoreNames.contains(STORE_BLOCKED)) {
        db.createObjectStore(STORE_BLOCKED, { keyPath: 'cid' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open media blob IndexedDB'));
  });

const txPromise = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });

/**
 * Pure LRU eviction helper: given current blob entries and incoming byte size,
 * returns CIDs of oldest unpinned blobs to evict so unpinned total <= maxBytes.
 */
export const computeLruEvictions = (
  entries: ReadonlyArray<{ cid: string; byteLength: number; lastAccessedAt: number; pinned: boolean }>,
  incomingBytes: number,
  maxBytes = MAX_UNPINNED_BLOB_BYTES,
): string[] => {
  const unpinned = entries
    .filter((e) => !e.pinned)
    .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt || a.cid.localeCompare(b.cid));
  let unpinnedTotal = unpinned.reduce((sum, e) => sum + e.byteLength, 0) + incomingBytes;
  const evict: string[] = [];
  for (const item of unpinned) {
    if (unpinnedTotal <= maxBytes) break;
    evict.push(item.cid);
    unpinnedTotal -= item.byteLength;
  }
  return evict;
};

export interface CreateMediaBlobStoreOptions {
  maxUnpinnedBytes?: number;
  now?: () => number;
}

export const createMediaBlobStore = (opts: CreateMediaBlobStoreOptions = {}): MediaBlobStore => {
  const maxUnpinnedBytes = opts.maxUnpinnedBytes ?? MAX_UNPINNED_BLOB_BYTES;
  const now = opts.now ?? Date.now;
  let dbPromise: Promise<IDBDatabase> | null = null;
  const db = () => {
    dbPromise ??= openDb();
    return dbPromise;
  };

  const getRaw = async (cid: string): Promise<StoredMediaBlob | undefined> => {
    const conn = await db();
    const tx = conn.transaction(STORE_BLOBS, 'readonly');
    const row = await txPromise<StoredMediaBlob | undefined>(tx.objectStore(STORE_BLOBS).get(cid));
    return row;
  };

  const isBlocked = async (cid: string): Promise<boolean> => {
    if (!isCidHex(cid)) return false;
    const conn = await db();
    const tx = conn.transaction(STORE_BLOCKED, 'readonly');
    const row = await txPromise<{ cid: string } | undefined>(tx.objectStore(STORE_BLOCKED).get(cid));
    return !!row;
  };

  const get = async (cid: string): Promise<Uint8Array | null> => {
    if (!isCidHex(cid)) return null;
    if (await isBlocked(cid)) return null;
    const row = await getRaw(cid);
    if (!row) return null;
    const bytes = row.bytes instanceof Uint8Array ? row.bytes : new Uint8Array(row.bytes);
    // Touch LRU access timestamp asynchronously
    const conn = await db();
    const tx = conn.transaction(STORE_BLOBS, 'readwrite');
    tx.objectStore(STORE_BLOBS).put({ ...row, bytes, lastAccessedAt: now() });
    return bytes;
  };

  const has = async (cid: string): Promise<boolean> => {
    if (!isCidHex(cid)) return false;
    if (await isBlocked(cid)) return false;
    const row = await getRaw(cid);
    return !!row;
  };

  const put = async (
    cid: string,
    bytes: Uint8Array,
    putOpts: { pinned?: boolean; title?: string; ext?: string; kind?: 'text' | 'midi' } = {},
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!isCidHex(cid)) return { ok: false, error: 'Invalid CID format' };
    if (bytes.byteLength <= 0 || bytes.byteLength > MAX_RELIC_BYTES) {
      return { ok: false, error: `Blob size out of bounds (1..${MAX_RELIC_BYTES} bytes)` };
    }
    if (await isBlocked(cid)) {
      return { ok: false, error: 'CID is locally blocked' };
    }
    const actualCid = await computeCid(bytes);
    if (actualCid !== cid) {
      return { ok: false, error: 'SHA-256 CID verification failed' };
    }
    const conn = await db();
    const existing = await getRaw(cid);
    const pinned = putOpts.pinned ?? existing?.pinned ?? false;

    if (!pinned && !existing) {
      const readTx = conn.transaction(STORE_BLOBS, 'readonly');
      const all = await txPromise<StoredMediaBlob[]>(readTx.objectStore(STORE_BLOBS).getAll());
      const evictCids = computeLruEvictions(all, bytes.byteLength, maxUnpinnedBytes);
      if (evictCids.length > 0) {
        const delTx = conn.transaction(STORE_BLOBS, 'readwrite');
        const store = delTx.objectStore(STORE_BLOBS);
        for (const c of evictCids) store.delete(c);
      }
    }

    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const title = putOpts.title?.trim().slice(0, 80) || existing?.title;
    const ext = putOpts.ext?.trim().toLowerCase().slice(0, 16) || existing?.ext;
    const kind = putOpts.kind ?? existing?.kind;
    const entry: StoredMediaBlob = {
      cid,
      bytes: copy,
      byteLength: copy.byteLength,
      lastAccessedAt: now(),
      pinned,
      ...(title ? { title } : {}),
      ...(ext ? { ext } : {}),
      ...(kind ? { kind } : {}),
    };
    const writeTx = conn.transaction(STORE_BLOBS, 'readwrite');
    await txPromise(writeTx.objectStore(STORE_BLOBS).put(entry));
    return { ok: true };
  };

  const setPinned = async (cid: string, pinned: boolean): Promise<boolean> => {
    const row = await getRaw(cid);
    if (!row) return false;
    const conn = await db();
    const tx = conn.transaction(STORE_BLOBS, 'readwrite');
    await txPromise(tx.objectStore(STORE_BLOBS).put({ ...row, pinned, lastAccessedAt: now() }));
    return true;
  };

  const isPinned = async (cid: string): Promise<boolean> => {
    const row = await getRaw(cid);
    return !!row?.pinned;
  };

  const del = async (cid: string): Promise<void> => {
    const conn = await db();
    const tx = conn.transaction(STORE_BLOBS, 'readwrite');
    await txPromise(tx.objectStore(STORE_BLOBS).delete(cid));
  };

  const block = async (cid: string): Promise<void> => {
    if (!isCidHex(cid)) return;
    await del(cid);
    const conn = await db();
    const tx = conn.transaction(STORE_BLOCKED, 'readwrite');
    await txPromise(tx.objectStore(STORE_BLOCKED).put({ cid, blockedAt: now() }));
  };

  const unblock = async (cid: string): Promise<void> => {
    const conn = await db();
    const tx = conn.transaction(STORE_BLOCKED, 'readwrite');
    await txPromise(tx.objectStore(STORE_BLOCKED).delete(cid));
  };

  const listMeta = async (): Promise<Array<Omit<StoredMediaBlob, 'bytes'>>> => {
    const conn = await db();
    const tx = conn.transaction(STORE_BLOBS, 'readonly');
    const all = await txPromise<StoredMediaBlob[]>(tx.objectStore(STORE_BLOBS).getAll());
    return all.map(({ cid, byteLength, lastAccessedAt, pinned, title, ext, kind }) => ({
      cid,
      byteLength,
      lastAccessedAt,
      pinned,
      ...(title ? { title } : {}),
      ...(ext ? { ext } : {}),
      ...(kind ? { kind } : {}),
    }));
  };

  const listBlocked = async (): Promise<string[]> => {
    const conn = await db();
    const tx = conn.transaction(STORE_BLOCKED, 'readonly');
    const all = await txPromise<Array<{ cid: string }>>(tx.objectStore(STORE_BLOCKED).getAll());
    return all.map((r) => r.cid);
  };

  const getStats = async () => {
    const meta = await listMeta();
    const totalBytes = meta.reduce((s, m) => s + m.byteLength, 0);
    const unpinnedBytes = meta.filter((m) => !m.pinned).reduce((s, m) => s + m.byteLength, 0);
    const pinnedCount = meta.filter((m) => m.pinned).length;
    return { count: meta.length, totalBytes, unpinnedBytes, pinnedCount };
  };

  const clearAll = async (): Promise<void> => {
    const conn = await db();
    const tx = conn.transaction([STORE_BLOBS, STORE_BLOCKED], 'readwrite');
    await Promise.all([
      txPromise(tx.objectStore(STORE_BLOBS).clear()),
      txPromise(tx.objectStore(STORE_BLOCKED).clear()),
    ]);
  };

  return { get, has, put, setPinned, isPinned, delete: del, block, unblock, isBlocked, listMeta, listBlocked, getStats, clearAll };
};

export const defaultMediaBlobStore = createMediaBlobStore();
