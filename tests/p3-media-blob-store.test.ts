import 'fake-indexeddb/auto';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { computeCid } from '../packages/core/src/protocol/mediaRelic';
import { createMediaBlobStore, MEDIA_TOUCH_WRITE_INTERVAL_MS } from '../src/state/mediaBlobStore';

const DB_NAME = 'tabtown-media-blobs';
const payload = (text: string) => new TextEncoder().encode(text);

const dropDatabase = () => new Promise<void>((resolve) => {
  const req = indexedDB.deleteDatabase(DB_NAME);
  req.onsuccess = () => resolve();
  req.onerror = () => resolve();
  req.onblocked = () => resolve();
});

describe('P3 mediaBlobStore: serialized operations and touch throttling', () => {
  it('migrates a v1 database (inline metadata) to the split layout without losing bytes', async () => {
    await dropDatabase();
    const bytes = payload('legacy gramophone track');
    const cid = await computeCid(bytes);
    const blockedBytes = payload('legacy blocked track');
    const blockedCid = await computeCid(blockedBytes);
    // Build a v1 database exactly as the previous store wrote it: metadata inline with bytes.
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('blobs', { keyPath: 'cid' });
        req.result.createObjectStore('blocked', { keyPath: 'cid' });
      };
      req.onsuccess = () => {
        const tx = req.result.transaction(['blobs', 'blocked'], 'readwrite');
        tx.objectStore('blobs').put({ cid, bytes, byteLength: bytes.byteLength, lastAccessedAt: 42, pinned: true, title: 'legacy' });
        tx.objectStore('blocked').put({ cid: blockedCid, blockedAt: 43 });
        tx.oncomplete = () => { req.result.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });

    const store = createMediaBlobStore({ now: () => 100 });
    expect(await store.get(cid)).toEqual(bytes);
    const meta = await store.listMeta();
    expect(meta).toEqual([expect.objectContaining({ cid, pinned: true, title: 'legacy', byteLength: bytes.byteLength })]);
    // v1 `blocked` tombstones survive the versionchange upgrade untouched.
    expect(await store.isBlocked(blockedCid)).toBe(true);
    expect(await store.listBlocked()).toEqual([blockedCid]);
    expect(await store.get(blockedCid)).toBeNull();
  });

  describe('with a fresh database', () => {
    let clock = 1_000_000;
    beforeEach(async () => {
      clock = 1_000_000;
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('concurrent get() + block() never resurrects the blocked blob', async () => {
      const store = createMediaBlobStore({ now: () => clock });
      await store.clearAll();
      const bytes = payload('blocked during read');
      const cid = await computeCid(bytes);
      expect((await store.put(cid, bytes)).ok).toBe(true);

      // Make the in-flight get() want a touch write, so it is the read-modify-write that could resurrect.
      clock += MEDIA_TOUCH_WRITE_INTERVAL_MS + 1;
      await Promise.all([store.get(cid), store.block(cid)]);

      expect(await store.get(cid)).toBeNull();
      expect(await store.has(cid)).toBe(false);
      expect(await store.isBlocked(cid)).toBe(true);
      expect(await store.listMeta()).toEqual([]);
      expect(await store.listBlocked()).toContain(cid);
    });

    it('concurrent get() racing a block() queued before it returns nothing and leaves no record', async () => {
      const store = createMediaBlobStore({ now: () => clock });
      await store.clearAll();
      const bytes = payload('block first');
      const cid = await computeCid(bytes);
      await store.put(cid, bytes);

      const results = await Promise.all([
        store.block(cid),
        store.get(cid),
        store.put(cid, bytes),
        store.setPinned(cid, true),
      ]);
      expect(results[1]).toBeNull();
      expect(results[2]).toEqual({ ok: false, error: 'CID is locally blocked' });
      expect(results[3]).toBe(false);
      expect(await store.has(cid)).toBe(false);
      expect(await store.isPinned(cid)).toBe(false);
    });

    it('delete() racing get() cannot bring the record back', async () => {
      const store = createMediaBlobStore({ now: () => clock });
      await store.clearAll();
      const bytes = payload('deleted during read');
      const cid = await computeCid(bytes);
      await store.put(cid, bytes);
      clock += MEDIA_TOUCH_WRITE_INTERVAL_MS + 1;
      await Promise.all([store.get(cid), store.delete(cid)]);
      expect(await store.get(cid)).toBeNull();
      expect(await store.listMeta()).toEqual([]);
    });

    it('high-frequency get() does not repeatedly write to IndexedDB and never rewrites audio bytes', async () => {
      const store = createMediaBlobStore({ now: () => clock });
      await store.clearAll();
      const bytes = payload('gramophone loop'.repeat(64));
      const cid = await computeCid(bytes);
      await store.put(cid, bytes);

      const writes: string[] = [];
      const originalPut = IDBObjectStore.prototype.put;
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
        writes.push(this.name);
        return originalPut.apply(this, args);
      });

      // 400 ms polling for ~2 minutes: all inside the 10-minute window, so zero disk writes.
      for (let i = 0; i < 300; i += 1) {
        clock += 400;
        expect(await store.get(cid)).toEqual(bytes);
      }
      expect(writes).toEqual([]);

      // Crossing the window persists exactly one metadata touch, and only into the meta index.
      clock += MEDIA_TOUCH_WRITE_INTERVAL_MS;
      expect(await store.get(cid)).toEqual(bytes);
      expect(writes).toEqual(['meta']);

      // Immediately afterwards it is throttled again.
      for (let i = 0; i < 50; i += 1) await store.get(cid);
      expect(writes).toEqual(['meta']);

      const [entry] = await store.listMeta();
      expect(entry?.lastAccessedAt).toBe(clock);
    });
  });
});
