import * as Y from 'yjs';
import { isEnvelopeShape } from '../crypto/signing.js';
import type { PeerId, SignedEnvelope } from '../adapters/index.js';
import { isSignedClaim } from './claims.js';
import { COLLECTION_LIMITS, type CollectionName } from './constants.js';

export type CrdtCollectionName = CollectionName;
type Loose = Record<string, unknown>;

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

export interface WriteCollectionEntryOptions {
  /** Author used for quota accounting; defaults to the signed envelope sender or record author. */
  author?: PeerId | null;
  /** When false, an over-limit author is rejected instead of pruning their own oldest records. */
  pruneOwn?: boolean;
}

/**
 * Single quota-controlled write path shared by browser, daemon, and landmark helpers.
 * - Never evicts another author's entries.
 * - Prunes only the writer's own oldest entries when over maxPerAuthor.
 * - Rejects new entries when maxTotal is full (unless replacing an existing key).
 */
export const writeCollectionEntry = (
  doc: Y.Doc,
  collection: CrdtCollectionName,
  key: string,
  value: unknown,
  options: WriteCollectionEntryOptions = {},
): boolean => {
  const limit = COLLECTION_LIMITS[collection];
  if (!limit) return false;
  const map = doc.getMap<unknown>(collection);
  const author = options.author !== undefined ? options.author : collectionEntryAuthor(collection, value);
  const replacing = map.has(key);
  const existing = map.get(key);
  if (replacing && existing !== undefined) {
    const existingAuthor = collectionEntryAuthor(collection, existing);
    if (author && existingAuthor && existingAuthor !== author) return false;
  }
  const totalExcludingKey = map.size - (replacing ? 1 : 0);

  const ownEntries: Array<[string, unknown]> = author
    ? [...map.entries()].filter(([id, raw]) => id !== key && collectionEntryAuthor(collection, raw) === author)
    : [];
  if (options.pruneOwn === false && ownEntries.length + 1 > limit.maxPerAuthor) return false;
  const pruneCount = Math.max(0, ownEntries.length + 1 - limit.maxPerAuthor);
  if (totalExcludingKey - pruneCount >= limit.maxTotal) return false;
  const pruneIds = pruneCount > 0
    ? ownEntries
      .sort(([, a], [, b]) => collectionEntryTimestamp(collection, a) - collectionEntryTimestamp(collection, b))
      .slice(0, pruneCount)
      .map(([id]) => id)
    : [];

  doc.transact(() => {
    for (const id of pruneIds) map.delete(id);
    map.set(key, value);
  });
  return true;
};
