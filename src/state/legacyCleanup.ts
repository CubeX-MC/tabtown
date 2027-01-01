import { kvDeleteWhere } from '../crypto/idb';
import { chunkDbPrefix } from './coldStore';

/** Pre-P5 browser keys/databases. They are deleted silently and never read or migrated. */
export const LEGACY_V1_DB_PREFIXES = ['town-v1-chunk-', 'town-v1-room-'] as const;
export const LEGACY_V1_LOCAL_PREFIXES = ['tabtown-player-v1:', 'tabtown-output-redeemed:'] as const;
const LEGACY_V1_ROOM_BASES = new Set(['backpack', 'claims', 'materials', 'reputation']);

export const isLegacyV1DatabaseName = (name: string): boolean =>
  LEGACY_V1_DB_PREFIXES.some((prefix) => name.startsWith(prefix));

/**
 * Legacy v1 chunk-database prefix for one room. v1 shared v2's room namespacing
 * (`town-v1-chunk-` for the main room, `town-v1-room-<id>-chunk-` for custom rooms),
 * so only the version token differs. Used exclusively by `wipeLocalWorld` to remove
 * v1 residue for a targeted room; legacy DBs are never opened for reads.
 */
export const legacyV1ChunkDbPrefixForRoom = (roomId?: string): string =>
  chunkDbPrefix(roomId).replace(/^town-v2/, 'town-v1');

export const isLegacyV1LocalKey = (key: string): boolean =>
  LEGACY_V1_LOCAL_PREFIXES.some((prefix) => key.startsWith(prefix));

/** Old room KV keys were `<roomId>:<base>`; pre-room installs used the bare base key. */
export const isLegacyV1KvKey = (key: string): boolean => {
  if (LEGACY_V1_ROOM_BASES.has(key)) return true;
  const colon = key.indexOf(':');
  if (colon <= 0) return false;
  const room = key.slice(0, colon);
  const base = key.slice(colon + 1);
  return /^[a-z0-9_-]+$/i.test(room) && LEGACY_V1_ROOM_BASES.has(base);
};

const deleteDatabaseBestEffort = (name: string): Promise<void> =>
  new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });

export const legacyV1DatabaseNames = async (): Promise<string[]> => {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return [];
  try {
    return (await indexedDB.databases()).map((d) => d.name ?? '').filter(isLegacyV1DatabaseName);
  } catch {
    return [];
  }
};

/**
 * Silent boot-time cleanup of v1 residue: old player/packet localStorage keys, old
 * room KV rows and the old per-chunk IndexedDB databases. No migration layer and no UI.
 */
export const cleanupLegacyV1Storage = async (): Promise<void> => {
  try {
    const ls = globalThis.localStorage;
    if (ls) {
      const stale: string[] = [];
      for (let i = 0; i < ls.length; i += 1) {
        const key = ls.key(i);
        if (key && isLegacyV1LocalKey(key)) stale.push(key);
      }
      stale.forEach((key) => ls.removeItem(key));
    }
  } catch {
    /* private mode / quota: best effort */
  }
  try {
    await kvDeleteWhere(isLegacyV1KvKey);
  } catch {
    /* IndexedDB unavailable: best effort */
  }
  await Promise.all((await legacyV1DatabaseNames()).map(deleteDatabaseBestEffort));
};
