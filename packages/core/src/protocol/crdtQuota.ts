import * as Y from 'yjs';
import { isEnvelopeShape } from '../crypto/signing.js';
import type { PeerId, SignedEnvelope } from '../adapters/index.js';
import { isSignedClaim } from './claims.js';
import { COLLECTION_LIMITS, type CollectionName } from './constants.js';
import { generateSeedAnimals } from './ecology.js';
import { generateSeedCrops } from './farming.js';
import type { ChunkKey } from './types.js';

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

const payloadOf = (raw: unknown): Loose | null => {
  const env = isEnvelopeShape(raw) ? raw : null;
  const payload = (env?.payload ?? raw) as Loose | null;
  return payload && typeof payload === 'object' ? payload : null;
};

/** Who placed a shared resource. The last signer is NOT the owner; animals have no owner. */
const sharedEntryCreator = (collection: SharedCrdtCollection, raw: unknown): PeerId | null => {
  const payload = payloadOf(raw);
  const creator = collection === 'containers' ? payload?.creatorPeerId : collection === 'crops' ? payload?.plantedBy : null;
  return typeof creator === 'string' ? creator : null;
};

/** Harvested soil, dead animals and broken empty containers no longer use up a slot. */
const isSpentSharedEntry = (collection: SharedCrdtCollection, raw: unknown): boolean => {
  const payload = payloadOf(raw);
  if (!payload) return false;
  if (collection === 'crops') return payload.cleared === true;
  if (collection === 'animals') return payload.alive === false;
  return typeof payload.durability === 'number' && payload.durability <= 0 &&
    Array.isArray(payload.slots) && payload.slots.every((slot) => slot === null);
};

/** A spent SEED record must stay forever: deleting it would bring the virtual seed back. */
const isSeedSharedEntry = (collection: SharedCrdtCollection, key: string, raw: unknown): boolean => {
  const chunk = payloadOf(raw)?.chunkKey;
  if (collection === 'containers' || typeof chunk !== 'string') return false;
  const seeds = collection === 'crops' ? generateSeedCrops(chunk as ChunkKey) : generateSeedAnimals(chunk as ChunkKey);
  return seeds.some((seed) => seed.id === key);
};

/**
 * Shared resources are updated by many peers, so quotas apply only when a NEW entry is
 * created and never delete an active record. Only spent leftovers may be recycled.
 */
const writeSharedEntry = (
  doc: Y.Doc,
  collection: SharedCrdtCollection,
  key: string,
  value: unknown,
  author: PeerId | null,
): WriteCollectionEntryResult => {
  const map = doc.getMap<unknown>(collection);
  if (map.has(key)) {
    doc.transact(() => { map.set(key, value); });
    return { ok: true };
  }
  const limit = COLLECTION_LIMITS[collection];
  const entries = [...map.entries()];
  const active = entries.filter(([, raw]) => !isSpentSharedEntry(collection, raw));
  if (!isSpentSharedEntry(collection, value)) {
    const creator = sharedEntryCreator(collection, value);
    if (creator && creator === author) {
      const own = active.filter(([, raw]) => sharedEntryCreator(collection, raw) === creator).length;
      if (own + 1 > limit.maxPerAuthor) return { ok: false, reason: 'full_author' };
    }
    if (active.length + 1 > limit.maxTotal) return { ok: false, reason: 'full_chunk' };
  }
  const overflow = Math.max(0, entries.length + 1 - limit.maxTotal);
  const recycled = entries
    .filter(([id, raw]) => isSpentSharedEntry(collection, raw) && !isSeedSharedEntry(collection, id, raw))
    .sort(([, a], [, b]) => collectionEntryRevision(collection, a) - collectionEntryRevision(collection, b))
    .slice(0, overflow)
    .map(([id]) => id);
  doc.transact(() => {
    for (const id of recycled) map.delete(id);
    map.set(key, value);
  });
  return recycled.length ? { ok: true, pruned: recycled } : { ok: true };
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
  if (isSharedCollection(collection)) return writeSharedEntry(doc, collection, key, value, author);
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
  const isArtifactCollection = collection === 'artifacts' || collection === 'artifactStates';
  // Tombstones stay in the map but free their live slot, so "dismantle one" always makes room.
  const totalBefore = isArtifactCollection
    ? [...map.entries()].filter(([id, raw]) => id !== key && !isEntryProtected(collection, raw, tombstonedOriginals)).length
    : map.size - (replacing ? 1 : 0);
  const totalAfter = totalBefore + (incomingTombstone ? 0 : 1) - pruneCount;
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

export const TOMBSTONE_KEEP_MAX = 256;
const TOMBSTONE_KEEP_AFTER_PRUNE = 192;
const TOMBSTONE_MIN_AGE_MS = 60 * 60_000;

/**
 * Recycle the oldest dismantled artifacts once a chunk holds too many of them. Both the
 * original and every state record go together (a Yjs deletion cannot resurrect on merge).
 * Tombstones without an original in this chunk (virtual seeds, migrated-in items) stay.
 */
export const pruneArtifactTombstones = (doc: Y.Doc, now = Date.now()): string[] => {
  const originals = doc.getMap<unknown>('artifacts');
  const states = doc.getMap<unknown>('artifactStates');
  const diedAt = new Map<string, number>();
  for (const raw of states.values()) {
    if (!isProtectedTombstone('artifactStates', raw)) continue;
    const artifactId = payloadOf(raw)?.artifactId;
    if (typeof artifactId !== 'string' || !originals.has(artifactId)) continue;
    diedAt.set(artifactId, Math.max(diedAt.get(artifactId) ?? 0, collectionEntryTimestamp('artifactStates', raw)));
  }
  if (diedAt.size <= TOMBSTONE_KEEP_MAX) return [];
  const removed = [...diedAt.entries()]
    .filter(([, at]) => now - at >= TOMBSTONE_MIN_AGE_MS)
    .sort(([aId, a], [bId, b]) => a - b || (aId < bId ? -1 : 1))
    .slice(0, diedAt.size - TOMBSTONE_KEEP_AFTER_PRUNE)
    .map(([id]) => id);
  if (!removed.length) return [];
  const gone = new Set(removed);
  doc.transact(() => {
    for (const id of removed) originals.delete(id);
    for (const [key, raw] of [...states.entries()]) {
      const artifactId = payloadOf(raw)?.artifactId;
      if (typeof artifactId === 'string' && gone.has(artifactId)) states.delete(key);
    }
  });
  return removed;
};

/** Backwards-compatible boolean wrapper (see writeCollectionEntryResult for precise reasons). */
export const writeCollectionEntry = (
  doc: Y.Doc,
  collection: CrdtCollectionName,
  key: string,
  value: unknown,
  options: WriteCollectionEntryOptions = {},
): boolean => writeCollectionEntryResult(doc, collection, key, value, options).ok;
