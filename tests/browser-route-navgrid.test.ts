import { afterEach, describe, expect, test } from 'vitest';
import {
  browserNavGrid,
  findRoute,
  findRouteResult,
  isClear,
  isOpenPath,
  markChunkObstaclesDirty,
  syncBrowserNavGrid,
} from '../src/world/route';
import { PLOT_SIZE, layoutOf, plotOf, setLiveColliderProvider, setPlotWalls } from '../src/world/layout';
import { chunkCenter } from '../src/types/world';

const PEER_A = 'a'.repeat(64);
const PEER_B = 'b'.repeat(64);
const resetLive = () => setLiveColliderProvider(() => ({ skipFootprints: [], extras: [] }));

afterEach(() => {
  resetLive();
  setPlotWalls('0_0', null);
});

describe('browser route delegated to shared chunked nav grid', () => {
  test('preserves isClear/isOpenPath/findRoute behavior around static house colliders', () => {
    const house = layoutOf('0_0').colliders.find((c) => c.type === 'box')!;
    const from = { x: house.x - house.hx - 1.2, z: house.z };
    const to = { x: house.x + house.hx + 1.2, z: house.z };
    expect(isOpenPath(from, to)).toBe(false);
    const route = findRoute(from, to)!;
    expect(route.length).toBeGreaterThan(1);
    expect(route.at(-1)).toMatchObject(to);
    [from, ...route].reduce((a, b) => { expect(isOpenPath(a, b)).toBe(true); return b; });
    expect(findRoute(from, { x: house.x, z: house.z })).toBeNull();
    expect(findRoute({ x: 0, z: 10 }, { x: 0, z: 12 })).toEqual([{ x: 0, z: 12 }]);
    expect(isClear(0, 0)).toBe(false);
    expect(isClear(0, 12)).toBe(true);
    expect(isClear(1_000_000, 0)).toBe(false);
    // Shared grid exposes cost queries after syncing the same live colliders.
    syncBrowserNavGrid('0_0');
    expect(browserNavGrid.costAt(0.5, 0.5)).toBe(Infinity);
    // Chunk-border refresh paths and cross-chunk straight-line sampling.
    expect(typeof isClear(31.8, 31.8)).toBe('boolean');
    expect(isOpenPath({ x: 31, z: 8 }, { x: 35, z: 8 })).toBe(true);
  });

  test('feeds live SemanticArtifact colliders and surfaces structured blocked blocker details', () => {
    const from = { x: 0, z: 8 };
    const target = { x: 0, z: 12 };
    setLiveColliderProvider((chunk) => chunk === '0_0' ? {
      skipFootprints: [],
      extras: [{ type: 'box', x: 0, z: 12, hx: 1, hz: 1, id: 'dyn_wall', ownerId: PEER_B, destructible: true, kind: 'wall' }],
    } : { skipFootprints: [], extras: [] });
    markChunkObstaclesDirty('0_0');
    expect(isClear(target.x, target.z)).toBe(false);
    expect(isOpenPath({ x: -3, z: 12 }, { x: 3, z: 12 })).toBe(false);

    const blocked = findRouteResult(from, target, { actorPeerId: PEER_A });
    expect(blocked.status).toBe('blocked');
    if (blocked.status === 'blocked') {
      expect(blocked.reason).toBe('no_path');
      expect(blocked.blocker).toMatchObject({
        id: 'dyn_wall', owner_id: PEER_B, destructible: true, pos: { x: 0, y: 0, z: 12 },
      });
      expect(blocked.options).toEqual(expect.arrayContaining(['reroute', 'negotiate', 'break_obstacle', 'pick_other_target']));
      syncBrowserNavGrid('0_0');
    }

    // Own destructible obstacle: no negotiation option.
    const own = findRouteResult(from, target, { actorPeerId: PEER_B });
    expect(own.status).toBe('blocked');
    if (own.status === 'blocked') {
      expect(own.options).not.toContain('negotiate');
      expect(own.options).toContain('break_obstacle');
    }

    // Explicit ignoreIds lets a caller step onto its own target artifact footprint.
    const ignored = findRouteResult(from, target, { actorPeerId: PEER_A, ignoreIds: new Set(['dyn_wall']) });
    expect(ignored.status).toBe('ok');

    // Detour around the obstacle when the destination lies beyond it (indestructible for pure routing).
    setLiveColliderProvider((chunk) => chunk === '0_0' ? {
      skipFootprints: [],
      extras: [{ type: 'box', x: 0, z: 12, hx: 1, hz: 1, id: 'dyn_wall', ownerId: PEER_B, destructible: false, kind: 'wall' }],
    } : { skipFootprints: [], extras: [] });
    markChunkObstaclesDirty('0_0');
    const detour = findRoute({ x: 0, z: 8 }, { x: 0, z: 16 });
    expect(detour).not.toBeNull();
    [from, ...(detour ?? [])].reduce((a, b) => { expect(isOpenPath(a, b)).toBe(true); return b; });
  });

  test('reports target_unreachable and cost_exceeded through structured results', () => {
    const far = findRouteResult({ x: 0, z: 8 }, { x: 10_000, z: 0 });
    expect(far).toMatchObject({ status: 'blocked', reason: 'target_unreachable', blocker: null });
    if (far.status === 'blocked') expect(far.options).toContain('pick_other_target');
    const house = layoutOf('0_0').colliders.find((c) => c.type === 'box')!;
    const from = { x: house.x - house.hx - 1.2, z: house.z };
    const to = { x: house.x + house.hx + 1.2, z: house.z };
    const expensive = findRouteResult(from, to, { maxCost: 1 });
    expect(expensive.status).toBe('blocked');
    if (expensive.status === 'blocked') expect(expensive.reason).toBe('cost_exceeded');
  });

  test('voxel wall columns from live plots block clearance and clear again when removed', () => {
    setPlotWalls('0_0', null);
    const center = chunkCenter('0_0');
    const plot = plotOf('0_0');
    let spot: { gx: number; gz: number; x: number; z: number } | null = null;
    for (let gx = 0; gx < PLOT_SIZE && !spot; gx += 1) {
      for (let gz = 0; gz < PLOT_SIZE && !spot; gz += 1) {
        const x = center.x + plot.x + gx + 0.5;
        const z = center.z + plot.z + gz + 0.5;
        if (isClear(x, z)) spot = { gx, gz, x, z };
      }
    }
    expect(spot).not.toBeNull();
    const cells = new Uint8Array(PLOT_SIZE * PLOT_SIZE * 16);
    const layer = PLOT_SIZE * PLOT_SIZE;
    for (let y = 0; y < 3; y += 1) cells[y * layer + spot!.gz * PLOT_SIZE + spot!.gx] = 1;
    setPlotWalls('0_0', cells);
    markChunkObstaclesDirty('0_0');
    expect(isClear(spot!.x, spot!.z)).toBe(false);
    setPlotWalls('0_0', null);
    markChunkObstaclesDirty('0_0');
    expect(isClear(spot!.x, spot!.z)).toBe(true);
  });
});
