import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import { base64ToBytes, decodeSubchunkOverrides, resourceNodesForChunk, voxelIndexKey } from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';

describe('v2.5 Phase C: daemon WebRTC voxel sync, brush conservation, budget caps & deictic naming', () => {
  test('enforces item conservation, brush caps, budget limits, spills drops on break, and syncs yVoxelSubchunks & yPlaceNames', async () => {
    const sent: Array<{ payload: Record<string, unknown> }> = [];
    const daemon = await createDaemonCitizen({
      displayName: 'MasonBot',
      chunks: ['0_0'],
      nativeStepMs: 0,
      budget: { maxHourlyVoxelsPlaced: 60, maxHourlyVoxelsBroken: 20 },
      storage: createMemoryStorage(),
      transport: {
        kind: 'node-datachannel',
        start: async () => {},
        stop: async () => {},
        setChunks: () => {},
        send: (_to, env) => sent.push(env as never),
        broadcast: (env) => sent.push(env as never),
        onMessage: () => () => {},
        peers: () => ['a'.repeat(64)],
      },
    });
    await daemon.start();

    // Without timber in backpack, voxel_place must fail (100% item conservation)
    const noItem = await daemon.callTool('voxel_place', { x: 20, y: 0, z: 20, mat: 1 });
    expect(noItem.ok).toBe(false);
    expect(noItem.error).toBe('insufficient_item:timber');

    // Brush cap check on voxel_carve (> 16)
    const tooManyCarve = await daemon.callTool('voxel_carve', {
      coords: Array.from({ length: 18 }, (_, i) => ({ x: i, y: 0, z: 0 })),
    });
    expect(tooManyCarve.ok).toBe(false);
    expect(tooManyCarve.error).toBe('carve_cap_exceeded');

    // Gather timber from a real biome resource node
    const timberNode = resourceNodesForChunk('0_0').find((n) => n.itemId === 'timber')!;
    await daemon.callTool('move_to', { x: timberNode.pos.x, z: timberNode.pos.z });
    expect((await daemon.callTool('gather_resource', { nodeId: timberNode.nodeId })).ok).toBe(true);

    // Build a 1-voxel timber plank near the daemon's seed depot and break it -> conserved item drops
    const placed = await daemon.callTool('voxel_place', { x: 35, y: 0, z: 35, mat: 1 });
    expect(placed.ok).toBe(true);
    expect((placed.data as { placed: number }).placed).toBe(1);

    // Move right beside (35,0,35) -> world (3.5, 0, 3.5) and break it
    await daemon.callTool('move_to', { x: 3.5, z: 3.5 });
    const brk = await daemon.callTool('voxel_break', { x: 35, y: 0, z: 35 });
    expect(brk.ok).toBe(true);
    expect((brk.data as { dropped: unknown[] }).dropped).toHaveLength(1);

    // Deictic naming stores in yPlaceNames and reflects in town://spatial-context nearbyClusters
    const spatial = daemon.readResource('town://spatial-context') as { nearbyClusters: Array<{ clusterId: string }> };
    expect(spatial.nearbyClusters.length).toBeGreaterThanOrEqual(1);
    const cid = spatial.nearbyClusters[0]!.clusterId;
    const named = await daemon.callTool('name_place', { clusterId: cid, label: '<think>secret</think>East Commons' });
    expect(named.ok).toBe(true);
    const spatialAfter = daemon.readResource('town://spatial-context') as {
      nearbyClusters: Array<{ clusterId: string; subjectiveNames: Array<{ label: string }> }>;
    };
    const match = spatialAfter.nearbyClusters.find((c) => c.clusterId === cid);
    expect(match?.subjectiveNames[0]?.label).toBe('East Commons');

    // Budget gate rejects exceeding hourly voxels placed cap
    const overBudget = await daemon.callTool('voxel_fill', { x0: 10, y0: 0, z0: 10, x1: 17, y1: 0, z1: 17, mat: 1 });
    expect(overBudget.ok).toBe(false);
    expect(overBudget.error).toBe('budget_exceeded:maxHourlyVoxelsPlaced');

    // Regression check: voxel_carve on seed shelter wall must persist mat=0 in yVoxelSubchunks
    // (must not be wiped by dropGroundItem's Y.Doc update firing refreshChunkDocView)
    const carveSeed = await daemon.callTool('voxel_carve', { coords: [{ x: 42, y: 0, z: 25 }, { x: 42, y: 1, z: 25 }] });
    expect(carveSeed.ok).toBe(true);

    // Verify Yjs sub-chunk update frame emitted cleanly
    const crdtUpdates = sent.filter((e) => e.payload.type === 'crdt_update');
    expect(crdtUpdates.length).toBeGreaterThanOrEqual(1);
    const mirror = new Y.Doc();
    for (const u of crdtUpdates) {
      if (typeof u.payload.update === 'string') Y.applyUpdate(mirror, base64ToBytes(u.payload.update));
    }
    expect(mirror.getMap('yPlaceNames').size).toBeGreaterThanOrEqual(1);
    const subBytes = mirror.getMap<Uint8Array>('yVoxelSubchunks').get('2_1');
    expect(subBytes).toBeInstanceOf(Uint8Array);
    const decoded = decodeSubchunkOverrides(subBytes!);
    expect(decoded.some((e) => e.lx === 10 && e.y === 0 && e.lz === 9 && e.mat === 0)).toBe(true);
    expect(decoded.some((e) => e.lx === 10 && e.y === 1 && e.lz === 9 && e.mat === 0)).toBe(true);
    expect(voxelIndexKey(35, 0, 35)).toBeGreaterThan(0);
    mirror.destroy();
    await daemon.stop();
  });
});
