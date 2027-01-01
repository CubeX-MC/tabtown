import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { emptyInventory } from '../packages/core/src/index';
import { guardReadOnly } from '../src/app/readOnlyGuard';
import * as idb from '../src/crypto/idb';
import { buildPlayerSnapshot, loadPlayerState, playerStateKey } from '../src/state/playerPersistence';

const read = (path: string) => readFileSync(resolve(__dirname, '..', path), 'utf8');
const PEER = 'a'.repeat(64);

const fakeStorage = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
};

beforeEach(() => vi.stubGlobal('localStorage', fakeStorage()));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('P7.6 a taken-over tab can only look', () => {
  const build = () => {
    const calls: string[] = [];
    const api = {
      nameOf: (id: string) => { calls.push('nameOf'); return id; },
      brandNewAction: (): string | null => { calls.push('brandNewAction'); return null; },
      save: async (): Promise<string | null> => { calls.push('save'); return null; },
      takeOutput: (): { error: string | null; pending: boolean } => { calls.push('takeOutput'); return { error: null, pending: true }; },
      peerId: PEER,
    };
    let writable = false;
    guardReadOnly(api, {
      allowed: new Set(['nameOf']),
      isWritable: () => writable,
      deniedText: () => 'read only',
      deniedResults: { takeOutput: (error) => ({ error, pending: false }) },
    });
    return { api, calls, setWritable: (next: boolean) => { writable = next; } };
  };

  test('unlisted methods are blocked by default and keep their return shape', async () => {
    const { api, calls } = build();
    expect(api.nameOf('x')).toBe('x');
    expect(api.brandNewAction()).toBe('read only');
    await expect(api.save()).resolves.toBe('read only');
    expect(api.takeOutput()).toEqual({ error: 'read only', pending: false });
    expect(api.peerId).toBe(PEER);
    expect(calls).toEqual(['nameOf']);
  });

  test('everything works again once the tab owns the character', async () => {
    const { api, calls, setWritable } = build();
    setWritable(true);
    expect(api.brandNewAction()).toBeNull();
    expect(api.takeOutput()).toEqual({ error: null, pending: true });
    await api.save();
    expect(calls).toEqual(['brandNewAction', 'takeOutput', 'save']);
  });

  test('the town client uses an allow list that names no write', () => {
    const source = read('src/app/townClient.ts');
    expect(source).not.toContain('blockedClientMethods');
    const list = source.slice(source.indexOf('const readOnlyClientMethods = ['), source.indexOf('as const satisfies readonly (keyof typeof client)[]'));
    expect(list.length).toBeGreaterThan(100);
    for (const name of ['pickupGroundItem', 'damageContainer', 'strikeActor', 'gatherNode', 'crawlBackToPlaza', 'cancelHaul', 'say', 'setMuted']) {
      expect(list).not.toContain(`'${name}'`);
    }
  });
});

describe('P7.6 a failed save read is not "no save"', () => {
  test('rejects when neither copy could be read', async () => {
    vi.spyOn(idb, 'kvGet').mockRejectedValue(new Error('disk'));
    await expect(loadPlayerState('p77', PEER)).rejects.toThrow('disk');
  });

  test('still uses the localStorage copy, and a missing save is still null', async () => {
    const snapshot = buildPlayerSnapshot({
      roomId: 'p77', actorId: PEER, inventory: emptyInventory(8), selectedSlot: 0,
      vitals: { hp: 100, hunger: 100, state: 'healthy', lastUpdatedAt: 5 }, pos: { x: 1, y: 0, z: 1 }, savedAt: 5,
    });
    vi.spyOn(idb, 'kvGet').mockResolvedValueOnce(undefined).mockRejectedValue(new Error('disk'));
    expect(await loadPlayerState('p77', PEER)).toBeNull();
    localStorage.setItem(playerStateKey('p77', PEER), JSON.stringify(snapshot));
    expect((await loadPlayerState('p77', PEER))?.savedAt).toBe(5);
  });

  test('taking over with an unreadable save stops saving instead of overwriting', () => {
    const source = read('src/app/townClient.ts');
    expect(source).not.toContain('loadPlayerState(stored.roomId, peerId).catch(() => null)');
    expect(source).toContain("closeStartupWrites(['playerState'])");
  });
});
