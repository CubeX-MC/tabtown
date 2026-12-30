import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';
import type { ChunkDigest, ChunkKey } from '../types/protocol';
import { isChunkKey } from '../types/world';
import { isPlacedProp, isWitnessRecord } from '../net/validator';
import { stageOf } from './decay';
import { tallyWitnesses } from './overlays';

/** 未在 3×3 窗口内的区块只存在于 IndexedDB；这里按需短暂打开，用完即关。 */

export const DB_PREFIX = 'town-v1-chunk-';
export const ROOM_DB_PREFIX = 'town-v1-room-';
const HISTORY_MAPS = ['props', 'notes', 'knowledge', 'portals'] as const;

export const sanitizeRoomId = (roomId?: string): string | null => {
  const clean = roomId?.trim() ?? '';
  if (!clean || clean === 'main' || clean === 'default') return null;
  const safe = clean.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  return safe || null;
};

/** Default public main room keeps `town-v1-chunk-`; custom `?room=` namespaces to `town-v1-room-<id>-chunk-`. */
export const chunkDbPrefix = (roomId?: string): string => {
  const safe = sanitizeRoomId(roomId);
  return safe ? `${ROOM_DB_PREFIX}${safe}-chunk-` : DB_PREFIX;
};

export const chunkDbName = (chunk: ChunkKey, roomId?: string): string =>
  `${chunkDbPrefix(roomId)}${chunk}`;

const withDoc = async <T>(chunk: ChunkKey, use: (doc: Y.Doc) => T, roomId?: string): Promise<T> => {
  const doc = new Y.Doc();
  const persistence = new IndexeddbPersistence(chunkDbName(chunk, roomId), doc);
  try {
    await persistence.whenSynced;
    return use(doc);
  } finally {
    await persistence.destroy(); // 关闭前会等待未完成的写事务
    doc.destroy();
  }
};
export const readCold = withDoc;
export const writeCold = async (chunk: ChunkKey, change: (doc: Y.Doc) => void, roomId?: string): Promise<void> => {
  await withDoc(chunk, change, roomId);
};

export const listStoredChunks = async (roomId?: string): Promise<ChunkKey[]> => {
  const prefix = chunkDbPrefix(roomId);
  return (await indexedDB.databases())
    .map((d) => d.name ?? '')
    .filter((n) => n.startsWith(prefix))
    .map((n) => n.slice(prefix.length))
    .filter(isChunkKey);
};

/** 状态向量哈希：与客户端插入顺序无关，两份副本一致则哈希一致 */
export const stateHashOf = (doc: Y.Doc): string => {
  const clocks = [...Y.decodeStateVector(Y.encodeStateVector(doc))].sort(([a], [b]) => a - b);
  return bytesToHex(sha256(utf8ToBytes(clocks.map(([id, clock]) => `${id}:${clock}`).join(',')))).slice(0, 32);
};

const payloadsIn = (doc: Y.Doc, name: string): unknown[] =>
  [...doc.getMap<{ payload?: unknown } | null>(name).values()].map((env) => env?.payload);

/** 处于虚影期、即将被遗忘的摆件数。只用于播报，不作为任何权限依据，因此不逐条验签 */
const countRuins = (doc: Y.Doc): number => {
  const tallies = tallyWitnesses(payloadsIn(doc, 'witness').filter(isWitnessRecord), 'prop');
  return payloadsIn(doc, 'props').filter(isPlacedProp)
    .filter((p) => stageOf({ createdAt: p.createdAt, lastWitnessedAt: tallies.get(p.id)?.lastAt }) === 'phantom').length;
};

export const digestDoc = (chunk: ChunkKey, doc: Y.Doc): ChunkDigest => ({
  chunk,
  propCount: Math.min(doc.getMap('props').size, 300),
  stateHash: stateHashOf(doc),
  updatedAt: Date.now(),
  ruinCount: Math.min(countRuins(doc), 300),
});

/** 两个状态向量相比，remote 是否有 local 还没见过的内容 */
export const isAheadOf = (remote: Map<number, number>, local: Map<number, number>): boolean =>
  [...remote].some(([client, clock]) => clock > (local.get(client) ?? 0));

/** 早于某一时刻创建的记录 ID，用于区分“被带回的历史”与“正在发生的编辑” */
export const historyKeys = (doc: Y.Doc, before: number): Set<string> => {
  const keys = new Set<string>();
  for (const name of HISTORY_MAPS) {
    for (const [id, env] of doc.getMap<{ payload?: { createdAt?: unknown } } | null>(name).entries()) {
      if (Number(env?.payload?.createdAt) < before) keys.add(id);
    }
  }
  return keys;
};
