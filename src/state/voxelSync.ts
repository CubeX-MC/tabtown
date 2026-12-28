import type { PeerId, VoxelEditRecord } from '../types/protocol';
import { VOXEL_CELLS, VOXEL_SIZE, VoxelDelta, voxelIndex } from '../world/voxel';
import { fromBase64, toBase64 } from './base64';

/**
 * 体素编辑的同步规则：每条编辑是一份签名差分记录（RLE base64），
 * 随所在区块的 Y.Doc 传播。合并是纯函数——按 (createdAt, id) 定序逐条应用，
 * 所有客户端对同一份记录集得出同一份地块，无需协商。
 * 防 griefing 同样是纯函数规则（与 enforceBuildLimits 同思路）：
 * 超过单条格数、单作者频率或单作者存活格数上限的编辑被忽略，
 * 伪造时间戳也刷不出额外额度，因为顺序与窗口都由记录自身决定。
 */
export const MAX_VOXEL_CELLS_PER_EDIT = 64;
export const VOXEL_EDITS_PER_MINUTE = 60;
export const MAX_VOXEL_CELLS_PER_AUTHOR = 1024;
const EDIT_WINDOW_MS = 60_000;

/** 中心区块东南草坪（已围栏、禁摆件）即体素地块：世界坐标 [11,27)×[10,26)，16×16 */
export const VOXEL_PLOT_ORIGIN = { x: 11, z: 10 } as const;

export const encodeVoxelDelta = (delta: VoxelDelta): string => toBase64(delta.encode());

/** 世界坐标 → 地块内格坐标；不在地块内返回 null */
export const voxelAtWorld = (x: number, z: number): { x: number; z: number } | null => {
  const gx = Math.floor(x - VOXEL_PLOT_ORIGIN.x);
  const gz = Math.floor(z - VOXEL_PLOT_ORIGIN.z);
  return gx >= 0 && gx < VOXEL_SIZE && gz >= 0 && gz < VOXEL_SIZE ? { x: gx, z: gz } : null;
};

/** 一列当前最高的实心格 y；整列为空返回 -1 */
export const columnTop = (cells: Uint8Array, x: number, z: number): number => {
  for (let y = VOXEL_SIZE - 1; y >= 0; y -= 1) {
    if (cells[voxelIndex(x, y, z)]) return y;
  }
  return -1;
};

const decodeEdit = (record: VoxelEditRecord): VoxelDelta | null => {
  try {
    const delta = VoxelDelta.decode(fromBase64(record.delta));
    return delta.size > 0 && delta.size <= MAX_VOXEL_CELLS_PER_EDIT ? delta : null;
  } catch {
    return null; // 差分来自不可信邻居：解不开就当没这条，不拖垮整块地
  }
};

/**
 * 把一个区块的全部体素编辑记录合成为 4096 字节地块快照。
 * 单作者存活格数按“该作者最后写入且仍实心”的格子计：拆掉或被他人覆盖即释放额度，
 * 正常建造拆改不受影响，囤积刷屏则被顶住。
 */
export const composeVoxelCells = (records: readonly VoxelEditRecord[]): Uint8Array => {
  const cells = new Uint8Array(VOXEL_CELLS);
  const owner = new Array<PeerId | null>(VOXEL_CELLS).fill(null);
  const liveByAuthor = new Map<PeerId, number>();
  const history = new Map<PeerId, number[]>();
  const ordered = [...records].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  for (const record of ordered) {
    const delta = decodeEdit(record);
    if (!delta) continue;
    const recent = (history.get(record.authorPeerId) ?? []).filter((t) => record.createdAt - t < EDIT_WINDOW_MS);
    if (recent.length >= VOXEL_EDITS_PER_MINUTE) continue;
    // 先算这条编辑会让作者存活格数净增多少，超限整条忽略（不做部分应用，保持确定性简单）
    let gain = 0;
    for (const entry of delta.entries()) {
      const index = voxelIndex(entry.x, entry.y, entry.z);
      if (entry.material !== 0 && owner[index] !== record.authorPeerId) gain += 1;
    }
    if ((liveByAuthor.get(record.authorPeerId) ?? 0) + gain > MAX_VOXEL_CELLS_PER_AUTHOR) continue;
    history.set(record.authorPeerId, [...recent, record.createdAt]);
    for (const entry of delta.entries()) {
      const index = voxelIndex(entry.x, entry.y, entry.z);
      const prevOwner = owner[index];
      if (prevOwner && prevOwner !== record.authorPeerId) {
        liveByAuthor.set(prevOwner, (liveByAuthor.get(prevOwner) ?? 1) - 1);
      }
      if (entry.material === 0) {
        if (prevOwner === record.authorPeerId) {
          liveByAuthor.set(record.authorPeerId, (liveByAuthor.get(record.authorPeerId) ?? 1) - 1);
        }
        owner[index] = null;
      } else if (prevOwner !== record.authorPeerId) {
        liveByAuthor.set(record.authorPeerId, (liveByAuthor.get(record.authorPeerId) ?? 0) + 1);
        owner[index] = record.authorPeerId;
      }
      cells[index] = entry.material;
    }
  }
  return cells;
};
