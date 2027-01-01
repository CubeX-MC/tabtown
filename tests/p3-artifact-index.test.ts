import { describe, expect, test } from 'vitest';
import { resolveArtifactCollider, resolveCircleVsOBB } from '../packages/core/src/protocol/collision';
import { checkHaulPlacementBlocked, colliderSamplePoints, haulObstaclesForBuilding } from '../src/app/haulRuntime';
import { artifactSpatialIndexOf, queryArtifactIndices } from '../src/state/artifactSpatialIndex';
import { checkCatalogPlacement } from '../src/state/ux';
import type { SemanticArtifact } from '../src/types/protocol';

// 确定性伪随机数（LCG），保证测试可重复
const rng = (seed: number) => {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
};

const makeArtifact = (over: Partial<SemanticArtifact> & { artifactId: string }): SemanticArtifact => ({
  parentKind: 'chunk_ground',
  pos: { x: 0, y: 0, z: 0 },
  rot: 0,
  catalogId: 'bench',
  physics: { massKg: 40, durability: 500, maxDurability: 500, hardness: 2, footprintRadiusM: 0.7 },
  ...over,
} as unknown as SemanticArtifact);

const randomArtifacts = (n: number, seed: number, span = 220): SemanticArtifact[] => {
  const rand = rng(seed);
  const out: SemanticArtifact[] = [];
  for (let i = 0; i < n; i += 1) {
    const roll = rand();
    const pos = roll < 0.05 ? undefined : { x: (rand() - 0.5) * span, y: 0, z: (rand() - 0.5) * span };
    const isBuilding = rand() < 0.2;
    out.push(makeArtifact({
      artifactId: `a${i}`,
      pos,
      rot: rand() * Math.PI * 2,
      dismantled: rand() < 0.08,
      ...(isBuilding
        ? {
          buildingKind: 'house',
          physics: { massKg: 9000, durability: 3000, maxDurability: 3000, hardness: 3.8, footprintRadiusM: 2 + rand() * 2 },
        }
        : {}),
    }));
  }
  return out;
};

describe('P3.1 artifact spatial index (browser)', () => {
  test('radius queries match a brute-force scan over 500 artifacts in original order', () => {
    const artifacts = randomArtifacts(500, 7);
    const index = artifactSpatialIndexOf(artifacts);
    const rand = rng(99);
    const out: number[] = [];
    for (let q = 0; q < 200; q += 1) {
      const x = (rand() - 0.5) * 240;
      const z = (rand() - 0.5) * 240;
      const r = rand() * 30;
      const expected: number[] = [];
      artifacts.forEach((a, i) => {
        if (a.pos && Math.hypot(a.pos.x - x, a.pos.z - z) <= r) expected.push(i);
      });
      expect(queryArtifactIndices(index, x, z, r, out, true)).toEqual(expected);
    }
  });

  test('index is cached per array reference and rebuilt for a new array', () => {
    const artifacts = randomArtifacts(20, 3);
    const first = artifactSpatialIndexOf(artifacts);
    expect(artifactSpatialIndexOf(artifacts)).toBe(first);
    const next = artifactSpatialIndexOf([...artifacts]);
    expect(next).not.toBe(first);
  });

  test('checkCatalogPlacement with only the nearby artifacts equals the full scan', () => {
    const artifacts = randomArtifacts(400, 21, 60);
    const index = artifactSpatialIndexOf(artifacts);
    const rand = rng(5);
    const near: number[] = [];
    for (let q = 0; q < 300; q += 1) {
      const x = (rand() - 0.5) * 70;
      const z = (rand() - 0.5) * 70;
      queryArtifactIndices(index, x, z, 1.05, near);
      const nearby = near.map((i) => index.source[i]!);
      const full = checkCatalogPlacement(x, z, [], artifacts, [], { x: 0, z: 0 });
      const filtered = checkCatalogPlacement(x, z, [], nearby, [], { x: 0, z: 0 });
      expect(filtered).toEqual(full);
    }
  });

  test('checkHaulPlacementBlocked via the index equals the original linear building scan', () => {
    const artifacts = randomArtifacts(160, 44, 90);
    const movers = [
      makeArtifact({ artifactId: 'mover_a', pos: { x: 0, y: 0, z: 0 }, catalogId: 'bench', propKind: 'bench' }),
      makeArtifact({ artifactId: 'mover_b', pos: { x: 0, y: 0, z: 0 }, catalogId: 'crate', propKind: 'crate', physics: { massKg: 20, durability: 200, maxDurability: 200, hardness: 1, footprintRadiusM: 0.6 } } as Partial<SemanticArtifact> & { artifactId: string }),
    ];
    // 线性实现：与 haulRuntime 使用同一套建筑墙体板块（P1-22：可进入建筑拆成墙板），只是不建空间索引。
    const reference = (artifact: SemanticArtifact, x: number, z: number, rot: number): boolean => {
      if (artifact.buildingKind) return false;
      const pts = colliderSamplePoints(artifact, x, z, rot);
      for (const other of artifacts) {
        if (!other.buildingKind || !other.pos || other.artifactId === artifact.artifactId || other.dismantled) continue;
        const bCol = resolveArtifactCollider(other);
        if (!bCol.solid || bCol.shape !== 'obb') continue;
        for (const ob of haulObstaclesForBuilding(other, bCol)) {
          for (const [px, pz, pr] of pts) {
            if (resolveCircleVsOBB(px, pz, pr, ob.x, ob.z, ob.hx, ob.hz, ob.rot).hit) return true;
          }
        }
      }
      return false;
    };
    const rand = rng(12);
    let blockedCount = 0;
    for (let q = 0; q < 400; q += 1) {
      const mover = movers[q % movers.length]!;
      const x = (rand() - 0.5) * 100;
      const z = (rand() - 0.5) * 100;
      const rot = rand() * Math.PI * 2;
      const got = checkHaulPlacementBlocked(mover, x, z, rot, artifacts);
      expect(got).toBe(reference(mover, x, z, rot));
      if (got) blockedCount += 1;
    }
    // 随机点应能覆盖阻挡与非阻挡两种情况，证明对比有区分度
    expect(blockedCount).toBeGreaterThan(0);
    expect(blockedCount).toBeLessThan(400);
  });
});
