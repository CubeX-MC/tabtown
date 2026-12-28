import type { ActorRuntime } from '../state/actors';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import {
  columnTop, composePlot, composeTags, EDIT_WINDOW_MS, encodeVoxelDelta, MAX_VOXEL_CELLS_PER_AUTHOR, MAX_VOXEL_CELLS_PER_EDIT, plotOriginOf,
  VOXEL_EDITS_PER_MINUTE, voxelAtWorld, type PlotView, type VoxelSpot,
} from '../state/voxelSync';
import type { ChunkView, YjsWorld } from '../state/yjsWorld';
import type { ChunkKey, PeerId, VoxelEditRecord, VoxelTagRecord } from '../types/protocol';
import { chunkAt, MAX_PROP_LABEL, PREFABS } from '../types/world';
import { PLOT_SIZE, setPlotWalls } from '../world/layout';
import { pixelBoardChanges, type PixelBoard } from '../world/pixelBoard';
import { VOXEL_CELLS, VOXEL_SIZE, VoxelDelta, voxelIndex, type VoxelEntry } from '../world/voxel';
import { addCells, cellOnFace, floodPlane, isInPlot, type GridCell, type VoxelHit } from '../world/voxelPick';
import type { Materials } from './materials';
import { playEffect } from './sounds';
import { t } from '../i18n';

const REACH_M = 24;
/** 连续点击与拖动合并成一条记录再提交，省下频率额度 */
const COMMIT_MS = 1_200;
/** 给手动搭建留余量，画板不能一次用光额度 */
const PIXELS_PER_MINUTE = 6;
/** 人的身高：脚下与头顶以上可以放方块 */
const BODY_HEIGHT_M = 1.7;
const BODY_M = 0.8;

export const EMPTY_PLOT: PlotView = { cells: new Uint8Array(VOXEL_CELLS), owners: [], tags: [] };

export interface MasonDeps {
  world: YjsWorld;
  peerId: PeerId;
  self: ActorRuntime;
  isHidden: (id: PeerId) => boolean;
  materials: Materials;
}

interface Composed { voxels: VoxelEditRecord[]; tags: VoxelTagRecord[]; view: PlotView }
/** 还没写进世界的改动，先画在自己眼前 */
interface Pending { chunk: ChunkKey; cells: Map<number, VoxelEntry> }
/** 一次按下到松开；拖动只在起手那一面上延伸，不会越叠越高 */
interface Gesture { chunk: ChunkKey; face: VoxelHit; isMoved: boolean; material: number }

const isSame = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((v, i) => v === b[i]);
const opposite = ({ x, y, z }: GridCell): GridCell => ({ x: -x, y: -y, z: -z });
const wallsOf = (cells: Uint8Array): Uint8Array | null => (cells.some(Boolean) ? cells : null);

/** 方块地块：把签名记录合成为眼前的样子，并把搭建动作写回去 */
export const createMason = ({ world, peerId, self, isHidden, materials }: MasonDeps) => {
  const composed = new Map<ChunkKey, Composed>();
  let pending: Pending | null = null;
  let gesture: Gesture | null = null;
  let commitTimer: ReturnType<typeof setTimeout> | undefined;
  let editedAt: number[] = [];
  let paintedAt: number[] = [];
  let lastStamp = 0;
  /** 合成按时间定序，同一毫秒内的两次编辑也必须分出先后 */
  const stamp = (now: number): number => {
    lastStamp = Math.max(now, lastStamp + 1);
    return lastStamp;
  };

  // ---------- 读 ----------
  const compose = (chunk: ChunkKey, source: Pick<ChunkView, 'voxels' | 'voxelTags'>): PlotView => {
    const voxels = source.voxels.filter((r) => !isHidden(r.authorPeerId));
    const tags = source.voxelTags.filter((r) => !isHidden(r.authorPeerId));
    const known = composed.get(chunk);
    if (known && isSame(known.voxels, voxels) && isSame(known.tags, tags)) return known.view;
    if (!voxels.length) {
      composed.delete(chunk);
      return EMPTY_PLOT;
    }
    const plot = composePlot(voxels);
    const view = { ...plot, tags: composeTags(tags, plot.cells) };
    composed.set(chunk, { voxels, tags, view });
    return view;
  };
  const withPending = (chunk: ChunkKey, view: PlotView): PlotView => {
    if (pending?.chunk !== chunk) return view;
    const cells = view.cells.slice();
    pending.cells.forEach(({ material }, index) => { cells[index] = material; });
    return { ...view, cells };
  };
  const plotAt = (chunk: ChunkKey): PlotView => useTownStore.getState().plots[chunk] ?? EMPTY_PLOT;
  const show = (chunk: ChunkKey) => {
    const view = withPending(chunk, compose(chunk, world.view(chunk)));
    patchTown((s) => ({ plots: { ...s.plots, [chunk]: view } }));
    setPlotWalls(chunk, wallsOf(view.cells));
  };
  const sync = () => {
    const { plots, window } = useTownStore.getState();
    const next = Object.fromEntries(window
      .map((chunk) => [chunk, withPending(chunk, compose(chunk, world.view(chunk)))] as const)
      .filter(([, view]) => view !== EMPTY_PLOT)) as Record<ChunkKey, PlotView>;
    const keys = Object.keys(next) as ChunkKey[];
    const old = Object.keys(plots) as ChunkKey[];
    if (keys.length === old.length && keys.every((k) => plots[k] === next[k])) return;
    [...composed.keys()].filter((k) => !next[k]).forEach((k) => composed.delete(k));
    old.filter((k) => !next[k]).forEach((k) => setPlotWalls(k, null));
    keys.filter((k) => plots[k] !== next[k]).forEach((k) => setPlotWalls(k, wallsOf(next[k]!.cells)));
    patchTown({ plots: next });
  };

  // ---------- 规则 ----------
  const editsLeft = (now: number): number => {
    editedAt = editedAt.filter((t) => now - t < EDIT_WINDOW_MS);
    return VOXEL_EDITS_PER_MINUTE - editedAt.length;
  };
  const spotCenter = ({ chunk, x, z }: Omit<VoxelSpot, 'y'>) => {
    const origin = plotOriginOf(chunk);
    return { x: origin.x + x + 0.5, z: origin.z + z + 0.5 };
  };
  const isFar = (spot: Omit<VoxelSpot, 'y'>): boolean => {
    const at = spotCenter(spot);
    return Math.hypot(at.x - self.pos.x, at.z - self.pos.z) > REACH_M;
  };
  /** 摆件或自己站着的地方不能塞方块 */
  const isOccupied = (chunk: ChunkKey, { x, y, z }: GridCell): boolean => {
    const at = spotCenter({ chunk, x, z });
    if (y + 1 > self.pos.y + 0.05 && y < self.pos.y + BODY_HEIGHT_M && Math.hypot(at.x - self.pos.x, at.z - self.pos.z) < BODY_M) return true;
    return world.view(chunk).props.some((p) => Math.hypot(p.pos.x - at.x, p.pos.z - at.z) < PREFABS[p.prefabId].radius + 0.5);
  };
  const costOf = (chunk: ChunkKey, entries: readonly VoxelEntry[]): number => {
    const { cells, owners } = compose(chunk, world.view(chunk));
    return entries.reduce((sum, e) => {
      const index = voxelIndex(e.x, e.y, e.z);
      const wasSolid = cells[index] !== 0;
      if (e.material) return sum + Number(!wasSolid);
      return sum - Number(wasSolid && owners[index] === peerId); // 只有拆自己的才退回建材
    }, 0);
  };
  const liveCells = (chunk: ChunkKey) => compose(chunk, world.view(chunk)).owners.reduce((n, id) => n + Number(id === peerId), 0);

  /** 写入一批改动；返回错误说明，成功为 null */
  const write = (chunk: ChunkKey, entries: readonly VoxelEntry[]): string | null => {
    const now = Date.now();
    const batches = Math.ceil(entries.length / MAX_VOXEL_CELLS_PER_EDIT);
    if (batches > editsLeft(now)) return t('搭得太快了，稍等一下');
    if (!world.openChunks().includes(chunk)) return t('区块尚未载入，请稍后再试');
    const solid = entries.filter((e) => e.material).length;
    if (solid && liveCells(chunk) + solid > MAX_VOXEL_CELLS_PER_AUTHOR) return t('你在这块地上最多保留 {0} 格', MAX_VOXEL_CELLS_PER_AUTHOR);
    const cost = costOf(chunk, entries);
    if (!materials.settle(cost)) return t('建材不够，还差 {0}。去新街区走走，或照看褪色的东西', cost - materials.blocks());
    for (let i = 0; i < batches; i += 1) {
      const delta = new VoxelDelta();
      entries.slice(i * MAX_VOXEL_CELLS_PER_EDIT, (i + 1) * MAX_VOXEL_CELLS_PER_EDIT).forEach((e) => delta.set(e));
      world.writeVoxelEdit(chunk, { id: crypto.randomUUID(), delta: encodeVoxelDelta(delta), authorPeerId: peerId, createdAt: stamp(now) });
      editedAt.push(now);
    }
    return null;
  };

  // ---------- 笔画 ----------
  const flush = () => {
    clearTimeout(commitTimer);
    commitTimer = undefined;
    const done = pending;
    pending = null;
    if (!done) return;
    const { cells } = compose(done.chunk, world.view(done.chunk));
    const changes = [...done.cells.values()].filter((e) => cells[voxelIndex(e.x, e.y, e.z)] !== e.material);
    const problem = changes.length ? write(done.chunk, changes) : null;
    if (problem) showToast(problem);
    show(done.chunk);
  };
  const paint = (chunk: ChunkKey, cell: GridCell, material: number) => {
    if (pending && pending.chunk !== chunk) flush();
    pending ??= { chunk, cells: new Map() };
    pending.cells.set(voxelIndex(cell.x, cell.y, cell.z), { ...cell, material });
    commitTimer ??= setTimeout(flush, COMMIT_MS);
    if (pending.cells.size >= MAX_VOXEL_CELLS_PER_EDIT) flush();
  };
  const isSolidAt = (chunk: ChunkKey, c: GridCell) => isInPlot(c) && plotAt(chunk).cells[voxelIndex(c.x, c.y, c.z)] !== 0;

  /** 画一格；不合适时返回原因 */
  const dab = (chunk: ChunkKey, cell: GridCell, material: number): string | null => {
    if (isFar({ chunk, ...cell })) return t('太远了，走近一点再搭');
    if (material && !isSolidAt(chunk, cell) && isOccupied(chunk, cell)) return t('这里已经有东西了');
    paint(chunk, cell, material);
    return null;
  };
  const fill = (chunk: ChunkKey, hit: VoxelHit, from: GridCell, material: number): string | null => {
    if (isFar({ chunk, ...from })) return t('太远了，走近一点再搭');
    const back = opposite(hit.normal);
    const isSupported = (c: GridCell) => isSolidAt(chunk, addCells(c, back)) || (hit.normal.y === 1 && c.y === 0);
    const accepts = material
      ? (c: GridCell) => !isSolidAt(chunk, c) && isSupported(c) && !isOccupied(chunk, c)
      : (c: GridCell) => isSolidAt(chunk, c) && !isSolidAt(chunk, addCells(c, hit.normal));
    const cells = floodPlane(from, hit.normal, accepts, MAX_VOXEL_CELLS_PER_EDIT);
    cells.forEach((c) => paint(chunk, c, material));
    return cells.length ? null : t('这里已经有东西了');
  };

  /** 给一块方块写上用途；空文本撤下自己的标签 */
  const tag = (chunk: ChunkKey, cell: GridCell, rawText: string): string | null => {
    const text = rawText.trim().slice(0, MAX_PROP_LABEL);
    const { cells, tags } = plotAt(chunk);
    if (isFar({ chunk, ...cell })) return t('太远了，走近一点再写');
    if (!cells[voxelIndex(cell.x, cell.y, cell.z)]) return t('先搭一块方块，再给它写标签');
    const current = tags.find((t) => t.x === cell.x && t.y === cell.y && t.z === cell.z);
    if (current && current.authorPeerId !== peerId) return t('这块方块上已经有别人写的标签');
    if (!text && !current) return t('先在下面写几个字');
    if (editsLeft(Date.now()) < 1) return t('写得太快了，稍等一下');
    const isWritten = world.writeVoxelTag(chunk, { id: crypto.randomUUID(), cell: voxelIndex(cell.x, cell.y, cell.z), text, authorPeerId: peerId, createdAt: Date.now() });
    if (!isWritten) return t('区块尚未载入，请稍后再试');
    editedAt.push(Date.now());
    return null;
  };

  return {
    sync,
    plotAt,
    /** 按下：按当前画笔搭、拆、铺或写标签；override 指定材质，0 为拆 */
    begin: (chunk: ChunkKey, hit: VoxelHit, override?: number) => {
      const { buildMaterial, buildBrush: brush, buildTag } = useTownStore.getState();
      const material = override ?? buildMaterial;
      gesture = null;
      if (brush === 'tag') {
        const problem = hit.solid ? tag(chunk, hit.solid, buildTag) : t('先点一块方块');
        return showToast(problem ?? (buildTag.trim() ? t('标签写好了') : t('标签撤下了')));
      }
      const from = material ? hit.empty : hit.solid;
      if (!from) return showToast(material ? t('到地块边上了') : t('这里没有可以拆的方块'));
      const problem = brush === 'fill' ? fill(chunk, hit, from, material) : dab(chunk, from, material);
      show(chunk);
      if (problem) return showToast(problem);
      playEffect(material ? 'place' : 'break');
      if (brush === 'single') gesture = { chunk, face: hit, isMoved: false, material };
    },
    /** 拖动：视线（相对地块原点）扫过的格子，都在起手的那一面上 */
    drag: (origin: GridCell, dir: GridCell) => {
      if (!gesture) return;
      const { chunk, face, material } = gesture;
      const cell = cellOnFace(face, material !== 0, origin, dir);
      if (!cell || isSolidAt(chunk, cell) === (material !== 0)) return;
      gesture = { ...gesture, isMoved: true };
      dab(chunk, cell, material);
      show(chunk);
    },
    /** 按住不动：沿着点中的那一面继续往外搭，或往里拆 */
    hold: () => {
      if (!gesture || gesture.isMoved) return;
      const { chunk, face, material } = gesture;
      const isPlacing = material !== 0;
      const from = isPlacing ? face.empty : face.solid;
      const next = from && addCells(from, isPlacing ? face.normal : opposite(face.normal));
      if (!next || !isInPlot(next) || isSolidAt(chunk, next) === isPlacing) return;
      if (dab(chunk, next, material)) return;
      gesture = { ...gesture, face: { ...face, ...(isPlacing ? { empty: next } : { solid: next }) } };
      show(chunk);
    },
    end: () => {
      gesture = null;
    },
    flush,
    /** 不经视线拾取、直接在某一列顶上搭或拆 */
    stackAt: (x: number, z: number): string | null => {
      const spot = voxelAtWorld(x, z);
      if (!spot) return t('方块只能搭在木框围出的地块里');
      if (isFar(spot)) return t('太远了，走近一点再搭');
      flush();
      const { buildMaterial: material } = useTownStore.getState();
      const top = columnTop(plotAt(spot.chunk).cells, spot.x, spot.z);
      const cell = { x: spot.x, y: material ? top + 1 : top, z: spot.z };
      if (cell.y < 0) return t('这一列已经空了');
      if (cell.y >= VOXEL_SIZE) return t('这一列搭到顶了（{0} 格）', VOXEL_SIZE);
      if (material && isOccupied(spot.chunk, cell)) return t('这里已经有东西了');
      const problem = write(spot.chunk, [{ ...cell, material }]);
      show(spot.chunk);
      return problem;
    },
    /** 把 16×16 像素画立到所在地块远边的墙上，只发改动的格子 */
    publishPixelBoard: (board: PixelBoard): string | null => {
      const chunk = chunkAt(self.pos);
      const origin = plotOriginOf(chunk);
      const near = (v: number, min: number) => Math.min(Math.max(v, min), min + PLOT_SIZE);
      if (Math.hypot(self.pos.x - near(self.pos.x, origin.x), self.pos.z - near(self.pos.z, origin.z)) > REACH_M) return t('走近方块地块再立画');
      flush();
      const { cells } = plotAt(chunk);
      const changes = pixelBoardChanges(board, cells);
      if (!changes.length) return t('画板和墙上现在一样，没有要改的');
      if (changes.some((e) => e.material && !cells[voxelIndex(e.x, e.y, e.z)] && isOccupied(chunk, e))) return t('画墙的位置有摆件或站着人，挪开再试');
      const now = Date.now();
      paintedAt = paintedAt.filter((t) => now - t < EDIT_WINDOW_MS);
      if (paintedAt.length >= PIXELS_PER_MINUTE) return t('立画太频繁了，稍等一下');
      const problem = write(chunk, changes);
      if (problem) return problem;
      paintedAt = [...paintedAt, now];
      world.addLog(chunk, { id: crypto.randomUUID(), text: t('{0} 在方块地上立了一幅像素画', self.name), authorPeerId: peerId, createdAt: now });
      show(chunk);
      return null;
    },
    tag,
    /** 供 AI 居民与自动化工具直接放置/拆除地块内体素，遵守完全相同的边界、占用、配额与建材规则 */
    placeVoxelAt: (chunk: ChunkKey, x: number, y: number, z: number, material: number): string | null => {
      const cell = { x, y, z };
      if (!isInPlot(cell) || !Number.isInteger(material) || material < 0 || material > 15) return t('体素坐标或材质无效');
      if (isFar({ chunk, ...cell })) return t('太远了，走近一点再搭');
      if (material > 0 && !isSolidAt(chunk, cell) && isOccupied(chunk, cell)) return t('这里已经有东西了');
      flush();
      const problem = write(chunk, [{ ...cell, material }]);
      show(chunk);
      return problem;
    },
    /** 摆件不能压在方块上 */
    isBuiltOver: (x: number, z: number, radius: number): boolean => {
      const chunk = chunkAt({ x, z });
      const view = compose(chunk, world.view(chunk));
      if (view === EMPTY_PLOT) return false;
      const origin = plotOriginOf(chunk);
      return view.cells.some((m, i) => m !== 0 && Math.hypot(origin.x + (i & 15) + 0.5 - x, origin.z + ((i >> 4) & 15) + 0.5 - z) < radius + 0.6);
    },
    close: () => {
      gesture = null;
      flush();
      (Object.keys(useTownStore.getState().plots) as ChunkKey[]).forEach((k) => setPlotWalls(k, null));
    },
  };
};
export type Mason = ReturnType<typeof createMason>;
