import * as Y from 'yjs';
import { isEnvelopeShape } from '../crypto/signing.js';
import type { PeerId, SignedEnvelope } from '../adapters/index.js';
import { isSignedClaim } from './claims.js';
import { COLLECTION_LIMITS, type CollectionName } from './constants.js';

export type CrdtCollectionName = CollectionName;
type Loose = Record<string, unknown>;

/** Mutable shared resources may be updated by different authors, unlike authored works. */
export const SHARED_CRDT_COLLECTIONS = ['containers', 'crops', 'animals'] as const;
export type SharedCrdtCollection = (typeof SHARED_CRDT_COLLECTIONS)[number];
const SHARED_COLLECTION_SET = new Set<string>(SHARED_CRDT_COLLECTIONS);

export const isSharedCollection = (collection: CrdtCollectionName): collection is SharedCrdtCollection =>
  SHARED_COLLECTION_SET.has(collection);

/** Extracts the author identity used for per-author CRDT quota accounting. */
export const collectionEntryAuthor = (collection: CrdtCollectionName, raw: unknown): PeerId | null => {
  if (collection === 'nativeAgents') {
    const record = raw as Loose | null;
    return (record?.genesis as Partial<SignedEnvelope<unknown>> | undefined)?.senderPeerId ?? null;
  }
  if (collection === 'nativeSponsors') {
    return isSignedClaim(raw) ? raw.terms.issuerPeerId : null;
  }
  const env = raw as Partial<SignedEnvelope<unknown>> | null;
  return env && isEnvelopeShape(env) ? env.senderPeerId : null;
};

/** Creation timestamp used when pruning one author's own oldest entries. */
export const collectionEntryTimestamp = (collection: CrdtCollectionName, raw: unknown): number => {
  const env = isEnvelopeShape(raw) ? raw : null;
  const payload = (env?.payload ?? raw) as Loose | null;
  if (!payload || typeof payload !== 'object') return env?.timestamp ?? 0;
  const candidates = collection === 'landmarks'
    ? [payload.createdAt, payload.named_at, payload.destroyed_at]
    : [payload.createdAt, payload.created_at, payload.lastMutatedAt, payload.ts, payload.named_at];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
  }
  return env?.timestamp ?? 0;
};

/**
 * Monotonic version used by mutable shared resources:
 * - containers advance `lastMutatedAt` (creation time stays fixed);
 * - crops and animals rewrite `createdAt` on every mutation.
 */
export const collectionEntryRevision = (collection: CrdtCollectionName, raw: unknown): number => {
  const env = isEnvelopeShape(raw) ? raw : null;
  const payload = (env?.payload ?? raw) as Loose | null;
  if (!payload || typeof payload !== 'object') return env?.timestamp ?? 0;
  if (collection === 'containers') {
    const createdAt = typeof payload.createdAt === 'number' && Number.isFinite(payload.createdAt) ? payload.createdAt : 0;
    const lastMutatedAt = typeof payload.lastMutatedAt === 'number' && Number.isFinite(payload.lastMutatedAt) ? payload.lastMutatedAt : 0;
    return Math.max(createdAt, lastMutatedAt);
  }
  return collectionEntryTimestamp(collection, raw);
};

export interface WriteCollectionEntryOptions {
  /** Author used for quota accounting; defaults to the signed envelope sender or record author. */
  author?: PeerId | null;
  /** When false, an over-limit author is rejected instead of pruning their own oldest records. */
  pruneOwn?: boolean;
}

export type WriteCollectionEntryError = 'invalid_collection' | 'author_locked' | 'full_author' | 'full_chunk';
export type WriteCollectionEntryResult =
  | { ok: true; pruned?: string[] }
  | { ok: false; reason: WriteCollectionEntryError };

/** Dismantled / migrated records are protected tombstones: never pruned, exempt from live quotas. */
export const isProtectedTombstone = (collection: CrdtCollectionName, raw: unknown): boolean => {
  if (collection !== 'artifacts' && collection !== 'artifactStates') return false;
  const env = isEnvelopeShape(raw) ? raw : null;
  const payload = (env?.payload ?? raw) as Loose | null;
  if (!payload || typeof payload !== 'object') return false;
  return payload.dismantled === true || (typeof payload.migratedTo === 'string' && payload.migratedTo.length > 0);
};

const tombstonedArtifactIds = (doc: Y.Doc): Set<string> => {
  const ids = new Set<string>();
  for (const raw of doc.getMap<unknown>('artifactStates').values()) {
    if (!isProtectedTombstone('artifactStates', raw)) continue;
    const env = isEnvelopeShape(raw) ? raw : null;
    const payload = (env?.payload ?? raw) as Loose | null;
    if (payload && typeof payload.artifactId === 'string') ids.add(payload.artifactId);
  }
  return ids;
};

const isEntryProtected = (
  collection: CrdtCollectionName,
  raw: unknown,
  tombstonedOriginals: ReadonlySet<string>,
): boolean => {
  if (isProtectedTombstone(collection, raw)) return true;
  if (collection !== 'artifacts' || tombstonedOriginals.size === 0) return false;
  const env = isEnvelopeShape(raw) ? raw : null;
  const payload = (env?.payload ?? raw) as Loose | null;
  return !!payload && typeof payload.artifactId === 'string' && tombstonedOriginals.has(payload.artifactId);
};

/**
 * Single quota-controlled write path shared by browser, daemon, and landmark helpers.
 * - Never evicts another author's entries.
 * - Prunes only the writer's own oldest live entries when over maxPerAuthor (unless pruneOwn:false).
 * - Tombstones never count against live author limits and are never pruned.
 * - Rejects new entries when maxTotal is full (unless replacing an existing key).
 */
export const writeCollectionEntryResult = (
  doc: Y.Doc,
  collection: CrdtCollectionName,
  key: string,
  value: unknown,
  options: WriteCollectionEntryOptions = {},
): WriteCollectionEntryResult => {
  const limit = COLLECTION_LIMITS[collection];
  if (!limit) return { ok: false, reason: 'invalid_collection' };
  const map = doc.getMap<unknown>(collection);
  const author = options.author !== undefined ? options.author : collectionEntryAuthor(collection, value);
  const replacing = map.has(key);
  const existing = map.get(key);
  if (replacing && existing !== undefined) {
    const existingAuthor = collectionEntryAuthor(collection, existing);
    if (author && existingAuthor && existingAuthor !== author) {
      const sharedNewer = isSharedCollection(collection) &&
        collectionEntryRevision(collection, value) > collectionEntryRevision(collection, existing);
      if (!sharedNewer) return { ok: false, reason: 'author_locked' };
    }
  }
  const ownEntries: Array<[string, unknown]> = author
    ? [...map.entries()].filter(([id, raw]) => id !== key && collectionEntryAuthor(collection, raw) === author)
    : [];
  const tombstonedOriginals = collection === 'artifacts' ? tombstonedArtifactIds(doc) : new Set<string>();
  const ownLive = ownEntries.filter(([, raw]) => !isEntryProtected(collection, raw, tombstonedOriginals));
  const incomingTombstone = isProtectedTombstone(collection, value);
  // Tombstones are exempt from the live per-author quota.
  const liveAfter = ownLive.length + (incomingTombstone ? 0 : 1);
  let pruneCount = 0;
  if (liveAfter > limit.maxPerAuthor) {
    if (options.pruneOwn === false) return { ok: false, reason: 'full_author' };
    pruneCount = liveAfter - limit.maxPerAuthor;
    if (ownLive.length < pruneCount) return { ok: false, reason: 'full_author' };
  }
  const totalAfter = map.size + (replacing ? 0 : 1) - pruneCount;
  if (totalAfter > limit.maxTotal) return { ok: false, reason: 'full_chunk' };
  const pruneIds = pruneCount > 0
    ? ownLive
      .sort(([, a], [, b]) => collectionEntryTimestamp(collection, a) - collectionEntryTimestamp(collection, b))
      .slice(0, pruneCount)
      .map(([id]) => id)
    : [];

  doc.transact(() => {
    for (const id of pruneIds) map.delete(id);
    map.set(key, value);
  });
  return pruneIds.length ? { ok: true, pruned: pruneIds } : { ok: true };
};

/** Backwards-compatible boolean wrapper (see writeCollectionEntryResult for precise reasons). */
export const writeCollectionEntry = (
  doc: Y.Doc,
  collection: CrdtCollectionName,
  key: string,
  value: unknown,
  options: WriteCollectionEntryOptions = {},
): boolean => writeCollectionEntryResult(doc, collection, key, value, options).ok;
