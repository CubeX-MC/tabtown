import * as Y from 'yjs';
import type { ChunkKey } from '../types/protocol';
import { isChunkKey } from '../types/world';
import { fromBase64, toBase64 } from './base64';
import { listStoredChunks, readCold } from './coldStore';

/** 世界记忆切片：把本机保存的所有区块封装成一个文件。不含身份与私钥。 */

const FORMAT = 'symbiotic-town-memory-slice';
const MAX_CHUNKS = 625;
const MAX_FILE_CHARS = 60_000_000;
const EMPTY_UPDATE_BYTES = 2;

export const packMemorySlice = async (): Promise<{ json: string; count: number }> => {
  const chunks: Record<string, string> = {};
  for (const key of await listStoredChunks()) {
    const update = await readCold(key, (doc) => Y.encodeStateAsUpdate(doc));
    if (update.length > EMPTY_UPDATE_BYTES) chunks[key] = toBase64(update);
  }
  return { json: JSON.stringify({ format: FORMAT, version: 1, createdAt: Date.now(), chunks }), count: Object.keys(chunks).length };
};

/** 全部解析成功才返回，避免只载入一半；其中的记录仍会逐条验签后才显示 */
export const parseMemorySlice = (json: string): [ChunkKey, Uint8Array][] => {
  if (json.length > MAX_FILE_CHARS) throw new Error('记忆切片太大，无法载入');
  let data: { format?: unknown; chunks?: unknown } | null;
  try {
    data = JSON.parse(json) as typeof data;
  } catch {
    throw new Error('记忆切片不是有效的 JSON');
  }
  if (data?.format !== FORMAT || !data.chunks || typeof data.chunks !== 'object') throw new Error('这不是 TabTown 的记忆切片');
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
