import { kvGet, kvSet } from '../crypto/idb';
import { normalizeRoomId } from '../../packages/core/src/net/relays';

/** v2 room-namespaced local KV key: `v2:<normalizedRoomId>:<base>` (clean break from v1 keys). */
export const roomStorageKey = (base: string, roomId?: string): string =>
  `v2:${normalizeRoomId(roomId)}:${base}`;

/** Reads a v2 room-scoped KV entry. Bare v1 keys are intentionally never consulted (no legacy fallback). */
export const readRoomStorage = async <T>(base: string, roomId?: string): Promise<T | undefined> =>
  kvGet<T>(roomStorageKey(base, roomId));

export const writeRoomStorage = (base: string, roomId: string | undefined, value: unknown): Promise<IDBValidKey> =>
  kvSet(roomStorageKey(base, roomId), value);
