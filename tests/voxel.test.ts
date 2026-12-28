import { describe, expect, test } from 'vitest';
import { diffVoxels, groupVoxelsByMaterial, packVoxel, unpackVoxel, visibleVoxels, VoxelDelta, voxelIndex, VOXEL_CELLS, VOXEL_PALETTE } from '../src/world/voxel';

describe('体素数据层', () => {
  test('Uint16 打包往返与越界校验', () => {
    expect(unpackVoxel(packVoxel({ x: 15, y: 15, z: 15, material: 15 }))).toEqual({ x: 15, y: 15, z: 15, material: 15 });
    expect(packVoxel({ x: 1, y: 2, z: 3, material: 4 })).toBeLessThan(65536);
    expect(() => packVoxel({ x: 16, y: 0, z: 0, material: 1 })).toThrow(RangeError);
    expect(() => packVoxel({ x: 0, y: 0, z: 0, material: 16 })).toThrow(RangeError);
  });
  test('稀疏差分 RLE 往返：500 方块小屋远小于 1KB', () => {
    const d = new VoxelDelta();
    for (let x = 0; x < 10; x += 1) for (let z = 0; z < 10; z += 1) for (let y = 0; y < 5; y += 1) d.set({ x, y, z, material: y === 4 ? 3 : 1 });
    expect(d.size).toBe(500);
    const bytes = d.encode();
    expect(bytes.length).toBeLessThan(400);
    expect(VoxelDelta.decode(bytes).entries()).toEqual(d.entries());
  });
  test('覆盖、删除、应用与 diff', () => {
    const d = new VoxelDelta().set({ x: 1, y: 0, z: 1, material: 2 }).set({ x: 1, y: 0, z: 1, material: 5 });
    expect(d.get(1, 0, 1)).toBe(5);
    const cells = d.applyTo(new Uint8Array(VOXEL_CELLS));
    const after = Uint8Array.from(cells); after[0] = 7;
    expect(diffVoxels(cells, after).entries()).toEqual([{ x: 0, y: 0, z: 0, material: 7 }]);
    expect(VoxelDelta.decode(new VoxelDelta().encode()).size).toBe(0);
  });
  test('损坏数据被拒绝', () => {
    expect(() => VoxelDelta.decode(Uint8Array.from([2, 0]))).toThrow();
    expect(() => VoxelDelta.decode(Uint8Array.from([1, 0, 1, 99]))).toThrow();
  });
  test('材质表与编号一一对应', () => {
    expect(VOXEL_PALETTE).toHaveLength(16);
    expect(new Set(VOXEL_PALETTE.map((m) => m.name)).size).toBe(16);
    expect(VOXEL_PALETTE[0]!.name).toBe('空气');
  });
  test('埋藏剔除：实心 3×3×3 只画外壳，边缘与非法材质处理正确', () => {
    const cells = new Uint8Array(VOXEL_CELLS);
    for (let x = 1; x <= 3; x += 1) for (let y = 1; y <= 3; y += 1) for (let z = 1; z <= 3; z += 1) cells[voxelIndex(x, y, z)] = 3;
    const visible = visibleVoxels(cells);
    expect(visible).toHaveLength(26);
    expect(visible).not.toContainEqual({ x: 2, y: 2, z: 2, material: 3 });
    cells[voxelIndex(0, 0, 0)] = 1;
    cells[voxelIndex(15, 15, 15)] = 200;
    const withEdge = visibleVoxels(cells);
    expect(withEdge).toContainEqual({ x: 0, y: 0, z: 0, material: 1 });
    expect(withEdge.some((e) => e.material >= 16)).toBe(false);
    expect(() => visibleVoxels(new Uint8Array(10))).toThrow(RangeError);
  });
  test('按材质分组排序，绘制调用不超过材质种数', () => {
    const groups = groupVoxelsByMaterial([
      { x: 0, y: 0, z: 0, material: 5 },
      { x: 1, y: 0, z: 0, material: 1 },
      { x: 2, y: 0, z: 0, material: 5 },
    ]);
    expect(groups.map((g) => [g.material, g.entries.length])).toEqual([[1, 1], [5, 2]]);
    expect(groupVoxelsByMaterial([])).toEqual([]);
  });
});
