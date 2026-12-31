import * as Y from 'yjs';
import type { ChunkKey } from '../types/protocol';
import { isChunkKey } from '../types/world';
import { fromBase64, toBase64 } from './base64';
import { listStoredChunks, readCold } from './coldStore';
import { DEFAULT_ROOM_ID, normalizeRoomId } from '../../packages/core/src/net/relays';

/** 世界记忆切片：把本机保存的所有区块封装成一个文件。不含身份与私钥。 */

const FORMAT = 'symbiotic-town-memory-slice';
export const MAX_CHUNKS = 625;
const MAX_FILE_CHARS = 60_000_000;
const EMPTY_UPDATE_BYTES = 2;

export const packMemorySlice = async (roomId?: string): Promise<{ json: string; count: number }> => {
  const keys = await listStoredChunks(roomId);
  if (keys.length > MAX_CHUNKS) throw new Error('记忆切片包含的区块过多');
  const chunks: Record<string, string> = {};
  for (const key of keys) {
    const update = await readCold(key, (doc) => Y.encodeStateAsUpdate(doc), roomId);
    if (update.length > EMPTY_UPDATE_BYTES) chunks[key] = toBase64(update);
  }
  return {
    json: JSON.stringify({
      format: FORMAT,
      version: 1,
      createdAt: Date.now(),
      roomId: normalizeRoomId(roomId),
      chunks,
    }),
    count: Object.keys(chunks).length,
  };
};

/** 全部解析成功才返回，避免只载入一半；其中的记录仍会逐条验签后才显示 */
export const parseMemorySlice = (json: string, expectedRoomId?: string): [ChunkKey, Uint8Array][] => {
  if (json.length > MAX_FILE_CHARS) throw new Error('记忆切片太大，无法载入');
  let data: { format?: unknown; chunks?: unknown; roomId?: unknown } | null;
  try {
    data = JSON.parse(json) as typeof data;
  } catch {
    throw new Error('记忆切片不是有效的 JSON');
  }
  if (data?.format !== FORMAT || !data.chunks || typeof data.chunks !== 'object') throw new Error('这不是 TabTown 的记忆切片');
  if (data.roomId !== undefined && typeof data.roomId !== 'string') throw new Error('记忆切片已损坏');
  const declaredRoom = data.roomId === undefined ? DEFAULT_ROOM_ID : normalizeRoomId(data.roomId);
  if (data.roomId !== undefined && (data.roomId.length === 0 || data.roomId.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(data.roomId))) {
    throw new Error('记忆切片已损坏');
  }
  if (expectedRoomId !== undefined && declaredRoom !== normalizeRoomId(expectedRoomId)) {
    throw new Error('记忆切片属于其他房间，无法载入');
  }
  const entries = Object.entries(data.chunks);
  if (entries.length > MAX_CHUNKS) throw new Error('记忆切片包含的区块过多');
  return entries.map(([key, value]) => {
    if (!isChunkKey(key) || typeof value !== 'string') throw new Error('记忆切片已损坏');
    try {
      const update = fromBase64(value);
      Y.applyUpdate(new Y.Doc(), update); // 试合并，损坏的数据在此暴露
      return [key, update];
    } catch {
      throw new Error('记忆切片已损坏');
    }
  });
};
