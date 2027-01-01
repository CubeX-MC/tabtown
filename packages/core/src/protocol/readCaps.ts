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

/** Anyone may be the last signer of a plot or animal, so a per-author cap would hide live records. */
const UNOWNED_COLLECTIONS = new Set<CollectionName>(['crops', 'animals']);

/** Round-robin selection: when slots run out, every author keeps an equal share. */
export const takeFairShare = <T>(groups: readonly (readonly T[])[], max: number): T[] => {
  const total = groups.reduce((sum, group) => sum + group.length, 0);
  if (total <= max) return groups.flat();
  const picked: T[] = [];
  for (let round = 0; picked.length < max; round += 1) {
    for (const group of groups) {
      if (round < group.length && picked.length < max) picked.push(group[round]!);
    }
  }
  return picked;
};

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
  const maxPerAuthor = UNOWNED_COLLECTIONS.has(opts.collection) ? limit.maxTotal : limit.maxPerAuthor;
  const liveByAuthor = new Map<PeerId, T[]>();
  for (const record of sorted) {
    if (opts.protectedOf?.(record)) {
      protectedRecords.push(record);
      continue;
    }
    const author = opts.authorOf(record);
    const own = liveByAuthor.get(author) ?? [];
    if (own.length >= maxPerAuthor) continue;
    liveByAuthor.set(author, [...own, record]);
  }
  const groups = [...liveByAuthor.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, own]) => own);
  return [...protectedRecords, ...takeFairShare(groups, limit.maxTotal)].sort(compare);
};
