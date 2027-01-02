import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ChunkKey, StorageAdapter } from 'tabtown-core';
import { backupCorruptFile, isMissingFile } from './corruptBackup.js';

/**
 * Atomic JSON file StorageAdapter with rolling daily snapshots & SHA-256 content-addressed manifest export
 * (compatible with IPFS / Nostr backup pinning without requiring any central server).
 */
export interface FileStorage extends StorageAdapter {
  readonly dataDir: string;
}

export const createFileStorage = (dataDir: string): FileStorage => {
  const storePath = join(dataDir, 'state.json');
  let loading: Promise<Record<string, unknown>> | null = null;
  let writing: Promise<unknown> = Promise.resolve();

  const read = async (): Promise<Record<string, unknown>> => {
    try {
      const parsed: unknown = JSON.parse(await readFile(storePath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('state file is not a JSON object');
      return parsed as Record<string, unknown>;
    } catch (error) {
      if (!isMissingFile(error)) backupCorruptFile(storePath, error);
      return {};
    }
  };
  /** 只读一次盘：同时到达的调用要改同一个对象 */
  const load = () => (loading ??= read());

  const write = async () => {
    const data = await load();
    await mkdir(dirname(storePath), { recursive: true });
    const tmp = `${storePath}.tmp`;
    await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
    await rename(tmp, storePath);
  };
  /** 各次写盘共用一个临时文件，必须排队；上一次失败不拦下一次 */
  const flush = (): Promise<void> => {
    const next = writing.then(write, write);
    writing = next.catch(() => {});
    return next;
  };

  return {
    dataDir,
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
