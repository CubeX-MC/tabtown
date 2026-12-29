import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileStorage } from '../packages/daemon/src/adapters/fileStorage';

describe('daemon file storage', () => {
  let dir = '';
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'tabtown-storage-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('keeps every key when writes overlap', async () => {
    const storage = createFileStorage(dir);
    await storage.set('seed', 0);
    const keys = Array.from({ length: 20 }, (_, i) => `k${i}`);

    await Promise.all([...keys.map((key) => storage.set(key, key)), storage.delete('seed')]);

    expect((await createFileStorage(dir).keys()).sort()).toEqual([...keys].sort());
  });

  it('keeps every key when the first writes arrive before the file is read', async () => {
    const storage = createFileStorage(dir);

    await Promise.all([storage.set('a', 1), storage.set('b', 2)]);

    expect((await createFileStorage(dir).keys()).sort()).toEqual(['a', 'b']);
  });
});
