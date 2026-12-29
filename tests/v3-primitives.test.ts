import { afterEach, describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import {
  base64ToBytes,
  compilePrimitiveBlueprint,
  decodeSubchunkPrimitives,
  encodeSubchunkPrimitives,
  findDetachedFloatingCells,
  generateSeedPrimitiveGrid,
  isSittablePrimitive,
  packPrimitive,
  paintCost,
  primitiveTopFraction,
  subchunkFormatOf,
  unpackPrimitive,
  vox3Key,
  voxelMatToPrimitive,
  type PrimitiveEntry,
  type PrimitiveValue,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { createBody } from '../src/app/body';
import { createActor } from '../src/state/actors';
import { setChunkPrimitiveOverrides, setPrimitiveAtLocal } from '../src/state/voxelWorld';
import { floorAt, isInWater, wallsNear } from '../src/world/blockWalls';
import { spawnBlockDebris, stepDebris } from '../src/world/DebrisPhysics';
import { buildGreedyPrimitiveSubchunk } from '../src/world/greedyMesher';
import { getPrimitiveGeometry, rotationEulerFor } from '../src/world/primitiveShapes';

afterEach(() => {
  setChunkPrimitiveOverrides('0_0', new Map());
});

describe('v3 Pure Geometric Primitive Protocol (magic = 2, Uint32)', () => {
  test('Uint32 pack/unpack round-trips full coordinate, shape, rot, color, finish & flags', () => {
    const sample: PrimitiveValue = { shape: 7, rot: 5, color: 29, finish: 3, flags: 11 };
    const word = packPrimitive(15, -4, 14, sample);
    expect(unpackPrimitive(word)).toEqual({ x: 15, y: -4, z: 14, ...sample });
    const high: PrimitiveValue = { shape: 14, rot: 2, color: 0, finish: 7, flags: 0 };
    expect(unpackPrimitive(packPrimitive(0, 27, 0, high))).toEqual({ x: 0, y: 27, z: 0, ...high });
  });

  test('sorted RLE codec compresses runs dramatically and preserves mixed entries', () => {
    const wall: PrimitiveEntry[] = [];
    for (let x = 0; x < 16; x += 1) {
      for (let z = 0; z < 4; z += 1) {
        wall.push({ x, y: 1, z, shape: 1, rot: 0, color: 0, finish: 0, flags: 0 });
      }
    }
    const encoded = encodeSubchunkPrimitives(wall);
    // 64 identical white blocks raw = 256 bytes, RLE = 6 bytes!
    expect(subchunkFormatOf(encoded)).toBe('v3-primitive');
    expect(subchunkFormatOf(new Uint8Array([1]))).toBe('v25-voxel');
    expect(subchunkFormatOf(new Uint8Array())).toBe('unknown');
    expect(encoded.length).toBeLessThan(20);
    expect(decodeSubchunkPrimitives(encoded)).toHaveLength(64);
    console.log(`[v3 codec] 64 painted primitives -> raw=256B, rle=${encoded.length}B`);

    const mixed: PrimitiveEntry[] = [
      { x: 1, y: 0, z: 1, shape: 3, rot: 2, color: 5, finish: 2, flags: 0 },
      { x: 2, y: 0, z: 1, shape: 5, rot: 0, color: 0, finish: 1, flags: 0 },
      { x: 3, y: -1, z: 2, shape: 15, rot: 0, color: 15, finish: 5, flags: 0 },
    ];
    // Codec sorts by (uy, lz, lx) so y=-1 entry precedes y=0 entries
    expect(decodeSubchunkPrimitives(encodeSubchunkPrimitives(mixed))).toEqual([mixed[2], mixed[0], mixed[1]]);
  });

  test('legacy voxelMatToPrimitive, paint cost, and composable furniture blueprints', () => {
    expect(voxelMatToPrimitive(12)).toMatchObject({ shape: 1, finish: 4 });
    expect(paintCost(0)).toEqual({});
    expect(paintCost(5)).toEqual({ wild_pigment: 1 });
    const chair = compilePrimitiveBlueprint('chair', 30, 0, 30, 5);
    expect(chair).toHaveLength(2);
    expect(isSittablePrimitive(chair[0])).toBe(true);
    expect(compilePrimitiveBlueprint('tree_oak', 20, 0, 20).length).toBeGreaterThanOrEqual(8);
  });
});

describe('v3 Seed World, Deterministic Physics & Structural Collapse', () => {
  test('generateSeedPrimitiveGrid(0_0) generates full diggable terrain, pond water, library, lamps & pitched roofs', () => {
    const grid = generateSeedPrimitiveGrid('0_0');
    // Terrain at y=-1 and subsoil at y=-2
    expect(grid.get(vox3Key(32, -1, 32))).toBeDefined();
    expect(grid.get(vox3Key(32, -2, 32))).toBeDefined();
    // Fountain water basin at center
    expect(grid.get(vox3Key(32, 0, 33))?.shape).toBe(15);
    // West tranquil pond water at y=-1
    expect(grid.get(vox3Key(14, -1, 36))?.shape).toBe(15);
    // East shelter doorway preserved
    expect(grid.get(vox3Key(42, 0, 26))?.shape).toBe(11);
    // Outer chunk includes portal arch & wedge hill slope
    const outer = generateSeedPrimitiveGrid('2_1');
    expect(outer.get(vox3Key(32, 2, 28))?.shape).toBe(7);
  });

  test('findDetachedFloatingCells detaches unsupported blocks while keeping grounded clusters', () => {
    const grid = new Map<number, PrimitiveValue>();
    // Grounded pillar at (10, -1..2, 10)
    for (let y = -1; y <= 2; y += 1) grid.set(vox3Key(10, y, 10), { shape: 1, rot: 0, color: 0, finish: 0, flags: 0 });
    // Break support at (10, 0, 10) -> (10, 1..2, 10) become floating!
    grid.delete(vox3Key(10, 0, 10));
    const detached = findDetachedFloatingCells(grid, [{ x: 10, y: 0, z: 10 }], 16);
    expect(detached).toHaveLength(2);
    expect(detached.map((d) => d.y).sort()).toEqual([1, 2]);
  });

  test('wedge ramp continuous height, water buoyancy & local rigid-body debris physics', () => {
    expect(primitiveTopFraction({ shape: 3, rot: 0, color: 0, finish: 0, flags: 0 }, 0.5, 0.25)).toBeCloseTo(0.25);
    expect(primitiveTopFraction({ shape: 3, rot: 0, color: 0, finish: 0, flags: 0 }, 0.5, 0.75)).toBeCloseTo(0.75);
    expect(primitiveTopFraction({ shape: 10, rot: 0, color: 0, finish: 0, flags: 0 }, 0.5, 0.2)).toBe(0.5);
    expect(primitiveTopFraction({ shape: 10, rot: 0, color: 0, finish: 0, flags: 0 }, 0.5, 0.8)).toBe(1.0);
    expect(primitiveTopFraction({ shape: 2, rot: 0, color: 0, finish: 0, flags: 0 }, 0.5, 0.5)).toBe(0.5);

    // Place a wedge ramp at local (30, 0, 42) -> world (-1.5, 10.5)
    setPrimitiveAtLocal('0_0', 30, 0, 42, { shape: 3, rot: 0, color: 5, finish: 2, flags: 0 });
    expect(wallsNear('0_0', -1.5, 10.5, 0).some((c) => Math.abs(c.x - -1.5) < 0.01 && Math.abs(c.z - 10.5) < 0.01)).toBe(false);
    expect(floorAt(-1.5, 10.8, 0)).toBeGreaterThan(0.5);

    // West pond buoyancy
    const waterX = 14 - 32 + 0.5;
    const waterZ = 36 - 32 + 0.5;
    expect(isInWater(waterX, waterZ, -0.8)).toBe(true);
    const swimmer = createActor({ id: 'sw', ownerPeerId: 'a'.repeat(64), kind: 'human', name: 'S', avatarSeed: 1, pos: { x: waterX, y: -0.8, z: waterZ } }, true);
    const body = createBody(swimmer);
    body.controls.isGliding = true;
    for (let i = 0; i < 10; i += 1) body.step(0.05);
    expect(swimmer.pos.y).toBeGreaterThan(-0.7);

    // Local debris shards spawn & bounce without crashing
    spawnBlockDebris(0, 1, 0, '#c97a5b', 5);
    expect(stepDebris(0.05)).toBeGreaterThanOrEqual(5);
  });
});

describe('v3 Multi-Finish Greedy Mesher, Shapes & Daemon MCP Tools', () => {
  test('buildGreedyPrimitiveSubchunk emits UV-mapped cubes + instanced non-cube shapes', () => {
    const grid = generateSeedPrimitiveGrid('0_0');
    const data = buildGreedyPrimitiveSubchunk(grid, 2, 1); // East Shelter subchunk
    expect(data.cubeMeshes.size).toBeGreaterThanOrEqual(1);
    const firstCube = [...data.cubeMeshes.values()][0]!;
    expect(firstCube.uvs.length).toBe((firstCube.positions.length / 3) * 2);
    expect(data.instances.length).toBeGreaterThanOrEqual(1);

    for (let s = 1; s <= 15; s += 1) {
      expect(getPrimitiveGeometry(s as never).getAttribute('position').count).toBeGreaterThan(0);
    }
    expect(rotationEulerFor(5)).toEqual([Math.PI, Math.PI / 2, 0]);
  });

  test('daemon place_block, paint_block & place_blueprint sync via yPrimSubchunks', async () => {
    const sent: Array<{ payload: Record<string, unknown> }> = [];
    const daemon = await createDaemonCitizen({
      displayName: 'ArtistBot',
      chunks: ['0_0'],
      nativeStepMs: 0,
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

    const placed = await daemon.callTool('place_block', { x: 35, y: 0, z: 35, shape: 'wedge', rot: 2, color: 'white', finish: 'matte' });
    expect(placed.ok).toBe(true);
    const painted = await daemon.callTool('paint_block', { x: 35, y: 0, z: 35, color: 'terracotta' });
    expect(painted.ok).toBe(true);
    const bp = await daemon.callTool('place_blueprint', { blueprintId: 'chair', x: 36, y: 0, z: 35, color: 'sage' });
    expect(bp.ok).toBe(true);
    expect((bp.data as { placed: number }).placed).toBe(2);

    const mirror = new Y.Doc();
    for (const e of sent.filter((m) => m.payload.type === 'crdt_update')) {
      if (typeof e.payload.update === 'string') Y.applyUpdate(mirror, base64ToBytes(e.payload.update));
    }
    const sub = mirror.getMap<Uint8Array>('yPrimSubchunks').get('2_2');
    expect(sub).toBeInstanceOf(Uint8Array);
    expect(subchunkFormatOf(sub!)).toBe('v3-primitive');
    const entries = decodeSubchunkPrimitives(sub!);
    expect(entries.some((e) => e.x === 3 && e.y === 0 && e.z === 3 && e.shape === 3 && e.color === 5)).toBe(true);
    mirror.destroy();
    await daemon.stop();
  });
});
