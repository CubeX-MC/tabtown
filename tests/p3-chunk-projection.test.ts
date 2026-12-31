import { describe, expect, test, vi } from 'vitest';
import { createSigner, generateSecretKeyHex, type ChunkKey, type SemanticArtifact } from '../packages/core/src/index';
import { createYjsWorld, type YjsWorld } from '../src/state/yjsWorld';

/** 统计每次区块投影（composeArtifacts）的调用次数，用于断言“只重算变脏区块”。 */
const probe = vi.hoisted(() => ({ composeCalls: 0 }));
vi.mock('../src/state/artifactSync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/state/artifactSync')>();
  return {
    ...actual,
    composeArtifacts: (...args: Parameters<typeof actual.composeArtifacts>) => {
      probe.composeCalls += 1;
      return actual.composeArtifacts(...args);
    },
  };
});

const owner = createSigner(generateSecretKeyHex());
const OPEN: ChunkKey[] = ['0_0', '1_0', '-1_0', '0_1'];

const artifact = (id: string, x: number, z: number): SemanticArtifact => ({
  artifactId: id,
  name: id,
  propKind: 'party_table',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x, y: 0, z },
  creatorPeerId: owner.peerId,
  holderPeerId: owner.peerId,
  stateText: 'open',
  accessRule: 'public',
  portable: false,
  createdAt: 10,
  lastMutatedAt: 10,
  lastWitnessedAt: 10,
  recentWitnesses: [],
  historyTail: [],
  physics: { massKg: 4_000, durability: 1_000, maxDurability: 1_000, hardness: 3, footprintRadiusM: 1 },
});

/** 等待 IndexedDB 初次载入与异步验签收尾，再合并一次视图，使基线稳定。 */
const settle = async (world: YjsWorld) => {
  await new Promise((resolve) => setTimeout(resolve, 120));
  world.flushView();
};

describe('P3.3 per-chunk incremental projection', () => {
  test('changing one open chunk recomposes only that chunk and reuses the other chunks’ cached slices', async () => {
    const world = createYjsWorld({
      signer: owner, links: () => [], send: () => {}, onChange: () => {}, roomId: `p3-projection-${Date.now()}`,
    });
    try {
      world.setWindow(OPEN);
      await settle(world);
      expect(world.putArtifact('0_0', artifact('art_a', 5, 2))).toBe(true);
      expect(world.putArtifact('1_0', artifact('art_b', 70, 2))).toBe(true);
      expect(world.putArtifact('-1_0', artifact('art_c', -40, 3))).toBe(true);
      expect(world.putArtifact('0_1', artifact('art_d', 4, 60))).toBe(true);
      await settle(world);

      const viewsBefore = new Map(OPEN.map((k) => [k, world.view(k)]));
      const artifactsBefore = new Map(OPEN.map((k) => [k, world.view(k).artifacts]));
      const landmarksBefore = new Map(OPEN.map((k) => [k, world.view(k).landmarks]));

      // 没有任何变脏区块时，合并窗口不应触发任何投影。
      probe.composeCalls = 0;
      world.flushView();
      expect(probe.composeCalls).toBe(0);
      for (const k of OPEN) expect(world.view(k)).toBe(viewsBefore.get(k));

      // 只改动 0_0：仅该区块被重新组合一次。
      expect(world.putArtifact('0_0', artifact('art_e', 8, 2))).toBe(true);
      world.flushView();
      expect(probe.composeCalls).toBe(1);

      for (const k of ['1_0', '-1_0', '0_1'] as ChunkKey[]) {
        expect(world.view(k)).toBe(viewsBefore.get(k));
        expect(world.view(k).artifacts).toBe(artifactsBefore.get(k));
        expect(world.view(k).landmarks).toBe(landmarksBefore.get(k));
      }
      expect(world.view('0_0')).not.toBe(viewsBefore.get('0_0'));
      expect(world.view('0_0').artifacts.map((a) => a.artifactId)).toEqual(expect.arrayContaining(['art_a', 'art_e']));
      // 跨区块合并仍然可见：未变脏区块的 artifact 依旧出现在全局视图中。
      expect(world.allArtifacts().map((a) => a.artifactId)).toEqual(expect.arrayContaining(['art_a', 'art_b', 'art_c', 'art_d', 'art_e']));
    } finally {
      await world.close();
    }
  });

  test('a second change to another chunk recomposes only that chunk and never the first one again', async () => {
    const world = createYjsWorld({
      signer: owner, links: () => [], send: () => {}, onChange: () => {}, roomId: `p3-projection-b-${Date.now()}`,
    });
    try {
      world.setWindow(OPEN);
      await settle(world);
      expect(world.putArtifact('0_0', artifact('art_x', 5, 2))).toBe(true);
      expect(world.putArtifact('0_1', artifact('art_y', 4, 60))).toBe(true);
      await settle(world);

      const zeroBefore = world.view('0_0');
      probe.composeCalls = 0;
      expect(world.putArtifact('0_1', artifact('art_z', 6, 62))).toBe(true);
      world.flushView();
      expect(probe.composeCalls).toBe(1);
      expect(world.view('0_0')).toBe(zeroBefore);
      expect(world.view('0_1').artifacts.map((a) => a.artifactId)).toEqual(expect.arrayContaining(['art_y', 'art_z']));
    } finally {
      await world.close();
    }
  });
});
