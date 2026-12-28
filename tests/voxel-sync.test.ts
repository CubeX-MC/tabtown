import { describe, expect, test } from 'vitest';
import { isVoxelEditRecord } from '../src/net/validator';
import {
  columnTop, composeVoxelCells, encodeVoxelDelta, voxelAtWorld,
  MAX_VOXEL_CELLS_PER_AUTHOR, MAX_VOXEL_CELLS_PER_EDIT, VOXEL_EDITS_PER_MINUTE, VOXEL_PLOT_ORIGIN,
} from '../src/state/voxelSync';
import type { PeerId, VoxelEditRecord } from '../src/types/protocol';
import { VoxelDelta, voxelIndex } from '../src/world/voxel';

const A = 'a'.repeat(64) as PeerId;
const B = 'b'.repeat(64) as PeerId;
let seq = 0;
const edit = (author: PeerId, at: number, cells: [number, number, number, number][]): VoxelEditRecord => {
  const delta = new VoxelDelta();
  cells.forEach(([x, y, z, material]) => delta.set({ x, y, z, material }));
  seq += 1;
  return { id: `e${seq}`, delta: encodeVoxelDelta(delta), authorPeerId: author, createdAt: at };
};

describe('体素同步合并', () => {
  test('定序应用：后写覆盖先写，与记录到达顺序无关', () => {
    const first = edit(A, 1000, [[1, 0, 1, 3]]);
    const second = edit(B, 2000, [[1, 0, 1, 5], [2, 0, 1, 5]]);
    const forward = composeVoxelCells([first, second]);
    const reversed = composeVoxelCells([second, first]);
    expect(reversed).toEqual(forward);
    expect(forward[voxelIndex(1, 0, 1)]).toBe(5);
    expect(columnTop(forward, 1, 1)).toBe(0);
    expect(columnTop(forward, 9, 9)).toBe(-1);
  });

  test('损坏或超格数的差分整条忽略，不拖垮整块地', () => {
    const good = edit(A, 1000, [[0, 0, 0, 1]]);
    const broken: VoxelEditRecord = { id: 'bad', delta: 'AAAA', authorPeerId: A, createdAt: 2000 };
    const huge = edit(A, 3000, Array.from({ length: MAX_VOXEL_CELLS_PER_EDIT + 1 }, (_, i) => [i % 16, Math.floor(i / 16), 0, 1] as [number, number, number, number]));
    const cells = composeVoxelCells([good, broken, huge]);
    expect(cells[voxelIndex(0, 0, 0)]).toBe(1);
    expect(cells.filter((c) => c !== 0)).toHaveLength(1);
  });

  test('单作者频率上限：60 秒内超出的编辑被忽略，窗口过后恢复', () => {
    const flood = Array.from({ length: VOXEL_EDITS_PER_MINUTE + 5 }, (_, i) =>
      edit(A, 10_000 + i, [[i % 16, 0, Math.floor(i / 16), 1]]));
    const later = edit(A, 10_000 + 61_000, [[15, 1, 15, 2]]);
    const cells = composeVoxelCells([...flood, later]);
    expect(cells.filter((c) => c === 1)).toHaveLength(VOXEL_EDITS_PER_MINUTE);
    expect(cells[voxelIndex(15, 1, 15)]).toBe(2);
  });

  test('单作者存活格数上限：拆掉释放额度，他人覆盖也释放', () => {
    // 每条 64 格、间隔 61 秒避开频率上限，堆满 1024 格后再堆一条应被忽略
    const records: VoxelEditRecord[] = [];
    const perEdit = MAX_VOXEL_CELLS_PER_EDIT;
    const editsNeeded = MAX_VOXEL_CELLS_PER_AUTHOR / perEdit;
    for (let e = 0; e < editsNeeded; e += 1) {
      const cells = Array.from({ length: perEdit }, (_, i) => {
        const n = e * perEdit + i;
        return [n % 16, Math.floor(n / 256), Math.floor(n / 16) % 16, 1] as [number, number, number, number];
      });
      records.push(edit(A, e * 61_000, cells));
    }
    const overflow = edit(A, editsNeeded * 61_000, [[0, 15, 0, 2]]);
    expect(composeVoxelCells([...records, overflow])[voxelIndex(0, 15, 0)]).toBe(0);
    // B 覆盖 A 的一格后，A 的额度释放一格，overflow 落地
    const steal = edit(B, editsNeeded * 61_000 + 1, [[0, 0, 0, 3]]);
    const retry = edit(A, editsNeeded * 61_000 + 2, [[0, 15, 0, 2]]);
    const cells = composeVoxelCells([...records, steal, retry]);
    expect(cells[voxelIndex(0, 0, 0)]).toBe(3);
    expect(cells[voxelIndex(0, 15, 0)]).toBe(2);
  });

  test('地块几何：草坪内坐标映射，界外为 null', () => {
    expect(voxelAtWorld(VOXEL_PLOT_ORIGIN.x + 0.2, VOXEL_PLOT_ORIGIN.z + 15.9)).toEqual({ x: 0, z: 15 });
    expect(voxelAtWorld(VOXEL_PLOT_ORIGIN.x - 0.1, VOXEL_PLOT_ORIGIN.z)).toBeNull();
    expect(voxelAtWorld(0, 0)).toBeNull();
  });

  test('记录形状校验', () => {
    expect(isVoxelEditRecord(edit(A, 1000, [[0, 0, 0, 1]]))).toBe(true);
    expect(isVoxelEditRecord({ id: 'x', delta: '!!', authorPeerId: A, createdAt: 1 })).toBe(false);
    expect(isVoxelEditRecord({ id: 'x', delta: 'AAAA', authorPeerId: 'nobody', createdAt: 1 })).toBe(false);
    expect(isVoxelEditRecord(null)).toBe(false);
  });
});
