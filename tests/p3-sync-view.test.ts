import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { createSigner, generateSecretKeyHex, type ChunkKey, type SemanticArtifact } from '../packages/core/src/index';
import { createYjsWorld, type YjsWorld } from '../src/state/yjsWorld';
import { createBody } from '../src/app/body';
import type { ActorRuntime } from '../src/state/actors';

const owner = createSigner(generateSecretKeyHex());
const OPEN: ChunkKey[] = ['0_0', '1_0', '-1_0', '0_1'];
const townClientSource = readFileSync(resolve(process.cwd(), 'src/app/townClient.ts'), 'utf8');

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

const settle = async (world: YjsWorld) => {
  await new Promise((resolve) => setTimeout(resolve, 120));
  world.flushView();
};

describe('P3.3 syncWorldView gate: inputs the gate reads from the world', () => {
  test('a sync with no chunk changes sees identical view references for every open chunk', async () => {
    const world = createYjsWorld({
      signer: owner, links: () => [], send: () => {}, onChange: () => {}, roomId: `p3-sync-view-a-${Date.now()}`,
    });
    try {
      world.setWindow(OPEN);
      await settle(world);
      expect(world.putArtifact('0_0', artifact('art_a', 5, 2))).toBe(true);
      expect(world.putArtifact('1_0', artifact('art_b', 70, 2))).toBe(true);
      await settle(world);

      const before = new Map(OPEN.map((k) => [k, world.view(k)]));
      // 没有任何变脏：反复 flush 不得替换任何区块视图引用（townClient 门控据此判定“未变”）。
      world.flushView();
      world.flushView();
      for (const k of OPEN) expect(world.view(k)).toBe(before.get(k));
    } finally {
      await world.close();
    }
  });

  test('a change to one chunk replaces only that chunk’s view reference; the other chunks keep theirs', async () => {
    const world = createYjsWorld({
      signer: owner, links: () => [], send: () => {}, onChange: () => {}, roomId: `p3-sync-view-b-${Date.now()}`,
    });
    try {
      world.setWindow(OPEN);
      await settle(world);
      expect(world.putArtifact('0_0', artifact('art_a', 5, 2))).toBe(true);
      expect(world.putArtifact('0_1', artifact('art_d', 4, 60))).toBe(true);
      await settle(world);

      const before = new Map(OPEN.map((k) => [k, world.view(k)]));
      expect(world.putArtifact('0_0', artifact('art_e', 8, 2))).toBe(true);
      world.flushView();

      expect(world.view('0_0')).not.toBe(before.get('0_0'));
      for (const k of ['1_0', '-1_0', '0_1'] as ChunkKey[]) expect(world.view(k)).toBe(before.get(k));
    } finally {
      await world.close();
    }
  });
});

describe('P3.3 body seat notification', () => {
  const makeSelf = (): ActorRuntime => ({
    id: 'self', kind: 'human', ownerPeerId: 'p', name: 'me', pos: { x: 0, y: 0, z: 0 }, rotY: 0, pose: 'none',
  } as unknown as ActorRuntime);

  test('sitting and rising notify exactly once per seat-state change, and not on redundant calls', () => {
    const self = makeSelf();
    const onSeatChange = vi.fn();
    const body = createBody(self, () => 0, undefined, onSeatChange);

    body.sitOn({ x: 1, z: 1, rotY: 0, artifactId: 'chair_1' });
    expect(onSeatChange).toHaveBeenCalledTimes(1);
    expect(body.seatedArtifactId()).toBe('chair_1');

    // 重复坐下同一物件：座位状态未变，不再通知。
    body.sitOn({ x: 1, z: 1, rotY: 0, artifactId: 'chair_1' });
    expect(onSeatChange).toHaveBeenCalledTimes(1);

    body.rise();
    expect(onSeatChange).toHaveBeenCalledTimes(2);
    expect(body.seatedArtifactId()).toBeNull();

    // 未坐着时 rise / reset 不产生通知。
    body.rise();
    body.reset();
    expect(onSeatChange).toHaveBeenCalledTimes(2);
  });

  test('reset clears a seat and notifies once', () => {
    const onSeatChange = vi.fn();
    const body = createBody(makeSelf(), () => 0, undefined, onSeatChange);
    body.sitOn({ x: 0, z: 0, rotY: 0, artifactId: 'bench_2' });
    onSeatChange.mockClear();
    body.reset();
    expect(onSeatChange).toHaveBeenCalledTimes(1);
    expect(body.seatedArtifactId()).toBeNull();
  });

  test('createBody without a callback keeps working', () => {
    const body = createBody(makeSelf(), () => 0);
    expect(() => body.sitOn({ x: 0, z: 0, rotY: 0, artifactId: 'chair_3' })).not.toThrow();
    expect(body.seatedArtifactId()).toBe('chair_3');
  });
});

describe('P3.3 townClient wiring', () => {
  test('syncWorldView gates the rebuild on view identity, the window, haul/peer/relic inputs and published store slices', () => {
    const start = townClientSource.indexOf('const syncWorldView = () => {');
    expect(start).toBeGreaterThan(-1);
    const closing = /\r?\n {2}\};\r?\n/.exec(townClientSource.slice(start));
    expect(closing).not.toBeNull();
    const body = townClientSource.slice(start, start + closing!.index);
    expect(body).toContain('const gateViews = gateKeys.map((key) => world.view(key));');
    expect(body).toContain('sameRefs(gate.views, gateViews)');
    expect(body).toContain('sameRefs(gate.deps, gateDeps)');
    expect(body).toContain('publishedIntact(gate)');
    expect(body).toContain("const publish = <K extends keyof TownState>");
    expect(body).toContain('worldViewGate = { keys: gateKeys, views: gateViews, deps: gateDeps, artifacts: nextArtifacts, published };');
  });

  test('seat changes notify the route cache through the body callback', () => {
    expect(townClientSource).toContain('}, () => markChunkObstaclesDirty(aoi.current()));');
    expect(townClientSource).toMatch(/import \{[^}]*markChunkObstaclesDirty[^}]*\} from '\.\.\/world\/route'/);
  });
});
