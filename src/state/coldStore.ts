import { chunkStateHash as stateHashOf, isAheadOf } from '../../packages/core/src/net/crdtSync';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';
import type { ChunkDigest, ChunkKey } from '../types/protocol';
import { isChunkKey } from '../types/world';
import { isWitnessRecord } from '../net/validator';
import { stageOf } from './decay';
import { tallyWitnesses } from './overlays';

/** 未在 3×3 窗口内的区块只存在于 IndexedDB；这里按需短暂打开，用完即关。 */

import { DEFAULT_ROOM_ID, normalizeRoomId } from '../../packages/core/src/net/relays';

export const DB_PREFIX = 'town-v2-chunk-';
export const ROOM_DB_PREFIX = 'town-v2-room-';
const HISTORY_MAPS = ['artifacts', 'notes', 'knowledge', 'portals'] as const;

export const sanitizeRoomId = (roomId?: string): string | null => {
  const norm = normalizeRoomId(roomId);
  return norm === DEFAULT_ROOM_ID ? null : norm;
};

/** Default public main room keeps `town-v2-chunk-`; custom `?room=` namespaces to `town-v2-room-<id>-chunk-`. */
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
export { isAheadOf, stateHashOf };

const payloadsIn = (doc: Y.Doc, name: string): unknown[] =>
  [...doc.getMap<{ payload?: unknown } | null>(name).values()].map((env) => env?.payload);

/** 处于虚影期、即将被遗忘的摆件数。只用于播报，不作为任何权限依据，因此不逐条验签 */
const countRuins = (doc: Y.Doc): number => {
  const tallies = tallyWitnesses(payloadsIn(doc, 'witness').filter(isWitnessRecord), 'prop');
  return payloadsIn(doc, 'artifacts')
    .filter((a): a is { propKind?: string; artifactId?: string; createdAt?: number } => !!a && typeof a === 'object' && typeof (a as { propKind?: unknown }).propKind === 'string')
    .filter((a) => {
      const id = String(a.artifactId ?? '').replace(/^prop_/, '');
      return stageOf({ createdAt: a.createdAt ?? 0, lastWitnessedAt: tallies.get(id)?.lastAt }) === 'phantom';
    }).length;
};

export const digestDoc = (chunk: ChunkKey, doc: Y.Doc): ChunkDigest => ({
  chunk,
  propCount: Math.min(doc.getMap('artifacts').size, 300),
  stateHash: stateHashOf(doc),
  updatedAt: Date.now(),
  ruinCount: Math.min(countRuins(doc), 300),
});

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
