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
const HISTORY_MAPS = ['props', 'notes', 'knowledge', 'portals'] as const;

const withDoc = async <T>(chunk: ChunkKey, use: (doc: Y.Doc) => T): Promise<T> => {
  const doc = new Y.Doc();
  const persistence = new IndexeddbPersistence(`${DB_PREFIX}${chunk}`, doc);
  try {
    await persistence.whenSynced;
    return use(doc);
  } finally {
    await persistence.destroy(); // 关闭前会等待未完成的写事务
    doc.destroy();
  }
};
export const readCold = withDoc;
export const writeCold = async (chunk: ChunkKey, change: (doc: Y.Doc) => void): Promise<void> => {
  await withDoc(chunk, change);
};

export const listStoredChunks = async (): Promise<ChunkKey[]> =>
  (await indexedDB.databases())
    .map((d) => d.name ?? '')
    .filter((n) => n.startsWith(DB_PREFIX))
    .map((n) => n.slice(DB_PREFIX.length))
    .filter(isChunkKey);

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
