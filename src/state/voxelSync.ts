import type { ChunkKey, PeerId, VoxelEditRecord, VoxelTagRecord } from '../types/protocol';
import { chunkAt, chunkCenter } from '../types/world';
import { plotOf } from '../world/layout';
import { VOXEL_CELLS, VOXEL_SIZE, VOXEL_PALETTE, VoxelDelta, voxelIndex } from '../world/voxel';
import { fromBase64, toBase64 } from './base64';
import { t } from '../i18n';

/**
 * 体素编辑的同步规则：每条编辑是一份签名差分记录（RLE base64），
 * 随所在区块的 Y.Doc 传播。合并是纯函数——按 (createdAt, id) 定序逐条应用，
 * 所有客户端对同一份记录集得出同一份地块，无需协商。
 * 防破坏同样是纯函数规则（与 enforceBuildLimits 同思路）：
 * 超过单条格数、单作者频率或单作者存活格数上限的编辑被忽略。
 * 时间戳由作者自报，改过代码的客户端可以分散时间绕过频率限制，但绕不过存活格数上限；
 * 拉黑作者后，他的编辑整体不参与合成，被他覆盖的方块随之恢复。
 */
export const MAX_VOXEL_CELLS_PER_EDIT = 64;
export const VOXEL_EDITS_PER_MINUTE = 60;
export const MAX_VOXEL_CELLS_PER_AUTHOR = 1024;
export const EDIT_WINDOW_MS = 60_000;

export interface PlotCell { x: number; y: number; z: number }
export interface VoxelSpot extends PlotCell { chunk: ChunkKey }
export interface PlotTag extends PlotCell { text: string; authorPeerId: PeerId }
export interface PlotView {
  cells: Uint8Array;
  owners: readonly (PeerId | null)[];
  tags: readonly PlotTag[];
}

/** 地块最小角的世界坐标 */
export const plotOriginOf = (chunk: ChunkKey): { x: number; z: number } => {
  const center = chunkCenter(chunk);
  const plot = plotOf(chunk);
  return { x: center.x + plot.x, z: center.z + plot.z };
};

export const encodeVoxelDelta = (delta: VoxelDelta): string => toBase64(delta.encode());

/** 世界坐标 → 所在地块的格坐标；不在地块内返回 null */
export const voxelAtWorld = (x: number, z: number): { chunk: ChunkKey; x: number; z: number } | null => {
  const chunk = chunkAt({ x, z });
  const origin = plotOriginOf(chunk);
  const gx = Math.floor(x - origin.x);
  const gz = Math.floor(z - origin.z);
  return gx >= 0 && gx < VOXEL_SIZE && gz >= 0 && gz < VOXEL_SIZE ? { chunk, x: gx, z: gz } : null;
};

/** 一列当前最高的实心格 y；整列为空返回 -1 */
export const columnTop = (cells: Uint8Array, x: number, z: number): number => {
  for (let y = VOXEL_SIZE - 1; y >= 0; y -= 1) {
    if (cells[voxelIndex(x, y, z)]) return y;
  }
  return -1;
};

/** 记录对象不可变且会被反复读取，解码结果随对象缓存 */
const decoded = new WeakMap<VoxelEditRecord, VoxelDelta | null>();
const decodeEdit = (record: VoxelEditRecord): VoxelDelta | null => {
  const known = decoded.get(record);
  if (known !== undefined) return known;
  let result: VoxelDelta | null = null;
  try {
    const delta = VoxelDelta.decode(fromBase64(record.delta));
    result = delta.size > 0 && delta.size <= MAX_VOXEL_CELLS_PER_EDIT ? delta : null;
  } catch {
    result = null; // 差分来自不可信邻居：解不开就当没这条，不拖垮整块地
  }
  decoded.set(record, result);
  return result;
};

const byAge = (a: { createdAt: number; id: string }, b: { createdAt: number; id: string }) =>
  a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1);

/**
 * 把一个区块的全部体素编辑记录合成为地块快照。
 * 单作者存活格数按“该作者最后写入且仍实心”的格子计：拆掉或被他人覆盖即释放额度，
 * 正常建造拆改不受影响，囤积刷屏则被顶住。
 */
export const composePlot = (records: readonly VoxelEditRecord[]): Pick<PlotView, 'cells' | 'owners'> => {
  const cells = new Uint8Array(VOXEL_CELLS);
  const owners = new Array<PeerId | null>(VOXEL_CELLS).fill(null);
  const live = new Map<PeerId, number>();
  const history = new Map<PeerId, number[]>();
  const count = (id: PeerId, change: number) => live.set(id, (live.get(id) ?? 0) + change);
  for (const { authorPeerId: author, createdAt, ...rest } of [...records].sort(byAge).map((r) => ({ ...r, delta: decodeEdit(r) }))) {
    if (!rest.delta) continue;
    const recent = (history.get(author) ?? []).filter((t) => createdAt - t < EDIT_WINDOW_MS);
    if (recent.length >= VOXEL_EDITS_PER_MINUTE) continue;
    const entries = rest.delta.entries().map(({ x, y, z, material }) => ({ index: voxelIndex(x, y, z), material }));
    // 先算这条编辑会让作者存活格数净增多少，超限整条忽略（不做部分应用，保持确定性简单）
    const gain = entries.reduce((sum, { index, material }) => sum + Number(material !== 0) - Number(owners[index] === author), 0);
    if (gain > 0 && (live.get(author) ?? 0) + gain > MAX_VOXEL_CELLS_PER_AUTHOR) continue;
    history.set(author, [...recent, createdAt]);
    for (const { index, material } of entries) {
      const previous = owners[index];
      if (previous) count(previous, -1);
      if (material) count(author, 1);
      owners[index] = material ? author : null;
      cells[index] = material;
    }
  }
  return { cells, owners };
};
export const composeVoxelCells = (records: readonly VoxelEditRecord[]): Uint8Array => composePlot(records).cells;

/** 每一格都已被更新的编辑覆盖的旧记录：删掉它们不改变地块的样子 */
export const supersededEdits = (records: readonly VoxelEditRecord[]): string[] => {
  const covered = new Set<number>();
  const dead: string[] = [];
  for (const record of [...records].sort(byAge).reverse()) {
    const indices = decodeEdit(record)?.entries().map(({ x, y, z }) => voxelIndex(x, y, z)) ?? [];
    if (indices.every((i) => covered.has(i))) dead.push(record.id);
    else indices.forEach((i) => covered.add(i));
  }
  return dead;
};

/** 标签归最先写下它的人，别人改不了；方块拆掉后标签随之消失 */
export const composeTags = (records: readonly VoxelTagRecord[], cells: Uint8Array): PlotTag[] => {
  const tags = new Map<number, PlotTag>();
  for (const { cell, text, authorPeerId } of [...records].sort(byAge)) {
    const current = tags.get(cell);
    if (!cells[cell] || (current && current.authorPeerId !== authorPeerId)) continue;
    if (text) tags.set(cell, { x: cell & 15, z: (cell >> 4) & 15, y: (cell >> 8) & 15, text, authorPeerId });
    else tags.delete(cell);
  }
  return [...tags.values()];
};

const MAX_LISTED_MATERIALS = 3;
const MAX_LISTED_TAGS = 6;
/** 用一句话概括地块上有什么，供接了模型的居民读懂；没有方块则为空串 */
export const describePlot = (plot: Pick<PlotView, 'cells' | 'tags'> | undefined): string => {
  if (!plot) return '';
  const counts = new Map<number, number>();
  plot.cells.forEach((m) => m && counts.set(m, (counts.get(m) ?? 0) + 1));
  if (!counts.size) return '';
  const materials = [...counts].sort((a, b) => b[1] - a[1]).slice(0, MAX_LISTED_MATERIALS).map(([m, n]) => t('{0} {1} 格', VOXEL_PALETTE[m]?.name ?? t('方块'), n));
  const tags = plot.tags.slice(0, MAX_LISTED_TAGS).map((t) => t.text);
  return t('用料：{0}{1}', materials.join('、'), tags.length ? t('；标签：{0}', tags.join('、')) : '');
};
