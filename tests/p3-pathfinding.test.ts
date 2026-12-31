import { afterEach, describe, expect, test, vi } from 'vitest';
import { composeLandmarks, createSigner, generateSecretKeyHex } from 'tabtown-core';
import { createChunkedNavGrid, type NavObstacle } from '../packages/core/src/agent/pathfinding';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { NAV_CHUNK_CACHE_CAP, isClear, markChunkObstaclesDirty, residentNavChunkCount } from '../src/world/route';
import { setLiveColliderProvider } from '../src/world/layout';

// Count composeLandmarks invocations from the daemon (it imports tabtown-core, which is spied here).
vi.mock('tabtown-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('tabtown-core')>();
  return { ...actual, composeLandmarks: vi.fn(actual.composeLandmarks) };
});

const CHUNK = 64;

const lcg = (seed: number) => {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

const fnv = (text: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
};

afterEach(() => {
  setLiveColliderProvider(() => ({ skipFootprints: [], extras: [] }));
  markChunkObstaclesDirty();
});

describe('P3.2 MinHeap A* (pathfinding.ts)', () => {
  test('heap open-list returns the same result as the previous linear-scan A* on 200 seeded grids', () => {
    // Fingerprint of JSON results recorded from the pre-heap linear-scan implementation (same inputs).
    const outputs: string[] = [];
    for (let seed = 1; seed <= 200; seed += 1) {
      const rnd = lcg(seed);
      const obstacles = Array.from({ length: 6 + Math.floor(rnd() * 20) }, (_, i) => ({
        id: `o${i}`,
        x: (rnd() * 2 - 1) * 45,
        z: (rnd() * 2 - 1) * 45,
        collider: rnd() < 0.5
          ? { solid: true as const, shape: 'circle' as const, radius: 0.5 + rnd() * 2.5, height: 2 }
          : { solid: true as const, shape: 'obb' as const, halfW: 0.5 + rnd() * 3, halfD: 0.5 + rnd() * 3, height: 2, rot: rnd() * 3 },
        destructible: rnd() < 0.3,
        ...(rnd() < 0.2 ? { ownerId: 'x'.repeat(4) } : {}),
      }));
      const from = { x: (rnd() * 2 - 1) * 30, z: (rnd() * 2 - 1) * 30 };
      const to = { x: (rnd() * 2 - 1) * 30, z: (rnd() * 2 - 1) * 30 };
      const grid = createChunkedNavGrid({ actorRadius: 0.45 });
      for (const o of obstacles) grid.upsertObstacle(o as NavObstacle);
      outputs.push(JSON.stringify(grid.findPath(from, to, { actorPeerId: 'peer', maxExpanded: 4000 })));
    }
    expect(fnv(outputs.join('\n'))).toBe('bed5eeda');
  });

  test('a path around a wall that sits on a chunk boundary never crosses the wall', () => {
    // Wall spans z in [-8, 8] at x = 32, i.e. exactly on the 0_0 / 1_0 chunk seam; it is owned by chunk 1_0.
    const wall: NavObstacle = {
      id: 'seam_wall', x: 32, z: 0, destructible: false,
      collider: { solid: true, shape: 'obb', halfW: 0.5, halfD: 8, height: 2.4, rot: 0 },
    };
    const inWall = (x: number, z: number) => Math.abs(x - 32) < 0.5 + 0.35 && Math.abs(z) < 8 + 0.35;

    const synced = createChunkedNavGrid();
    synced.setChunkObstacles('1_0', [wall]); // mirrors daemon syncNavObstacles covering both chunks
    synced.setChunkObstacles('0_0', []);
    const res = synced.findPath({ x: 5, z: 0 }, { x: 60, z: 0 }, { actorPeerId: 'p' });
    expect(res.status).toBe('ok');
    if (res.status !== 'ok') return;

    const points = [{ x: 5, z: 0 }, ...res.path];
    let crossings = 0;
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.1));
      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        if (inWall(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) crossings += 1;
      }
    }
    expect(crossings).toBe(0);

    // Control: without the neighbouring chunk's obstacles the straight route clips the wall.
    const unsynced = createChunkedNavGrid();
    const naive = unsynced.findPath({ x: 5, z: 0 }, { x: 60, z: 0 }, { actorPeerId: 'p' });
    expect(naive.status).toBe('ok');
    if (naive.status !== 'ok') return;
    expect(naive.path.some((p) => inWall(p.x, p.z))).toBe(true);
  });
});

describe('P3.4 route.ts obstacle revisions and LRU cap', () => {
  test('resident nav chunks never exceed the LRU cap of 32 and evicted chunks still answer correctly', () => {
    expect(NAV_CHUNK_CACHE_CAP).toBe(32);
    const probes: Array<[number, number]> = [];
    for (let cx = -6; cx <= 6; cx += 1) for (let cz = -1; cz <= 3; cz += 1) probes.push([cx, cz]); // 65 chunks
    const first = probes.map(([cx, cz]) => isClear(cx * CHUNK, cz * CHUNK));
    expect(residentNavChunkCount()).toBeLessThanOrEqual(NAV_CHUNK_CACHE_CAP);
    expect(residentNavChunkCount()).toBeGreaterThan(0);
    // Re-touch the earliest (evicted) probes: results are rebuilt identically.
    const again = probes.slice(0, 10).map(([cx, cz]) => isClear(cx * CHUNK, cz * CHUNK));
    expect(again).toEqual(first.slice(0, 10));
    expect(residentNavChunkCount()).toBeLessThanOrEqual(NAV_CHUNK_CACHE_CAP);
  });

  test('a chunk is only rebuilt after its obstacleRevision is bumped', () => {
    // A live collider inside chunk 3_3 (centre 192,192) appears only through the live provider.
    const target = { x: 200, z: 200 };
    expect(isClear(target.x, target.z)).toBe(true);
    let blocked = true;
    setLiveColliderProvider((chunk) => ({
      skipFootprints: [],
      extras: blocked && chunk === '3_3' ? [{ type: 'circle', x: target.x, z: target.z, r: 1.5, id: 'probe_pillar' }] : [],
    }));
    // Without a revision bump the cached chunk keeps answering from its last build.
    expect(isClear(target.x, target.z)).toBe(true);
    markChunkObstaclesDirty('3_3');
    expect(isClear(target.x, target.z)).toBe(false);
    // Removing the collider stays invisible until the chunk is marked dirty again.
    blocked = false;
    expect(isClear(target.x, target.z)).toBe(false);
    markChunkObstaclesDirty('3_3');
    expect(isClear(target.x, target.z)).toBe(true);
  });
});

describe('P3.3 daemon landmark cache', () => {
  test('composed landmarks are recomputed only when the landmark revision changes', async () => {
    const bus = createLoopbackBus();
    const secret = generateSecretKeyHex();
    const peer = createSigner(secret).peerId;
    const citizen = await createDaemonCitizen({
      secretKeyHex: secret, displayName: 'cache', chunks: ['0_0'], storage: createMemoryStorage(),
      transport: bus.connect(peer), nativeStepMs: 0, antiEntropyMs: 0,
    });
    await citizen.start();
    const compose = vi.mocked(composeLandmarks);
    try {
      citizen.readResource('town://landmarks'); // warm: first composition
      const warm = compose.mock.calls.length;
      citizen.readResource('town://landmarks');
      citizen.readResource('town://landmarks');
      expect(compose.mock.calls.length).toBe(warm);

      const built = await citizen.callTool('create_artifact', {
        name: '缓存亭', catalogId: 'party_table', parentKind: 'chunk_ground', parentId: '0_0',
        pos: { x: -20, y: 0, z: 4 }, stateText: 'cache probe', accessRule: 'public',
      });
      expect(built.ok).toBe(true);
      citizen.readResource('town://landmarks');
      const afterWrite = compose.mock.calls.length;
      expect(afterWrite).toBeGreaterThan(warm);
      citizen.readResource('town://landmarks');
      expect(compose.mock.calls.length).toBe(afterWrite);
    } finally {
      await citizen.stop();
    }
  });
});
