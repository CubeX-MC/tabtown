import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createBody } from '../src/app/body';
import { readPendingDismantles, resumePendingDismantles, writePendingDismantles } from '../src/app/pendingDismantleStore';
import { createActor } from '../src/state/actors';
import { resolveCollisions, setLiveColliderProvider } from '../src/world/layout';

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setLiveColliderProvider(() => ({ skipFootprints: [], extras: [] }));
});

describe('P7.8 small leftovers', () => {
  test('standing up from a wide bench lands where nothing pushes you away', () => {
    const bench = { type: 'obb' as const, id: 'bench', x: 4.4, z: 6.2, rot: 0, hx: 0.9, hz: 0.25 };
    setLiveColliderProvider((chunk) => ({ skipFootprints: [], extras: chunk === '0_0' ? [bench] : [] }));
    const self = createActor({ id: `${PEER}:self`, ownerPeerId: PEER as never, kind: 'human', name: 'Me', avatarSeed: 1, pos: { x: 4.4, y: 0, z: 6.2 } }, true);
    const body = createBody(self);
    body.sitOn({ x: 4.4, z: 6.2, rotY: Math.PI / 2, artifactId: 'bench' });
    body.rise();
    const after = resolveCollisions(self.pos.x, self.pos.z, 0.45, self.pos.y);
    expect(Math.hypot(after.x - self.pos.x, after.z - self.pos.z)).toBeLessThan(0.01);
  });

  test('pending dismantles survive a reload and expire', () => {
    writePendingDismantles('room', PEER, [{ artifactId: 'old', at: 0 }, { artifactId: 'cup', at: 900_000 }]);
    expect(readPendingDismantles('room', PEER, 900_500)).toEqual([{ artifactId: 'cup', at: 900_000 }]);
    expect(readPendingDismantles('other', PEER, 900_500)).toEqual([]);
    localStorage.setItem('tabtown:pending-dismantle:room:' + PEER, '{broken');
    expect(readPendingDismantles('room', PEER)).toEqual([]);
  });

  test('the replay waits until the piece has loaded, runs once, and gives up eventually', () => {
    vi.useFakeTimers();
    writePendingDismantles('room', PEER, [{ artifactId: 'cup', at: Date.now() }, { artifactId: 'never', at: Date.now() }]);
    let visible = new Set<string>();
    const removed: string[] = [];
    const stop = resumePendingDismantles({ roomId: 'room', peerId: PEER, removeArtifact: (id) => { removed.push(id); return null; } }, () => visible);
    vi.advanceTimersByTime(1_000);
    expect(removed).toEqual([]);
    visible = new Set(['cup']);
    vi.advanceTimersByTime(2_000);
    expect(removed).toEqual(['cup']);
    vi.advanceTimersByTime(25_000);
    expect(readPendingDismantles('room', PEER)).toEqual([]);
    stop();
  });

  test('seeded archive entries and chronicle times follow the chosen language', () => {
    expect(read('src/app/townClient.ts')).not.toContain("authorName: 'Town Archive'");
    expect(read('src/ui/ChronicleDrawer.tsx')).toContain('toLocaleTimeString(LOCALE');
  });
});
