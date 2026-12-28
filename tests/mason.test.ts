import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('../src/crypto/idb', () => ({ kvGet: vi.fn(async () => undefined), kvSet: vi.fn(async () => undefined) }));
const { createMason } = await import('../src/app/mason');
const { createMaterials, earn, MAX_BLOCKS, newDay, parseMaterials, START_BLOCKS, visit } = await import('../src/app/materials');
import { createActor } from '../src/state/actors';
import { patchTown, useTownStore } from '../src/state/useTownStore';
import { plotOriginOf } from '../src/state/voxelSync';
import type { ChunkKey, PlacedProp, VoxelEditRecord, VoxelTagRecord } from '../src/types/protocol';
import { resolveCollisions } from '../src/world/layout';
import { emptyPixelBoard, paintPixel } from '../src/world/pixelBoard';
import { voxelIndex } from '../src/world/voxel';
import { addCells, cellOnFace, floodPlane, pickVoxel, type GridCell, type VoxelHit } from '../src/world/voxelPick';
import { makeProp } from './helpers';

const ME = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const UP = { x: 0, y: 1, z: 0 };
const DOWN = { x: 0, y: -1, z: 0 };
const ground = (x: number, z: number): VoxelHit => ({ solid: null, empty: { x, y: 0, z }, normal: UP });
const topOf = (x: number, y: number, z: number): VoxelHit => ({ solid: { x, y, z }, empty: { x, y: y + 1, z }, normal: UP });

const setup = (blocks = 500) => {
  const view = { voxels: [] as VoxelEditRecord[], voxelTags: [] as VoxelTagRecord[], props: [] as PlacedProp[] };
  const hidden = new Set<string>();
  const world = {
    view: () => view,
    openChunks: () => ['0_0'] as ChunkKey[],
    writeVoxelEdit: vi.fn((_: ChunkKey, r: VoxelEditRecord) => { view.voxels = [...view.voxels, r]; return true; }),
    writeVoxelTag: vi.fn((_: ChunkKey, r: VoxelTagRecord) => { view.voxelTags = [...view.voxelTags, r]; return true; }),
    addLog: vi.fn(),
  };
  const self = createActor({ id: 'me', ownerPeerId: ME, kind: 'human', name: '甲', avatarSeed: 1, pos: { x: 19, y: 0, z: 8 } }, true);
  const materials = createMaterials({ blocks, day: '', visited: [] });
  const mason = createMason({ world: world as never, peerId: ME, self, isHidden: (id) => hidden.has(id), materials });
  const at = (x: number, y: number, z: number) => mason.plotAt('0_0').cells[voxelIndex(x, y, z)];
  return { view, hidden, world, self, materials, mason, at };
};

beforeEach(() => {
  vi.useFakeTimers();
  patchTown({ window: ['0_0'], chunk: '0_0', plots: {}, buildMaterial: 3, buildBrush: 'single', buildTag: '', toast: null });
});
afterEach(() => vi.useRealTimers());

describe('视线拾取', () => {
  const cells = new Uint8Array(4096);
  cells[voxelIndex(5, 0, 5)] = 1;
  test('点中方块时给出那一面与外侧空格；点空地落在地面；贴边没有外侧', () => {
    expect(pickVoxel(cells, { x: 5.5, y: 9, z: 5.5 }, DOWN)).toEqual({ solid: { x: 5, y: 0, z: 5 }, empty: { x: 5, y: 1, z: 5 }, normal: UP });
    expect(pickVoxel(cells, { x: -4, y: 0.5, z: 5.5 }, { x: 1, y: 0, z: 0 })).toMatchObject({ empty: { x: 4, y: 0, z: 5 }, normal: { x: -1, y: 0, z: 0 } });
    expect(pickVoxel(cells, { x: 2.5, y: 30, z: 2.5 }, DOWN)).toMatchObject({ solid: null, empty: { x: 2, y: 0, z: 2 } });
    const edge = new Uint8Array(4096); edge[voxelIndex(0, 0, 3)] = 1;
    expect(pickVoxel(edge, { x: -4, y: 0.5, z: 3.5 }, { x: 1, y: 0, z: 0 })).toMatchObject({ solid: { x: 0, y: 0, z: 3 }, empty: null });
  });
  test('没有对准地块、或从上方掠过时不命中', () => {
    expect(pickVoxel(cells, { x: 40, y: 9, z: 5 }, DOWN)).toBeNull();
    expect(pickVoxel(cells, { x: -4, y: 0.5, z: 5 }, { x: -1, y: 0, z: 0 })).toBeNull();
    expect(pickVoxel(cells, { x: -4, y: 8, z: 5.5 }, { x: 1, y: 0, z: 0 })).toBeNull();
  });
  test('拖动限定在起手那一面；铺满按相连区域扩展并守住上限', () => {
    expect(cellOnFace(ground(2, 2), true, { x: 6.5, y: 10, z: 7.5 }, DOWN)).toEqual({ x: 6, y: 0, z: 7 });
    expect(cellOnFace(topOf(2, 0, 2), false, { x: 6.5, y: 10, z: 7.5 }, DOWN)).toEqual({ x: 6, y: 0, z: 7 });
    expect(cellOnFace(ground(2, 2), true, { x: 60, y: 10, z: 7.5 }, DOWN)).toBeNull();
    expect(cellOnFace(ground(2, 2), true, { x: 6, y: 10, z: 7 }, { x: 1, y: 0, z: 0 })).toBeNull();
    expect(floodPlane({ x: 0, y: 0, z: 0 }, UP, (c: GridCell) => c.x < 3 && c.z < 2, 64)).toHaveLength(6);
    expect(floodPlane({ x: 0, y: 0, z: 0 }, UP, () => true, 10)).toHaveLength(10);
    expect(floodPlane({ x: 0, y: 0, z: 0 }, UP, () => false, 10)).toEqual([]);
    expect(addCells(UP, UP)).toEqual({ x: 0, y: 2, z: 0 });
  });
});

describe('搭方块', () => {
  test('按下、拖动合并成一条记录，搭下去立刻可见，建材随之扣除', () => {
    const x = setup();
    const corner = 0.5;
    x.mason.begin('0_0', ground(3, 3));
    expect(x.at(3, 0, 3)).toBe(3);
    for (const col of [4, 5, 5, 6]) x.mason.drag({ x: col + corner, y: 9, z: 3.5 }, DOWN);
    x.mason.end();
    expect(x.world.writeVoxelEdit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_300);
    expect(x.world.writeVoxelEdit).toHaveBeenCalledOnce();
    expect([3, 4, 5, 6].map((c) => x.at(c, 0, 3))).toEqual([3, 3, 3, 3]);
    expect(x.materials.blocks()).toBe(496);
    x.mason.drag({ x: 9.5, y: 9, z: 3.5 }, DOWN); // 松手以后不再继续
    expect(x.at(9, 0, 3)).toBe(0);
  });
  test('按住往上叠；拆自己的退回建材，拆别人的不退', () => {
    const x = setup();
    x.mason.begin('0_0', ground(3, 3)); x.mason.hold(); x.mason.hold(); x.mason.end(); x.mason.flush();
    expect([0, 1, 2].map((y) => x.at(3, y, 3))).toEqual([3, 3, 3]);
    expect(x.materials.blocks()).toBe(497);
    patchTown({ buildMaterial: 0 });
    x.mason.begin('0_0', topOf(3, 2, 3)); x.mason.hold(); x.mason.end(); x.mason.flush();
    expect([0, 1, 2].map((y) => x.at(3, y, 3))).toEqual([3, 0, 0]);
    expect(x.materials.blocks()).toBe(499);
    x.view.voxels = x.view.voxels.map((r) => ({ ...r, authorPeerId: OTHER }));
    x.mason.begin('0_0', topOf(3, 0, 3)); x.mason.flush();
    expect(x.at(3, 0, 3)).toBe(0);
    expect(x.materials.blocks()).toBe(499);
    x.mason.begin('0_0', ground(3, 3));
    expect(useTownStore.getState().toast).toMatch('没有可以拆');
  });
  test('铺满一次最多 64 格，避开摆件和自己脚下', () => {
    const x = setup();
    const origin = plotOriginOf('0_0');
    x.view.props = [makeProp(OTHER, { pos: { x: origin.x + 4.5, y: 0, z: origin.z + 3.5 } })];
    x.self.pos.x = origin.x + 3.5; x.self.pos.z = origin.z + 5.5;
    patchTown({ buildBrush: 'fill' });
    x.mason.begin('0_0', ground(3, 3)); x.mason.flush();
    const { cells } = x.mason.plotAt('0_0');
    expect(cells.filter(Boolean).length).toBeLessThanOrEqual(64);
    expect(x.at(4, 0, 3)).toBe(0);
    expect(x.at(3, 0, 5)).toBe(0);
  });
  test('建材不够、太远、搭得太快都会说明原因，且不写入', () => {
    const x = setup(1);
    x.mason.begin('0_0', ground(3, 3)); x.mason.hold(); x.mason.flush();
    // 1 块存货加上每日补给之外，两格需要 2 块
    expect(useTownStore.getState().toast).toMatch('建材不够');
    expect(x.at(3, 0, 3)).toBe(0);
    x.self.pos.x = -200;
    expect(x.mason.stackAt(19.5, 14.5)).toMatch('太远');
    expect(x.mason.stackAt(0, 0)).toMatch('木框');
    const y = setup();
    const results = Array.from({ length: 61 }, (_, i) => y.mason.stackAt(11.5 + (i % 16), 20.5));
    expect(results.slice(0, 60).every((r) => r === null)).toBe(true);
    expect(results[60]).toMatch('太快');
  });
  test('拉黑作者后他的方块消失；内容没变时保持同一引用', () => {
    const x = setup();
    x.mason.stackAt(14.5, 14.5);
    x.mason.sync();
    const before = useTownStore.getState().plots;
    x.view.voxels = [...x.view.voxels];
    x.mason.sync();
    expect(useTownStore.getState().plots).toBe(before);
    x.view.voxels = x.view.voxels.map((r) => ({ ...r, authorPeerId: OTHER }));
    x.hidden.add(OTHER);
    x.mason.sync();
    expect(useTownStore.getState().plots).toEqual({});
  });
  test('方块挡路，拆掉后可以通过；摆件不能压在方块上', () => {
    const x = setup();
    const spot = { x: 14.5, z: 14.5 };
    x.mason.stackAt(spot.x, spot.z);
    const pushed = resolveCollisions(spot.x - 0.6, spot.z);
    expect(pushed.x).toBeLessThan(spot.x - 0.6);
    expect(resolveCollisions(spot.x, spot.z)).toEqual(spot); // 被盖住的人能走出来
    expect(x.mason.isBuiltOver(spot.x, spot.z, 0.5)).toBe(true);
    expect(x.mason.isBuiltOver(spot.x + 5, spot.z, 0.5)).toBe(false);
    patchTown({ buildMaterial: 0 });
    expect(x.mason.stackAt(spot.x, spot.z)).toBeNull();
    expect(x.mason.stackAt(spot.x, spot.z)).toMatch('空了');
    expect(resolveCollisions(spot.x - 0.6, spot.z).x).toBeCloseTo(spot.x - 0.6);
    x.mason.close();
  });
  test('标签：先有方块，别人写过的改不了，可以撤下自己的', () => {
    const x = setup();
    const cell = { x: 3, y: 0, z: 3 };
    expect(x.mason.tag('0_0', cell, '茶馆')).toMatch('先搭');
    x.mason.stackAt(14.5, 13.5);
    expect(x.mason.tag('0_0', cell, '')).toMatch('写几个字');
    patchTown({ buildBrush: 'tag', buildTag: '茶馆' });
    x.mason.begin('0_0', topOf(3, 0, 3)); x.mason.sync();
    expect(x.mason.plotAt('0_0').tags).toMatchObject([{ ...cell, text: '茶馆' }]);
    x.view.voxelTags = x.view.voxelTags.map((t) => ({ ...t, authorPeerId: OTHER })); x.mason.sync();
    expect(x.mason.tag('0_0', cell, '改名')).toMatch('别人');
    x.mason.begin('0_0', ground(9, 9));
    expect(useTownStore.getState().toast).toMatch('先点一块方块');
  });
  test('像素画拆成至多四条记录，并限制频率', () => {
    const x = setup();
    x.self.pos.z = 14;
    expect(x.mason.publishPixelBoard(emptyPixelBoard())).toMatch('没有要改');
    const full = emptyPixelBoard().fill(5);
    expect(x.mason.publishPixelBoard(full)).toBeNull();
    expect(x.world.writeVoxelEdit).toHaveBeenCalledTimes(4);
    let board = full;
    const results = Array.from({ length: 6 }, (_, i) => { board = paintPixel(board, i, 0, 1); return x.mason.publishPixelBoard(board); });
    expect(results.slice(0, 5)).toEqual([null, null, null, null, null]);
    expect(results[5]).toMatch('太频繁');
  });
});

describe('建材', () => {
  test('存档损坏时从初始值开始；每日补给与探索各算一次，封顶', () => {
    const now = new Date(2026, 5, 1, 12).getTime();
    expect(parseMaterials({ blocks: NaN }, now).blocks).toBe(START_BLOCKS);
    const today = parseMaterials(undefined, now);
    expect(newDay(today, now)).toBe(today);
    const tomorrow = newDay(visit(today, '1_0'), now + 86_400_000);
    expect(tomorrow).toMatchObject({ blocks: START_BLOCKS + 24 + 64, visited: [] });
    expect(visit(visit(today, '1_0'), '1_0').blocks).toBe(START_BLOCKS + 24);
    expect(earn(today, 1e9).blocks).toBe(MAX_BLOCKS);
  });
  test('进新街区与照看旧物会提示收获；花不起时不扣', () => {
    const m = createMaterials(undefined);
    m.enter('0_0', true); expect(m.blocks()).toBe(START_BLOCKS);
    m.enter('1_0', false); expect(useTownStore.getState().toast).toMatch('建材 +24');
    patchTown({ toast: '旅人带回了记忆' });
    m.earn('remember'); expect(useTownStore.getState().toast).toBe('旅人带回了记忆');
    expect(m.blocks()).toBe(START_BLOCKS + 40);
    expect(m.settle(9_999)).toBe(false); expect(m.settle(40)).toBe(true); expect(m.settle(-1)).toBe(true);
    expect(useTownStore.getState().blocks).toBe(START_BLOCKS + 1);
  });
});
