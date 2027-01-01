import type { PeerId } from '../adapters/index.js';
import { isEnvelopeShape } from '../crypto/signing.js';
import { collectionEntryRevision, isSharedCollection } from './crdtQuota.js';
import { recentOpsOf } from './sharedOps.js';
import type { ChunkKey } from './types.js';

/**
 * Deterministic anti-duplicate guard for mutable shared resources
 * (containers, crops, animals).
 *
 * Multiple peers may write the same Y.Map key concurrently. Yjs converges all
 * replicas to one winning envelope; a mutation only redeems its local
 * inventory/effect after the convergence window, and only when that winning
 * envelope is still the exact envelope this actor wrote (sender + revision).
 */
export const SHARED_MUTATION_WINDOW_MS = 300;

export interface SharedMutationStamp {
  collection: 'containers' | 'crops' | 'animals';
  chunk: ChunkKey;
  id: string;
  actorPeerId: PeerId;
  revision: number;
  /** Receipt written into the record's `recentOps`; when present it decides the winner. */
  opId?: string;
}

export const sharedMutationKey = (stamp: SharedMutationStamp): string =>
  `${stamp.collection}:${stamp.chunk}:${stamp.id}${stamp.opId ? `:${stamp.opId}` : ''}`;

export const sharedRecordRevision = (
  collection: SharedMutationStamp['collection'],
  record: unknown,
): number => collectionEntryRevision(collection, record);

export const isSharedMutationWinner = (raw: unknown, stamp: SharedMutationStamp): boolean => {
  if (!isSharedCollection(stamp.collection)) return false;
  if (!isEnvelopeShape(raw)) return false;
  if (stamp.opId !== undefined) return recentOpsOf(raw.payload).includes(stamp.opId);
  if (raw.senderPeerId !== stamp.actorPeerId) return false;
  return collectionEntryRevision(stamp.collection, raw) === stamp.revision;
};

export interface SharedMutationCoordinatorOptions {
  hasPeers: () => boolean;
  windowMs?: number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  /** Current winning raw Yjs entry for a stamp (envelope or payload). */
  currentRaw: (stamp: SharedMutationStamp) => unknown;
}

interface PendingMutation {
  stamp: SharedMutationStamp;
  handle: unknown;
  onWin: () => void;
  onLose?: () => void;
}

export interface SharedMutationCoordinator {
  /** Schedule the local side effect only after the write remains the winner. */
  schedule: (stamp: SharedMutationStamp, onWin: () => void, onLose?: () => void) => void;
  /** Resolve a pending stamp now (used by tests, link teardown, or explicit sync confirmation). */
  settle: (stamp: SharedMutationStamp) => boolean;
  settleAll: () => void;
  cancelAll: () => void;
  pendingCount: () => number;
}

export const createSharedMutationCoordinator = (
  opts: SharedMutationCoordinatorOptions,
): SharedMutationCoordinator => {
  const windowMs = Math.max(0, opts.windowMs ?? SHARED_MUTATION_WINDOW_MS);
  const pending = new Map<string, PendingMutation>();

  const drop = (key: string): PendingMutation | undefined => {
    const item = pending.get(key);
    if (!item) return undefined;
    pending.delete(key);
    opts.clearTimer(item.handle);
    return item;
  };

  const settleKey = (key: string): boolean => {
    const item = drop(key);
    if (!item) return false;
    const won = isSharedMutationWinner(opts.currentRaw(item.stamp), item.stamp);
    if (won) item.onWin();
    else item.onLose?.();
    return won;
  };

  const schedule = (
    stamp: SharedMutationStamp,
    onWin: () => void,
    onLose?: () => void,
  ): void => {
    const key = sharedMutationKey(stamp);
    drop(key);
    if (!opts.hasPeers()) {
      if (isSharedMutationWinner(opts.currentRaw(stamp), stamp)) onWin();
      else onLose?.();
      return;
    }
    const handle = opts.setTimer(() => { settleKey(key); }, windowMs);
    pending.set(key, { stamp, handle, onWin, onLose });
  };

  return {
    schedule,
    settle: (stamp) => settleKey(sharedMutationKey(stamp)),
    settleAll: () => {
      for (const key of [...pending.keys()]) settleKey(key);
    },
    cancelAll: () => {
      for (const key of [...pending.keys()]) drop(key);
    },
    pendingCount: () => pending.size,
  };
};
