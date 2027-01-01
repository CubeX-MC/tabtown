import type { PeerId } from '../adapters/index.js';
import { COLLECTION_LIMITS, type CollectionName } from './constants.js';

export interface ReadCapOptions<T> {
  collection: CollectionName;
  authorOf: (record: T) => PeerId;
  timestampOf: (record: T) => number;
  idOf: (record: T) => string;
  /** Protected records (tombstones / migration snapshots) bypass live quotas and are never dropped. */
  protectedOf?: (record: T) => boolean;
}

const compareDesc = <T>(opts: ReadCapOptions<T>) => (a: T, b: T): number => {
  const time = opts.timestampOf(b) - opts.timestampOf(a);
  if (time !== 0) return time;
  const aid = opts.idOf(a);
  const bid = opts.idOf(b);
  return aid < bid ? -1 : aid > bid ? 1 : 0;
};

/**
 * Deterministic read-side caps shared by browser and daemon.
 *
 * Inbound signed records are merged verbatim (so Yjs clocks stay intact), but
 * views never expose more than the per-author/total soft limits. Selection is
 * independent of wire/map arrival order and isolates each author, so a flood
 * from one identity cannot occupy every slot and squeeze out other authors.
 */
export const enforceReadCaps = <T>(records: readonly T[], opts: ReadCapOptions<T>): T[] => {
  const limit = COLLECTION_LIMITS[opts.collection];
  if (!limit) return [...records];
  const compare = compareDesc(opts);
  const sorted = [...records].sort(compare);
  const protectedRecords: T[] = [];
  const liveByAuthor = new Map<PeerId, number>();
  const live: T[] = [];
  for (const record of sorted) {
    if (opts.protectedOf?.(record)) {
      protectedRecords.push(record);
      continue;
    }
    const author = opts.authorOf(record);
    const count = liveByAuthor.get(author) ?? 0;
    if (count >= limit.maxPerAuthor) continue;
    liveByAuthor.set(author, count + 1);
    live.push(record);
  }
  const budget = Math.max(0, limit.maxTotal - protectedRecords.length);
  return [...protectedRecords, ...live.slice(0, budget)].sort(compare);
};
