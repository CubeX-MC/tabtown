import { describe, expect, test } from 'vitest';
import { composeVoxelCells, encodeVoxelDelta, MAX_VOXEL_CELLS_PER_EDIT } from '../src/state/voxelSync';
import type { PeerId, VoxelEditRecord } from '../src/types/protocol';
import {
  emptyPixelBoard, floodFillPixel, paintPixel, pixelAt, pixelBoardChanges,
  pixelBoardFromVoxels, pixelWallEntry, PIXEL_WALL_Z, type PixelBoard,
} from '../src/world/pixelBoard';
import { VOXEL_CELLS, VoxelDelta, voxelIndex } from '../src/world/voxel';

const A = 'a'.repeat(64) as PeerId;

/** 与 mason 写入世界时相同的分批方式 */
const pixelBoardDeltas = (board: PixelBoard, cells: Uint8Array, size: number): VoxelDelta[] => {
  const changes = pixelBoardChanges(board, cells);
  return Array.from({ length: Math.ceil(changes.length / size) }, (_, i) => changes.slice(i * size, (i + 1) * size).reduce((d, e) => d.set(e), new VoxelDelta()));
};

describe('16×16 像素画板', () => {
  test('朝向：画板左上对应墙面 x=15、y=15、z=远边，从广场看不镜像', () => {
    expect(pixelWallEntry(0, 0, 12)).toEqual({ x: 15, y: 15, z: PIXEL_WALL_Z, material: 12 });
    expect(pixelWallEntry(15, 15, 3)).toEqual({ x: 0, y: 0, z: PIXEL_WALL_Z, material: 3 });
    const board = paintPixel(emptyPixelBoard(), 0, 0, 12);
    const cells = new Uint8Array(VOXEL_CELLS);
    pixelBoardDeltas(board, cells, MAX_VOXEL_CELLS_PER_EDIT)[0]!.applyTo(cells);
    expect(cells[voxelIndex(15, 15, PIXEL_WALL_Z)]).toBe(12);
    expect(pixelBoardFromVoxels(cells)).toEqual(board);
  });

  test('涂抹不可变、原样涂返回原引用、越界与非法材质抛错', () => {
    const board = emptyPixelBoard();
    const painted = paintPixel(board, 3, 4, 5);
    expect(pixelAt(board, 3, 4)).toBe(0);
    expect(pixelAt(painted, 3, 4)).toBe(5);
    expect(paintPixel(painted, 3, 4, 5)).toBe(painted);
    expect(() => paintPixel(board, 16, 0, 1)).toThrow(RangeError);
    expect(() => paintPixel(board, 0, 0, 16)).toThrow(RangeError);
  });

  test('洪水填充只漫四连通同色区，不穿对角与异色边界', () => {
    let board = emptyPixelBoard();
    board = paintPixel(board, 1, 0, 3);
    board = paintPixel(board, 0, 1, 3);
    board = paintPixel(board, 1, 1, 3);
    const filled = floodFillPixel(board, 0, 0, 12);
    expect(pixelAt(filled, 0, 0)).toBe(12);
    expect(pixelAt(filled, 2, 0)).toBe(0); // 被异色格挡住
    expect(pixelAt(filled, 0, 2)).toBe(0);
    expect(floodFillPixel(filled, 0, 0, 12)).toBe(filled);
    const background = floodFillPixel(board, 5, 5, 7);
    expect(pixelAt(background, 15, 15)).toBe(7);
    expect(pixelAt(background, 1, 1)).toBe(3);
  });

  test('发布只发改动格，整幅新画拆成至多四批且每批不超单条上限', () => {
    const cells = new Uint8Array(VOXEL_CELLS);
    const full = floodFillPixel(emptyPixelBoard(), 0, 0, 9);
    expect(pixelBoardChanges(full, cells)).toHaveLength(256);
    const deltas = pixelBoardDeltas(full, cells, MAX_VOXEL_CELLS_PER_EDIT);
    expect(deltas).toHaveLength(4);
    expect(deltas.every((d) => d.size <= MAX_VOXEL_CELLS_PER_EDIT)).toBe(true);
    deltas.forEach((d) => d.applyTo(cells));
    expect(pixelBoardChanges(full, cells)).toHaveLength(0);
    expect(pixelBoardDeltas(full, cells, MAX_VOXEL_CELLS_PER_EDIT)).toHaveLength(0);
    // 改一格只发一格
    const tweaked = paintPixel(full, 8, 8, 12);
    expect(pixelBoardChanges(tweaked, cells)).toHaveLength(1);
  });

  test('端到端：画板差分经 composeVoxelCells 合并后能原样读回', () => {
    let board = emptyPixelBoard();
    board = floodFillPixel(board, 0, 0, 5);
    board = paintPixel(board, 7, 7, 11);
    board = paintPixel(board, 8, 7, 0);
    const deltas = pixelBoardDeltas(board, new Uint8Array(VOXEL_CELLS), MAX_VOXEL_CELLS_PER_EDIT);
    const records: VoxelEditRecord[] = deltas.map((delta, i) => ({
      id: `px${i}`, delta: encodeVoxelDelta(delta), authorPeerId: A, createdAt: 1000 + i,
    }));
    expect(pixelBoardFromVoxels(composeVoxelCells(records))).toEqual(board);
  });

  test('读回墙面时非法材质按空气处理', () => {
    const cells = new Uint8Array(VOXEL_CELLS);
    cells[voxelIndex(15, 15, PIXEL_WALL_Z)] = 99;
    expect(pixelAt(pixelBoardFromVoxels(cells), 0, 0)).toBe(0);
  });
});
