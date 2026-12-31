import { describe, expect, test } from 'vitest';
import { SpatialHashGrid } from '../packages/core/src/protocol/spatialHash';

// 确定性伪随机数（LCG），保证测试可重复
const rng = (seed: number) => {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
};

interface Ent { id: string; x: number; z: number; r: number }

const build = (n: number, seed: number, span = 200) => {
  const rand = rng(seed);
  const ents: Ent[] = [];
  for (let i = 0; i < n; i++) {
    ents.push({ id: `e${i}`, x: (rand() - 0.5) * span, z: (rand() - 0.5) * span, r: rand() < 0.5 ? 0 : rand() * 6 });
  }
  return ents;
};

const brute = (ents: Ent[], x: number, z: number, r: number) =>
  ents.filter((e) => Math.hypot(e.x - x, e.z - z) <= r + e.r).map((e) => e.id).sort();

const bruteAABB = (ents: Ent[], minX: number, minZ: number, maxX: number, maxZ: number) =>
  ents
    .filter((e) => e.x + e.r >= minX && e.x - e.r <= maxX && e.z + e.r >= minZ && e.z - e.r <= maxZ)
    .map((e) => e.id)
    .sort();

describe('P3.1 SpatialHashGrid', () => {
  test('默认 cellSize 为 8m，且拒绝非法 cellSize', () => {
    expect(new SpatialHashGrid().cellSize).toBe(8);
    expect(() => new SpatialHashGrid({ cellSize: 0 })).toThrow();
    expect(() => new SpatialHashGrid({ cellSize: Number.NaN })).toThrow();
  });

  test('随机 500 实体 queryRadius 与暴力扫描 100% 一致', () => {
    const ents = build(500, 7);
    const grid = new SpatialHashGrid<string>();
    for (const e of ents) grid.upsert(e.id, e.x, e.z, e.r);
    const rand = rng(99);
    for (let q = 0; q < 300; q++) {
      const x = (rand() - 0.5) * 220;
      const z = (rand() - 0.5) * 220;
      const r = rand() * 40;
      expect(grid.queryRadius(x, z, r).sort()).toEqual(brute(ents, x, z, r));
    }
  });

  test('随机 500 实体 queryAABB 与暴力扫描 100% 一致', () => {
    const ents = build(500, 11);
    const grid = new SpatialHashGrid<string>();
    for (const e of ents) grid.upsert(e.id, e.x, e.z, e.r);
    const rand = rng(5);
    for (let q = 0; q < 300; q++) {
      const a = (rand() - 0.5) * 220;
      const b = (rand() - 0.5) * 220;
      const minX = Math.min(a, a + rand() * 50);
      const maxX = Math.max(a, a + rand() * 50);
      const minZ = Math.min(b, b + rand() * 50);
      const maxZ = Math.max(b, b + rand() * 50);
      expect(grid.queryAABB(minX, minZ, maxX, maxZ).sort()).toEqual(bruteAABB(ents, minX, minZ, maxX, maxZ));
    }
  });

  test('upsert 移动与 remove 同步：移动后旧位置不再命中，删除后不再返回', () => {
    const grid = new SpatialHashGrid<string>({ cellSize: 8 });
    grid.upsert('a', 0, 0, 0);
    expect(grid.queryRadius(0, 0, 1)).toEqual(['a']);
    grid.upsert('a', 100, 100, 0);
    expect(grid.queryRadius(0, 0, 1)).toEqual([]);
    expect(grid.queryRadius(100, 100, 1)).toEqual(['a']);
    expect(grid.size).toBe(1);
    expect(grid.remove('a')).toBe(true);
    expect(grid.queryRadius(100, 100, 50)).toEqual([]);
    expect(grid.size).toBe(0);
    expect(grid.remove('a')).toBe(false);
  });

  test('大半径实体跨多个 cell 时仍可从任一覆盖 cell 查到', () => {
    const grid = new SpatialHashGrid<string>({ cellSize: 8 });
    grid.upsert('big', 0, 0, 20);
    expect(grid.queryRadius(-10, 10, 1)).toEqual(['big']);
    expect(grid.queryRadius(-15, 15, 1)).toEqual([]);
    expect(grid.queryAABB(18, -1, 19, 1)).toEqual(['big']);
    expect(grid.queryAABB(30, 30, 31, 31)).toEqual([]);
  });

  test('多次 upsert 不产生重复结果', () => {
    const grid = new SpatialHashGrid<string>();
    for (let i = 0; i < 5; i++) grid.upsert('x', 1, 1, 3);
    expect(grid.queryRadius(1, 1, 5)).toEqual(['x']);
    expect(grid.size).toBe(1);
  });
});
