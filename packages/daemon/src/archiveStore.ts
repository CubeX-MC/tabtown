/**
 * Daemon content-addressed Lost Media archive store.
 * When `archiveDir` is provided, persists `<archiveDir>/<cid>.bin` + `index.json` on disk;
 * otherwise operates cleanly in-memory for lightweight headless runs / tests.
 */
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeCid, isCidHex, MAX_RELIC_BYTES } from 'tabtown-core';

export interface ArchiveEntryMeta {
  cid: string;
  byteLength: number;
  storedAt: number;
  ext?: string;
  title?: string;
}

export interface DaemonArchiveStore {
  has: (cid: string) => boolean;
  isBlocked: (cid: string) => boolean;
  block: (cid: string) => void;
  get: (cid: string) => Uint8Array | null;
  put: (cid: string, bytes: Uint8Array, meta?: { ext?: string; title?: string }) => Promise<{ ok: boolean; error?: string }>;
  remove: (cid: string) => void;
  list: () => ArchiveEntryMeta[];
  readonly dir: string | null;
}

export const createDaemonArchiveStore = (archiveDir?: string | null): DaemonArchiveStore => {
  const dir = archiveDir ? archiveDir : null;
  const mem = new Map<string, Uint8Array>();
  const index = new Map<string, ArchiveEntryMeta>();
  const blocked = new Set<string>();
  const indexPath = dir ? join(dir, 'index.json') : null;

  const saveIndex = () => {
    if (!dir || !indexPath) return;
    mkdirSync(dir, { recursive: true });
    writeFileSync(indexPath, JSON.stringify([...index.values()], null, 2), 'utf-8');
  };

  if (dir && indexPath) {
    mkdirSync(dir, { recursive: true });
    if (existsSync(indexPath)) {
      try {
        const parsed = JSON.parse(readFileSync(indexPath, 'utf-8')) as ArchiveEntryMeta[];
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            if (isCidHex(entry.cid) && existsSync(join(dir, `${entry.cid}.bin`))) {
              index.set(entry.cid, entry);
            }
          }
        }
      } catch {
        // Ignore corrupt index file; individual blobs remain readable if queried
      }
    }
  }

  const has = (cid: string): boolean => {
    if (!isCidHex(cid)) return false;
    if (mem.has(cid)) return true;
    if (dir && existsSync(join(dir, `${cid}.bin`))) return true;
    return false;
  };

  const get = (cid: string): Uint8Array | null => {
    if (!isCidHex(cid)) return null;
    const cached = mem.get(cid);
    if (cached) return cached;
    if (dir) {
      const file = join(dir, `${cid}.bin`);
      if (existsSync(file)) {
        const buf = readFileSync(file);
        const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        mem.set(cid, bytes);
        return bytes;
      }
    }
    return null;
  };

  const put = async (
    cid: string,
    bytes: Uint8Array,
    meta: { ext?: string; title?: string } = {},
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!isCidHex(cid)) return { ok: false, error: 'Invalid CID' };
    if (bytes.byteLength <= 0 || bytes.byteLength > MAX_RELIC_BYTES) {
      return { ok: false, error: `Payload size must be 1..${MAX_RELIC_BYTES} bytes` };
    }
    const actual = await computeCid(bytes);
    if (actual !== cid) return { ok: false, error: 'SHA-256 mismatch' };
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    mem.set(cid, copy);
    if (dir) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${cid}.bin`), copy);
    }
    index.set(cid, {
      cid,
      byteLength: copy.byteLength,
      storedAt: Date.now(),
      ...(meta.ext ? { ext: meta.ext } : {}),
      ...(meta.title ? { title: meta.title } : {}),
    });
    saveIndex();
    return { ok: true };
  };

  const remove = (cid: string): void => {
    mem.delete(cid);
    index.delete(cid);
    if (dir) {
      const file = join(dir, `${cid}.bin`);
      if (existsSync(file)) unlinkSync(file);
      saveIndex();
    }
  };

  const list = (): ArchiveEntryMeta[] => [...index.values()];

  const isBlocked = (cid: string): boolean => blocked.has(cid);
  const block = (cid: string): void => {
    if (isCidHex(cid)) blocked.add(cid);
  };

  return { has, isBlocked, block, get, put, remove, list, dir };
};
