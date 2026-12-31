import { kvGet, kvSet } from '../crypto/idb';
import { DEFAULT_ROOM_ID, normalizeRoomId } from '../../packages/core/src/net/relays';

/** Room-namespaced local KV key: `<normalizedRoomId>:<base>`. */
export const roomStorageKey = (base: string, roomId?: string): string =>
  `${normalizeRoomId(roomId)}:${base}`;

/** Legacy bare key used by pre-room-scoping default-town installs. */
export const legacyRoomStorageKey = (base: string): string => base;

/** Reads a room-scoped KV entry; only the default town room falls back to legacy bare keys. */
export const readRoomStorage = async <T>(base: string, roomId?: string): Promise<T | undefined> => {
  const scoped = await kvGet<T>(roomStorageKey(base, roomId));
  if (scoped !== undefined) return scoped;
  if (normalizeRoomId(roomId) === DEFAULT_ROOM_ID) {
    return kvGet<T>(legacyRoomStorageKey(base));
  }
  return undefined;
};

export const writeRoomStorage = (base: string, roomId: string | undefined, value: unknown): Promise<IDBValidKey> =>
  kvSet(roomStorageKey(base, roomId), value);
