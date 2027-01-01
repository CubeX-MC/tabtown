/**
 * Browser content-addressed Blob store (`tabtown-media-blobs` IndexedDB).
 * - Strictly separate from Yjs chunk docs (zero raw file bytes ever enter Yjs!).
 * - Enforces 20 MB LRU eviction cap on unpinned blobs (pinned blobs exempt).
 * - Supports 1-click Local Block / Shred CID so no node is forced to seed unwanted content.
 *
 * Storage layout (DB version 2):
 * - `blobs`   : `{ cid, bytes }` — audio/payload bytes only. Written once on put, never on touch.
 * - `meta`    : `{ cid, byteLength, lastAccessedAt, pinned, title?, ext?, kind? }` — metadata index.
 *               `get()` touches only this store, so a gramophone polling every 400ms never rewrites bytes.
 * - `blocked` : `{ cid, blockedAt }` tombstones.
 *
 * Concurrency: every operation runs through one serial queue, so a read-modify-write can never
 * interleave with `block()`/`delete()` and resurrect a removed blob.
 */
import {
  computeCid,
  isCidHex,
  MAX_RELIC_BYTES,
  MAX_UNPINNED_BLOB_BYTES,
} from '../../packages/core/src/protocol/mediaRelic';
import { showToast } from './useTownStore';
import { t } from '../i18n';

const DB_NAME = 'tabtown-media-blobs';
const DB_VERSION = 2;
const STORE_BLOBS = 'blobs';
const STORE_META = 'meta';
const STORE_BLOCKED = 'blocked';

/** `get()` persists a new lastAccessedAt at most once per this window (in-memory value still tracks every access). */
export const MEDIA_TOUCH_WRITE_INTERVAL_MS = 10 * 60_000;
/** If the database upgrade stays blocked this long, tell the player to close old tabs. */
export const MEDIA_DB_BLOCKED_TIMEOUT_MS = 3_000;
export const mediaDbBlockedMessage = (): string => t('媒体库被旧标签页占用，请关闭旧标签页后再试');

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

type MediaMeta = Omit<StoredMediaBlob, 'bytes'>;
interface BlobRow { cid: string; bytes: Uint8Array }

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

/**
 * Upgrade from v1 (metadata inline with bytes) to v2 (split). Runs inside the versionchange
 * transaction: each blob row keeps its bytes and gets a sibling metadata row in `meta`.
 */
const splitInlineMetadata = (tx: IDBTransaction): void => {
  const blobs = tx.objectStore(STORE_BLOBS);
  const meta = tx.objectStore(STORE_META);
  const cursorReq = blobs.openCursor();
  cursorReq.onsuccess = () => {
    const cursor = cursorReq.result;
    if (!cursor) return;
    const row = cursor.value as StoredMediaBlob;
    const { bytes, ...rest } = row;
    meta.put(rest);
    cursor.update({ cid: row.cid, bytes } satisfies BlobRow);
    cursor.continue();
  };
};

const openDb = (
  onBlocked?: () => void,
  timeoutMs = MEDIA_DB_BLOCKED_TIMEOUT_MS,
): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    let settled = false;
    let notified = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const notifyBlocked = () => {
      if (notified) return;
      notified = true;
      onBlocked?.();
    };
    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      reject(err);
    };
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS, { keyPath: 'cid' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'cid' });
      }
      if (!db.objectStoreNames.contains(STORE_BLOCKED)) {
        db.createObjectStore(STORE_BLOCKED, { keyPath: 'cid' });
      }
      if (ev.oldVersion > 0 && ev.oldVersion < 2 && req.transaction) splitInlineMetadata(req.transaction);
    };
    req.onblocked = () => {
      // Old tabs hold an open v1 connection: surface the close-old-tabs prompt right away,
      // while the timeout below still bounds silent stalls and eventually rejects the open.
      notifyBlocked();
    };
    req.onsuccess = () => {
      if (settled) {
        // Timed out while a blocked upgrade was still pending; never leak a late connection.
        req.result.close();
        return;
      }
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve(req.result);
    };
    req.onerror = () => finishReject(req.error ?? new Error('Failed to open media blob IndexedDB'));
    timer = setTimeout(() => {
      if (settled) return;
      notifyBlocked();
      finishReject(new Error(mediaDbBlockedMessage()));
    }, timeoutMs);
  });

const txPromise = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });

const txDone = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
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
  onBlocked?: () => void;
  openTimeoutMs?: number;
}

export const createMediaBlobStore = (opts: CreateMediaBlobStoreOptions = {}): MediaBlobStore => {
  const maxUnpinnedBytes = opts.maxUnpinnedBytes ?? MAX_UNPINNED_BLOB_BYTES;
  const now = opts.now ?? Date.now;
  let dbPromise: Promise<IDBDatabase> | null = null;
  const db = () => {
    if (!dbPromise) {
      const opening = openDb(opts.onBlocked, opts.openTimeoutMs).then((conn) => {
        // A newer tab opening DB v3+ needs this old connection released so its upgrade can proceed.
        conn.onversionchange = () => {
          conn.close();
          if (dbPromise === opening) dbPromise = null;
        };
        return conn;
      }).catch((err: unknown) => {
        if (dbPromise === opening) dbPromise = null;
        throw err;
      });
      dbPromise = opening;
    }
    return dbPromise;
  };

  /** Latest access time seen in memory (may be newer than the persisted lastAccessedAt). */
  const accessAt = new Map<string, number>();
  /** lastAccessedAt value last written to the meta index for each cid. */
  const persistedAt = new Map<string, number>();

  // Serial operation queue: every operation (including reads that feed a write) runs strictly one at a time.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn);
    queue = run.catch(() => undefined);
    return run;
  };

  const effectiveAccess = (cid: string, persisted: number): number =>
    Math.max(persisted, accessAt.get(cid) ?? 0);

  const readMeta = async (conn: IDBDatabase, cid: string): Promise<MediaMeta | undefined> =>
    txPromise<MediaMeta | undefined>(conn.transaction(STORE_META, 'readonly').objectStore(STORE_META).get(cid));

  const readBytes = async (conn: IDBDatabase, cid: string): Promise<Uint8Array | undefined> => {
    const row = await txPromise<BlobRow | undefined>(conn.transaction(STORE_BLOBS, 'readonly').objectStore(STORE_BLOBS).get(cid));
    if (!row) return undefined;
    return row.bytes instanceof Uint8Array ? row.bytes : new Uint8Array(row.bytes);
  };

  const isBlockedIn = async (conn: IDBDatabase, cid: string): Promise<boolean> => {
    const row = await txPromise<{ cid: string } | undefined>(conn.transaction(STORE_BLOCKED, 'readonly').objectStore(STORE_BLOCKED).get(cid));
    return !!row;
  };

  const listAllMeta = async (conn: IDBDatabase): Promise<MediaMeta[]> =>
    txPromise<MediaMeta[]>(conn.transaction(STORE_META, 'readonly').objectStore(STORE_META).getAll());

  /** Write only the metadata index row (never the bytes). */
  const writeMeta = async (conn: IDBDatabase, meta: MediaMeta): Promise<void> => {
    const tx = conn.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put(meta);
    await txDone(tx);
    persistedAt.set(meta.cid, meta.lastAccessedAt);
  };

  const forgetMemory = (cid: string): void => {
    accessAt.delete(cid);
    persistedAt.delete(cid);
  };

  const get = (cid: string): Promise<Uint8Array | null> => serial(async () => {
    if (!isCidHex(cid)) return null;
    const conn = await db();
    if (await isBlockedIn(conn, cid)) return null;
    const meta = await readMeta(conn, cid);
    const bytes = await readBytes(conn, cid);
    if (!meta || !bytes) return null;
    const at = now();
    accessAt.set(cid, Math.max(at, accessAt.get(cid) ?? 0));
    const lastWritten = persistedAt.get(cid) ?? meta.lastAccessedAt;
    if (at - lastWritten >= MEDIA_TOUCH_WRITE_INTERVAL_MS) {
      await writeMeta(conn, { ...meta, lastAccessedAt: at });
    }
    return bytes;
  });

  const has = (cid: string): Promise<boolean> => serial(async () => {
    if (!isCidHex(cid)) return false;
    const conn = await db();
    if (await isBlockedIn(conn, cid)) return false;
    return !!(await readMeta(conn, cid));
  });

  const put = async (
    cid: string,
    bytes: Uint8Array,
    putOpts: { pinned?: boolean; title?: string; ext?: string; kind?: 'text' | 'midi' } = {},
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!isCidHex(cid)) return { ok: false, error: 'Invalid CID format' };
    if (bytes.byteLength <= 0 || bytes.byteLength > MAX_RELIC_BYTES) {
      return { ok: false, error: `Blob size out of bounds (1..${MAX_RELIC_BYTES} bytes)` };
    }
    const actualCid = await computeCid(bytes);
    if (actualCid !== cid) {
      return { ok: false, error: 'SHA-256 CID verification failed' };
    }
    return serial(async () => {
      const conn = await db();
      if (await isBlockedIn(conn, cid)) {
        return { ok: false, error: 'CID is locally blocked' };
      }
      const existing = await readMeta(conn, cid);
      const pinned = putOpts.pinned ?? existing?.pinned ?? false;

      const evictCids: string[] = [];
      if (!pinned && !existing) {
        const all = (await listAllMeta(conn)).map((m) => ({ ...m, lastAccessedAt: effectiveAccess(m.cid, m.lastAccessedAt) }));
        evictCids.push(...computeLruEvictions(all, bytes.byteLength, maxUnpinnedBytes));
      }

      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const title = putOpts.title?.trim().slice(0, 80) || existing?.title;
      const ext = putOpts.ext?.trim().toLowerCase().slice(0, 16) || existing?.ext;
      const kind = putOpts.kind ?? existing?.kind;
      const at = now();
      const meta: MediaMeta = {
        cid,
        byteLength: copy.byteLength,
        lastAccessedAt: at,
        pinned,
        ...(title ? { title } : {}),
        ...(ext ? { ext } : {}),
        ...(kind ? { kind } : {}),
      };
      // Evictions and the new record commit in one transaction.
      const tx = conn.transaction([STORE_BLOBS, STORE_META], 'readwrite');
      const blobs = tx.objectStore(STORE_BLOBS);
      const metaStore = tx.objectStore(STORE_META);
      for (const c of evictCids) {
        blobs.delete(c);
        metaStore.delete(c);
        forgetMemory(c);
      }
      blobs.put({ cid, bytes: copy } satisfies BlobRow);
      metaStore.put(meta);
      await txDone(tx);
      accessAt.set(cid, at);
      persistedAt.set(cid, at);
      return { ok: true };
    });
  };

  const setPinned = (cid: string, pinned: boolean): Promise<boolean> => serial(async () => {
    const conn = await db();
    const meta = await readMeta(conn, cid);
    if (!meta) return false;
    const at = now();
    accessAt.set(cid, Math.max(at, accessAt.get(cid) ?? 0));
    await writeMeta(conn, { ...meta, pinned, lastAccessedAt: at });
    return true;
  });

  const isPinned = (cid: string): Promise<boolean> => serial(async () => {
    const conn = await db();
    return !!(await readMeta(conn, cid))?.pinned;
  });

  const del = (cid: string): Promise<void> => serial(async () => {
    const conn = await db();
    const tx = conn.transaction([STORE_BLOBS, STORE_META], 'readwrite');
    tx.objectStore(STORE_BLOBS).delete(cid);
    tx.objectStore(STORE_META).delete(cid);
    await txDone(tx);
    forgetMemory(cid);
  });

  const block = (cid: string): Promise<void> => serial(async () => {
    if (!isCidHex(cid)) return;
    const conn = await db();
    const tx = conn.transaction([STORE_BLOBS, STORE_META, STORE_BLOCKED], 'readwrite');
    tx.objectStore(STORE_BLOBS).delete(cid);
    tx.objectStore(STORE_META).delete(cid);
    tx.objectStore(STORE_BLOCKED).put({ cid, blockedAt: now() });
    await txDone(tx);
    forgetMemory(cid);
  });

  const unblock = (cid: string): Promise<void> => serial(async () => {
    const conn = await db();
    const tx = conn.transaction(STORE_BLOCKED, 'readwrite');
    tx.objectStore(STORE_BLOCKED).delete(cid);
    await txDone(tx);
  });

  const isBlocked = (cid: string): Promise<boolean> => serial(async () => {
    if (!isCidHex(cid)) return false;
    return isBlockedIn(await db(), cid);
  });

  const listMeta = (): Promise<Array<Omit<StoredMediaBlob, 'bytes'>>> => serial(async () => {
    const conn = await db();
    const all = await listAllMeta(conn);
    return all.map(({ cid, byteLength, lastAccessedAt, pinned, title, ext, kind }) => ({
      cid,
      byteLength,
      lastAccessedAt: effectiveAccess(cid, lastAccessedAt),
      pinned,
      ...(title ? { title } : {}),
      ...(ext ? { ext } : {}),
      ...(kind ? { kind } : {}),
    }));
  });

  const listBlocked = (): Promise<string[]> => serial(async () => {
    const conn = await db();
    const tx = conn.transaction(STORE_BLOCKED, 'readonly');
    const all = await txPromise<Array<{ cid: string }>>(tx.objectStore(STORE_BLOCKED).getAll());
    return all.map((r) => r.cid);
  });

  const getStats = async () => {
    const meta = await listMeta();
    const totalBytes = meta.reduce((s, m) => s + m.byteLength, 0);
    const unpinnedBytes = meta.filter((m) => !m.pinned).reduce((s, m) => s + m.byteLength, 0);
    const pinnedCount = meta.filter((m) => m.pinned).length;
    return { count: meta.length, totalBytes, unpinnedBytes, pinnedCount };
  };

  const clearAll = (): Promise<void> => serial(async () => {
    const conn = await db();
    const tx = conn.transaction([STORE_BLOBS, STORE_META, STORE_BLOCKED], 'readwrite');
    tx.objectStore(STORE_BLOBS).clear();
    tx.objectStore(STORE_META).clear();
    tx.objectStore(STORE_BLOCKED).clear();
    await txDone(tx);
    accessAt.clear();
    persistedAt.clear();
  });

  return { get, has, put, setPinned, isPinned, delete: del, block, unblock, isBlocked, listMeta, listBlocked, getStats, clearAll };
};

export const defaultMediaBlobStore = createMediaBlobStore({
  onBlocked: () => showToast(mediaDbBlockedMessage()),
});
