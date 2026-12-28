import { describe, expect, test } from 'vitest';
import { isVoxelEditRecord, isVoxelTagRecord } from '../src/net/validator';
import {
  columnTop, composeVoxelCells, encodeVoxelDelta, voxelAtWorld,
  MAX_VOXEL_CELLS_PER_AUTHOR, MAX_VOXEL_CELLS_PER_EDIT, VOXEL_EDITS_PER_MINUTE, plotOriginOf, supersededEdits, composeTags, describePlot,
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
    for (const chunk of ['0_0', '1_0', '-3_2'] as const) {
      const origin = plotOriginOf(chunk);
      expect(voxelAtWorld(origin.x + 0.2, origin.z + 15.9)).toEqual({ chunk, x: 0, z: 15 });
      expect(voxelAtWorld(origin.x - 0.1, origin.z)).toBeNull();
    }
    expect(plotOriginOf('0_0')).toEqual({ x: 11, z: 10 }); // 已有作品的位置不能变
    expect(voxelAtWorld(0, 0)).toBeNull();
  });

  test('清理被完全覆盖的旧记录，不改变地块的样子', () => {
    const records = [edit(A, 1, [[0, 0, 0, 1]]), edit(B, 2, [[0, 0, 0, 2], [1, 0, 0, 2]]), edit(A, 3, [[1, 0, 0, 0]])];
    const dead = supersededEdits(records);
    expect(dead).toEqual([records[0]!.id]);
    expect(composeVoxelCells(records.filter((r) => !dead.includes(r.id)))).toEqual(composeVoxelCells(records));
  });

  test('标签归先写的人；方块没了标签也没了；居民能读到概要', () => {
    const cells = composeVoxelCells([edit(A, 1, [[2, 0, 3, 4]])]);
    const cell = voxelIndex(2, 0, 3);
    const tag = (authorPeerId: PeerId, createdAt: number, text: string, at = cell) => ({ id: `t${createdAt}`, cell: at, text, authorPeerId, createdAt });
    expect(isVoxelTagRecord(tag(A, 1, '茶馆'))).toBe(true);
    expect(isVoxelTagRecord(tag(A, 1, '茶馆', 4096))).toBe(false);
    const tags = composeTags([tag(B, 2, '抢注'), tag(A, 1, '茶馆'), tag(A, 3, '', 9)], cells);
    expect(tags).toEqual([{ x: 2, y: 0, z: 3, text: '茶馆', authorPeerId: A }]);
    expect(composeTags([tag(A, 1, '茶馆'), tag(A, 2, '')], cells)).toEqual([]);
    expect(composeTags([tag(A, 1, '茶馆')], new Uint8Array(4096))).toEqual([]);
    expect(describePlot({ cells, tags })).toBe('用料：红砖 1 格；标签：茶馆');
    expect(describePlot(undefined)).toBe('');
    expect(describePlot({ cells: new Uint8Array(4096), tags: [] })).toBe('');
  });

  test('记录形状校验', () => {
    expect(isVoxelEditRecord(edit(A, 1000, [[0, 0, 0, 1]]))).toBe(true);
    expect(isVoxelEditRecord({ id: 'x', delta: '!!', authorPeerId: A, createdAt: 1 })).toBe(false);
    expect(isVoxelEditRecord({ id: 'x', delta: 'AAAA', authorPeerId: 'nobody', createdAt: 1 })).toBe(false);
    expect(isVoxelEditRecord(null)).toBe(false);
  });
});
