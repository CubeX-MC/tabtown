import { afterEach, describe, expect, test } from 'vitest';
import { chunkCenter } from '../packages/core/src/protocol/world';
import type { ChunkKey, Vec3 } from '../packages/core/src/protocol/types';
import { layoutOf, type Collider } from '../packages/core/src/seeds/layout';
import { naturalWonderLandmarks } from '../packages/core/src/seeds/naturalLandmarks';
import type { SemanticArtifact } from '../packages/core/src/protocol/v2_1';
import { seedFootprintOf, seedLayoutOverrides, staticNavObstacles, wonderApproachRadiusM } from '../packages/core/src/seeds/staticObstacles';
import { generateAllSeedArtifacts } from '../packages/core/src/seeds/worldSeeds';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { findRouteResult } from '../src/world/route';

const stops: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (stops.length) await stops.pop()!().catch(() => {});
});

const startDaemon = async (chunk: ChunkKey, pos: Vec3) => {
  const storage = createMemoryStorage();
  await storage.set('state:citizen', { chunkKey: chunk, pos, lastSavedAt: 0 });
  const daemon = await createDaemonCitizen({
    displayName: 'Walker', chunks: [chunk], storage, transport: createLoopbackBus().connect('walker'),
    nativeStepMs: 0, antiEntropyMs: 0,
  });
  await daemon.start();
  stops.push(() => daemon.stop());
  return daemon;
};

interface GotoData { status: string; blocker?: { id: string } | null; path?: Vec3[] }
const goto = async (chunk: ChunkKey, from: Vec3, to: { x: number; z: number }) => {
  const daemon = await startDaemon(chunk, from);
  const res = await daemon.callTool('goto', { x: to.x, z: to.z });
  return { ok: res.ok, data: res.data as GotoData };
};

/** World position of a static collider, plus an open start point a few metres off the chunk's road. */
const worldOf = (chunk: ChunkKey, c: { x: number; z: number }) => {
  const center = chunkCenter(chunk);
  return { x: center.x + c.x, y: 0, z: center.z + c.z };
};
const roadside = (chunk: ChunkKey, c: { x: number; z: number }) => worldOf(chunk, { x: 0, z: c.z });

const VEGETATION = new Set(['tree', 'pine', 'birch', 'acacia', 'palm', 'cactus', 'mushroom', 'crystal', 'deadtree']);
const staticColliderOf = (chunk: ChunkKey, isWanted: (kind: string) => boolean): Collider => {
  const { items, colliders } = layoutOf(chunk);
  const item = items.find((it) => isWanted(it.kind))!;
  return colliders.find((c) => c.x === item.x && c.z === item.z)!;
};

const expectSameBlocker = async (chunk: ChunkKey, from: Vec3, to: Vec3) => {
  const browser = findRouteResult(from, to);
  const daemon = await goto(chunk, from, to);
  expect(browser.status).toBe('blocked');
  expect(daemon.ok).toBe(false);
  // Each peer may name a different first obstacle along the way; both must be static layout.
  expect(browser.status === 'blocked' && browser.blocker?.id).toContain(`static_${chunk}_`);
  expect(daemon.data.blocker?.id).toContain(`static_${chunk}_`);
};

describe('daemon nav sees the same static layout as the browser', () => {
  test.each(['0_0', '1_0', '-2_3'] as const)('vegetation in %s blocks both peers', async (chunk) => {
    const tree = staticColliderOf(chunk, (kind) => VEGETATION.has(kind));
    await expectSameBlocker(chunk, roadside(chunk, tree), worldOf(chunk, tree));
  });

  test.each(['0_0', '1_0', '-2_3'] as const)('rocks in %s block both peers', async (chunk) => {
    const rock = staticColliderOf(chunk, (kind) => kind === 'rock');
    await expectSameBlocker(chunk, roadside(chunk, rock), worldOf(chunk, rock));
  });

  test('house walls block both peers but the floor behind the door is reachable', async () => {
    const chunk: ChunkKey = '1_0';
    const house = layoutOf(chunk).items.find((it) => it.kind === 'house')!;
    const inside = worldOf(chunk, house);
    const front = { x: inside.x + Math.sin(house.rotY) * 7, y: 0, z: inside.z + Math.cos(house.rotY) * 7 };
    expect(findRouteResult(front, inside).status).toBe('ok');
    expect((await goto(chunk, front, inside)).ok).toBe(true);
  });

  test('a house side wall blocks both peers', async () => {
    const chunk: ChunkKey = '1_0';
    const house = layoutOf(chunk).items.find((it) => it.kind === 'house')!;
    const side = house.rotY + Math.PI / 2;
    const reach = house.size[0] / 2 - 0.13;
    const wall = worldOf(chunk, { x: house.x + Math.sin(side) * reach, z: house.z + Math.cos(side) * reach });
    await expectSameBlocker(chunk, roadside(chunk, house), wall);
  });

  test('a seed fountain is counted once, as its breakable artifact rather than a static wall', async () => {
    const fountain = await goto('0_0', { x: 0, y: 0, z: 10 }, { x: 0, z: 0 });
    expect(fountain.ok).toBe(true);
  });

  const solidWonderChunk = (): ChunkKey => {
    for (let cx = 1; cx <= 12; cx += 1) {
      for (let cz = 1; cz <= 12; cz += 1) {
        const kind = layoutOf(`${cx}_${cz}`).wonder?.kind;
        if (kind === 'pond' || kind === 'spire') return `${cx}_${cz}`;
      }
    }
    throw new Error('no solid wonder');
  };

  test('a solid natural wonder blocks both peers, and goto by landmark id stops at its edge', async () => {
    const chunk = solidWonderChunk();
    const wonder = layoutOf(chunk).wonder!;
    const center = worldOf(chunk, wonder);
    const from = roadside(chunk, wonder);
    await expectSameBlocker(chunk, from, center);

    const daemon = await startDaemon(chunk, from);
    const res = await daemon.callTool('goto', { target: naturalWonderLandmarks(chunk)[0]!.id });
    expect(res.ok).toBe(true);
    const dest = (res.data as GotoData).path!.at(-1)!;
    const solid = layoutOf(chunk).colliders.find((c) => c.x === wonder.x && c.z === wonder.z)!;
    expect(Math.hypot(dest.x - center.x, dest.z - center.z)).toBeGreaterThan(solid.type === 'circle' ? solid.r : 0);
  });
});

describe('seed layout overrides', () => {
  const chunk: ChunkKey = '1_0';
  const building = () => generateAllSeedArtifacts(chunk).find((a) => a.artifactId.startsWith('bldg_') && a.buildingKind)!;

  test('an untouched seed building collides as static walls only', () => {
    const b = building();
    const { wallIds, skip } = seedLayoutOverrides(chunk, [b]);
    expect([...wallIds]).toEqual([b.artifactId]);
    expect(skip).toEqual([]);
    expect(staticNavObstacles(chunk, skip)).toHaveLength(layoutOf(chunk).colliders.length);
  });

  test.each([
    ['moved', (b: SemanticArtifact) => ({ ...b, pos: { ...b.pos!, x: b.pos!.x + 3 } })],
    ['turned', (b: SemanticArtifact) => ({ ...b, rot: (b.rot ?? 0) + 1 })],
    ['dismantled', (b: SemanticArtifact) => ({ ...b, dismantled: true })],
  ] as const)('a %s seed building leaves no ghost walls behind', (_, change) => {
    const { wallIds, skip } = seedLayoutOverrides(chunk, [change(building())]);
    expect(wallIds.size).toBe(0);
    expect(skip).toHaveLength(1);
    expect(staticNavObstacles(chunk, skip).length).toBeLessThan(layoutOf(chunk).colliders.length);
  });

  test('footprints belong to their own chunk', () => {
    expect(seedFootprintOf(building().artifactId, '2_0')).toBeNull();
    expect(seedFootprintOf('world_1_0_lamp_1', '2_0')).toBeNull();
    expect(wonderApproachRadiusM(chunk, 'nothing')).toBe(0);
  });
});
