import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ChunkKey } from '../packages/core/src/protocol/types';
import type { SemanticArtifact } from '../packages/core/src/protocol/v2_1';
import { createChunkedNavGrid } from '../packages/core/src/agent/pathfinding';
import { resolveArtifactCollider } from '../packages/core/src/protocol/collision';
import { resolveArtifactPhysics } from '../packages/core/src/protocol/physics';
import { resolveInteractionRadius } from '../packages/core/src/protocol/traits';
import { seedLayoutOverrides } from '../packages/core/src/seeds/staticObstacles';
import { generateAllSeedArtifacts } from '../packages/core/src/seeds/worldSeeds';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { createAgentController, type AgentDeps } from '../src/agent/agentController';
import type { FromWorker, ToWorker } from '../src/agent/types';
import { actorIdFor } from '../src/net/validator';
import { actors, createActor } from '../src/state/actors';
import { useTownStore } from '../src/state/useTownStore';
import { createBody } from '../src/app/body';
import { advance, type Walker } from '../src/app/navigate';
import { setLiveColliderProvider, type Collider, type LiveColliderPatch } from '../src/world/layout';
import { findRouteResult, isClear, isOpenPath, markChunkObstaclesDirty } from '../src/world/route';

const ME = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const EMPTY: LiveColliderPatch = { skipFootprints: [], extras: [] };
interface Spot { x: number; z: number }

const seedsOf = (chunk: ChunkKey) => generateAllSeedArtifacts(chunk, new Set());
const seed = (chunk: ChunkKey, match: (a: SemanticArtifact) => boolean) => seedsOf(chunk).find(match)!;

/** Same colliders the live town feeds to movement and routing, built from the seed artifacts. */
const seedPatch = (chunk: ChunkKey): LiveColliderPatch => {
  const artifacts = seedsOf(chunk);
  const { wallIds, skip } = seedLayoutOverrides(chunk, artifacts);
  const extras = artifacts.flatMap((a): Collider[] => {
    if (!a.pos || a.parentKind !== 'chunk_ground' || wallIds.has(a.artifactId)) return [];
    const col = resolveArtifactCollider(a);
    if (!col.solid || col.shape === 'multi') return [];
    const physics = resolveArtifactPhysics(a);
    const meta = { id: a.artifactId, ownerId: a.creatorPeerId, destructible: Number.isFinite(physics.maxDurability), kind: a.propKind ?? '' };
    return [col.shape === 'circle'
      ? { type: 'circle', x: a.pos.x, z: a.pos.z, r: col.radius, ...meta }
      : { type: 'obb', x: a.pos.x, z: a.pos.z, hx: col.halfW, hz: col.halfD, rot: col.rot, ...meta }];
  });
  return { skipFootprints: skip, extras };
};

const useSeedColliders = () => {
  const cache = new Map<ChunkKey, LiveColliderPatch>();
  setLiveColliderProvider((chunk) => {
    const patch = cache.get(chunk) ?? seedPatch(chunk);
    cache.set(chunk, patch);
    return patch;
  });
  markChunkObstaclesDirty();
};
const useObstacles = (extras: Collider[]) => {
  setLiveColliderProvider((chunk) => (chunk === '0_0' ? { skipFootprints: [], extras } : EMPTY));
  markChunkObstaclesDirty();
};

/** Walk like a resident until within `reach`, given up, or out of time. */
const walk = (from: Spot, to: Spot, reach: number) => {
  const walker: Walker = { actor: { pos: { x: from.x, y: 0, z: from.z }, rotY: 0 } as Walker['actor'], route: [] };
  let why = 'arrived';
  const gap = () => Math.hypot(walker.actor.pos.x - to.x, walker.actor.pos.z - to.z);
  for (let t = 0; t < 90 && gap() > reach; t += 0.05) {
    const isMoving = advance(walker, to, 2.2, 0.05, {
      route: { actorPeerId: ME, goalRadiusM: Math.max(0, reach - 0.4) },
      onBlocked: (b) => { why = `blocked:${b.blocker?.id ?? b.reason}`; },
    });
    if (!isMoving) break;
  }
  return { gap: gap(), why, pos: walker.actor.pos };
};

const around = (center: Spot, radius: number, count: number) => Array.from({ length: count }, (_, k) => ({
  x: center.x + Math.cos((k * 2 * Math.PI) / count) * radius,
  z: center.z + Math.sin((k * 2 * Math.PI) / count) * radius,
})).filter((p) => isClear(p.x, p.z));

beforeEach(useSeedColliders);
afterEach(() => { setLiveColliderProvider(() => EMPTY); markChunkObstaclesDirty(); });

describe('browser residents are not blocked by semantic artifacts', () => {
  test('every solid town object can be reached from every open side', () => {
    const failures = seedsOf('0_0')
      .filter((a) => a.pos && a.parentKind === 'chunk_ground' && !a.buildingKind && resolveArtifactCollider(a).solid)
      .flatMap((a) => {
        const reach = resolveInteractionRadius(a);
        return around(a.pos!, 12, 12).map((from) => ({ id: a.artifactId, ...walk(from, a.pos!, reach) })).filter((r) => r.gap > reach);
      });
    expect(failures.map((f) => `${f.id} ${f.why} ${f.gap.toFixed(2)}`)).toEqual([]);
  }, 60_000);

  test('a route goes around a breakable fence instead of through it', () => {
    for (const fence of seedsOf('0_0').filter((a) => a.propKind === 'fence')) {
      const n = { x: Math.sin(fence.rot ?? 0) * 3, z: Math.cos(fence.rot ?? 0) * 3 };
      const from = { x: fence.pos!.x + n.x, z: fence.pos!.z + n.z };
      const to = { x: fence.pos!.x - n.x, z: fence.pos!.z - n.z };
      expect(walk(from, to, 0.5), fence.artifactId).toMatchObject({ why: 'arrived' });
      const route = findRouteResult(from, to, { actorPeerId: ME });
      expect(route.status).toBe('ok');
      if (route.status === 'ok') [from, ...route.path].reduce((a, b) => { expect(isOpenPath(a, b)).toBe(true); return b; });
    }
  });

  test('a route finds the door of a house approached from behind', () => {
    const failures = (['1_0', '0_1'] as const).flatMap((chunk) => seedsOf(chunk).filter((a) => a.buildingKind).flatMap((house) =>
      around(house.pos!, 9, 8).map((from) => ({ id: house.artifactId, ...walk(from, house.pos!, 2.8) })).filter((r) => r.gap > 2.8)));
    expect(failures.map((f) => `${f.id} ${f.why} ${f.gap.toFixed(2)}`)).toEqual([]);
  }, 60_000);

  test('a target under another object is approached as closely as possible', () => {
    useObstacles([{ type: 'box', x: 0, z: 12, hx: 1, hz: 1, id: 'crate', ownerId: OTHER, destructible: true, kind: 'crate' }]);
    const end = walk({ x: 0, z: 7 }, { x: 0, z: 12.3 }, 0.5);
    expect(end.why).toBe('arrived');
    expect(end.gap).toBeLessThan(2.2);
  });

  test("the player's walk to a solid landmark ends beside it", () => {
    useObstacles([{ type: 'circle', x: 0, z: 12, r: 1.5, id: 'statue', ownerId: OTHER, destructible: true, kind: 'statue' }]);
    const self = createActor({ id: actorIdFor(ME, 'self'), ownerPeerId: ME, kind: 'human', name: 'H', avatarSeed: 1, pos: { x: 0, y: 0, z: 18 } }, true);
    const body = createBody(self);
    body.moveTo({ x: 0, z: 12 }, { route: { goalRadiusM: 0 } });
    for (let i = 0; i < 400; i += 1) body.step(0.05);
    expect(Math.hypot(self.pos.x, self.pos.z - 12)).toBeLessThan(2.4);
    expect(body.step(0.05)).toBe(false);
  });

  test('a sealed-in target is still reported as blocked, naming the blocker', () => {
    const wall = (id: string, x: number, z: number, hx: number, hz: number): Collider => ({ type: 'box', x, z, hx, hz, id, ownerId: OTHER, destructible: true, kind: 'wall' });
    useObstacles([wall('n', 0, 10, 2.5, 0.5), wall('s', 0, 15, 2.5, 0.5), wall('w', -2.5, 12.5, 0.5, 3), wall('e', 2.5, 12.5, 0.5, 3)]);
    const route = findRouteResult({ x: 0, z: 7 }, { x: 0, z: 12.5 }, { actorPeerId: ME, goalRadiusM: 1 });
    expect(route).toMatchObject({ status: 'blocked', blocker: { id: 'n', destructible: true } });
  });
});

describe('resident controller', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); actors.clear(); });

  test('goto onto a solid object ends beside it and reports arrival', () => {
    class FakeWorker {
      static last: FakeWorker;
      posted: ToWorker[] = [];
      onmessage: ((e: { data: FromWorker }) => void) | null = null;
      terminate = vi.fn();
      constructor() { FakeWorker.last = this; }
      postMessage(msg: ToWorker) { this.posted.push(msg); }
    }
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    useObstacles([{ type: 'box', x: 0, z: 12, hx: 1, hz: 1, id: 'crate', ownerId: OTHER, destructible: true, kind: 'crate' }]);
    useTownStore.setState({ engine: { tier: 2, state: 'ready', progress: 1, message: '' }, casting: { role: 'resident', name: '', persona: '', look: null } });
    const self = createActor({ id: actorIdFor(ME, 'self'), ownerPeerId: ME, kind: 'human', name: 'H', avatarSeed: 1, pos: { x: 0, y: 0, z: 6 } }, true);
    actors.set(self.id, self);
    const ctrl = createAgentController({
      peerId: ME, sovereignPeerId: 'c'.repeat(64), self,
      zone: { online: () => 1, isLeading: () => false, clock: { seconds: () => 0, weather: () => 'sunny' } },
      builder: { place: vi.fn(), post: vi.fn(), usedQuota: vi.fn(() => 0), nudge: vi.fn(() => true) },
      keeper: { restoreProp: vi.fn(() => null) }, chunk: () => '0_0', persona: () => 'x', speakAs: vi.fn(),
      onProxyReply: vi.fn(), onProxyFailed: vi.fn(), onSnapshot: vi.fn(), onPostcard: vi.fn(),
      broadcast: vi.fn(), isHidden: () => false, syncActorIds: vi.fn(), onBeat: vi.fn(),
    } as unknown as AgentDeps);
    vi.advanceTimersByTime(6_500);
    const resident = [...actors.values()].find((a) => a.kind === 'agent' && a.isLocal)!;
    resident.pos = { x: 0, y: 0, z: 7 };
    FakeWorker.last.onmessage!({ data: { type: 'actions', agentId: resident.id, actions: [{ type: 'goto', x: 0, z: 12 }] } });
    for (let i = 0; i < 200; i += 1) ctrl.step(0.05, Date.now());
    vi.advanceTimersByTime(1_500);
    const results = JSON.stringify(FakeWorker.last.posted).match(/"lastActionResult":"[^"]*/g) ?? [];
    expect(results.at(-1)).toContain('OK: arrived at (0, 12)');
    expect(Math.hypot(resident.pos.x, resident.pos.z - 12)).toBeLessThan(2.2);
    ctrl.close();
  });
});

describe('daemon is not blocked by semantic artifacts', () => {
  const stops: Array<() => Promise<unknown>> = [];
  afterEach(async () => { while (stops.length) await stops.pop()!(); });
  const startDaemon = async (pos: Spot) => {
    const storage = createMemoryStorage();
    await storage.set('state:citizen', { chunkKey: '0_0', pos: { ...pos, y: 0 }, lastSavedAt: 0 });
    const daemon = await createDaemonCitizen({
      displayName: 'Walker', chunks: ['0_0'], storage, transport: createLoopbackBus().connect('walker'), nativeStepMs: 0, antiEntropyMs: 0,
    });
    await daemon.start();
    stops.push(() => daemon.stop());
    return daemon;
  };

  test('goto stops within the interaction radius of the object', async () => {
    const library = seed('0_0', (a) => a.buildingKind === 'library');
    const daemon = await startDaemon({ x: 0, z: 8 });
    for (const from of around(library.pos!, 14, 8)) {
      await daemon.callTool('move_to', from);
      const res = await daemon.callTool('goto', { target: library.artifactId });
      expect(res.ok).toBe(true);
      const dest = (res.data as { destination: Spot }).destination;
      expect(Math.hypot(dest.x - library.pos!.x, dest.z - library.pos!.z)).toBeLessThanOrEqual(resolveInteractionRadius(library));
    }
  });

  test('an actor standing inside an unbreakable obstacle can walk out', () => {
    const grid = createChunkedNavGrid();
    grid.upsertObstacle({ id: 'rock', x: 5, z: 5, destructible: false, collider: { solid: true, shape: 'circle', radius: 2.5, height: 2 } });
    expect(grid.findPath({ x: 5, z: 5 }, { x: 12, z: 5 }, { escapeStart: true }).status).toBe('ok');
    expect(grid.findPath({ x: 12, z: 5 }, { x: 5, z: 5 }, { escapeStart: true }).status).toBe('blocked');
  });
});
