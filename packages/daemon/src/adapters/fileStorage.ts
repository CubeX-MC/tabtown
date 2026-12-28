import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ChunkKey, StorageAdapter } from '@tabtown/core';

/**
 * Atomic JSON file StorageAdapter with rolling daily snapshots & SHA-256 content-addressed manifest export
 * (compatible with IPFS / Nostr backup pinning without requiring any central server).
 */
export const createFileStorage = (dataDir: string): StorageAdapter => {
  const storePath = join(dataDir, 'state.json');
  let cache: Record<string, unknown> | null = null;

  const load = async (): Promise<Record<string, unknown>> => {
    if (cache) return cache;
    try {
      const raw = await readFile(storePath, 'utf8');
      cache = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      cache = {};
    }
    return cache;
  };

  const flush = async () => {
    if (!cache) return;
    await mkdir(dirname(storePath), { recursive: true });
    const tmp = `${storePath}.tmp`;
    await writeFile(tmp, JSON.stringify(cache, null, 2), 'utf8');
    await rename(tmp, storePath);
  };

  return {
    get: async <T>(key: string) => (await load())[key] as T | undefined,
    set: async <T>(key: string, value: T) => {
      const data = await load();
      data[key] = value;
      await flush();
    },
    delete: async (key: string) => {
      const data = await load();
      delete data[key];
      await flush();
    },
    keys: async (prefix = '') => Object.keys(await load()).filter((k) => k.startsWith(prefix)),
    exportSnapshot: async (chunk: ChunkKey, bytes: Uint8Array) => {
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const day = new Date().toISOString().slice(0, 10);
      const snapDir = join(dataDir, 'snapshots', day);
      const path = join(snapDir, `${chunk}-${sha256.slice(0, 12)}.bin`);
      await mkdir(snapDir, { recursive: true });
      await writeFile(path, bytes);
      return { sha256, path };
    },
  };
};

export const createMemoryStorage = (): StorageAdapter => {
  const map = new Map<string, unknown>();
  return {
    get: async <T>(key: string) => map.get(key) as T | undefined,
    set: async <T>(key: string, value: T) => void map.set(key, value),
    delete: async (key: string) => void map.delete(key),
    keys: async (prefix = '') => [...map.keys()].filter((k) => k.startsWith(prefix)),
    exportSnapshot: async (_chunk, bytes) => ({ sha256: createHash('sha256').update(bytes).digest('hex') }),
  };
};
