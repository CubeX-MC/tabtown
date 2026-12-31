import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { ChunkKey, LinkPayload, SyncFramePayload } from '../protocol/types.js';
import { MAX_SYNC_FRAME_B64_CHARS, MAX_SYNC_FRAMES_PER_TRANSFER } from '../protocol/constants.js';
import { base64ToBytes, bytesToBase64 } from '../protocol/base64.js';

/** Encoded crdt_update strings above this length are automatically split into sync_frame packets. */
export const SYNC_FRAME_THRESHOLD_BYTES = 128 * 1024;
/** Raw bytes per frame (~87 KB once Base64 encoded, safely inside the 64-96 KB payload band). */
export const SYNC_FRAME_CHUNK_BYTES = 64 * 1024;
export const SYNC_FRAME_TIMEOUT_MS = 30_000;
export const SYNC_FRAME_MAX_TRANSFERS_PER_PEER = 4;
export const SYNC_FRAME_MAX_FRAMES_PER_TRANSFER = MAX_SYNC_FRAMES_PER_TRANSFER;
export const SYNC_FRAME_MAX_TOTAL_FRAMES_PER_PEER = 256;

const SHA256_RE = /^[0-9a-f]{64}$/;
const CHUNK_RE = /^-?\d{1,3}_-?\d{1,3}$/;
const MAX_TRANSFER_ID = 64;

export type SyncFrameRejectReason =
  | 'invalid_frame'
  | 'too_many_transfers'
  | 'buffer_limit'
  | 'transfer_mismatch'
  | 'duplicate_seq'
  | 'hash_mismatch';

export interface ReassembledSyncFrame {
  transferId: string;
  chunkKey: ChunkKey;
  bytes: Uint8Array;
  payload: Extract<LinkPayload, { type: 'crdt_update' }>;
}

export type SyncFrameFeedResult =
  | { status: 'pending'; received: number; total: number }
  | ({ status: 'complete' } & ReassembledSyncFrame)
  | { status: 'rejected'; reason: SyncFrameRejectReason; transferId: string };

export interface SyncFrameReassemblerOptions {
  now?: () => number;
  timeoutMs?: number;
  maxTransfersPerPeer?: number;
  maxFramesPerTransfer?: number;
  maxTotalFramesPerPeer?: number;
  maxFrameBytes?: number;
}

export interface SyncFrameBuildOptions {
  transferId?: string;
  chunkBytes?: number;
}

const newTransferId = (): string =>
  `sf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

const isChunkKeyShape = (value: unknown): value is ChunkKey =>
  typeof value === 'string' && CHUNK_RE.test(value);

const isSyncFrameShape = (value: unknown): value is SyncFramePayload => {
  if (!value || typeof value !== 'object') return false;
  const frame = value as Partial<SyncFramePayload>;
  return (
    frame.type === 'sync_frame' &&
    typeof frame.transferId === 'string' &&
    frame.transferId.length >= 1 &&
    frame.transferId.length <= MAX_TRANSFER_ID &&
    Number.isInteger(frame.seq) &&
    Number.isInteger(frame.total) &&
    (frame.total as number) >= 1 &&
    (frame.total as number) <= SYNC_FRAME_MAX_FRAMES_PER_TRANSFER &&
    (frame.seq as number) >= 0 &&
    (frame.seq as number) < (frame.total as number) &&
    isChunkKeyShape(frame.chunkKey) &&
    typeof frame.sha256 === 'string' &&
    SHA256_RE.test(frame.sha256) &&
    typeof frame.chunkB64 === 'string' &&
    frame.chunkB64.length >= 1 &&
    frame.chunkB64.length <= MAX_SYNC_FRAME_B64_CHARS
  );
};

const sha256Hex = (bytes: Uint8Array): string => bytesToHex(sha256(bytes));

/** Splits raw CRDT update bytes into signed-envelope-ready sync_frame payloads. */
export const buildSyncFrames = (
  chunkKey: ChunkKey,
  bytes: Uint8Array,
  options: SyncFrameBuildOptions = {},
): SyncFramePayload[] => {
  if (!isChunkKeyShape(chunkKey)) throw new Error('invalid sync_frame chunkKey');
  const chunkBytes = Math.max(1, Math.min(SYNC_FRAME_CHUNK_BYTES, options.chunkBytes ?? SYNC_FRAME_CHUNK_BYTES));
  const total = Math.max(1, Math.ceil(bytes.length / chunkBytes));
  if (total > SYNC_FRAME_MAX_FRAMES_PER_TRANSFER) throw new Error('sync_frame transfer too large');
  const sha256HexValue = sha256Hex(bytes);
  const transferId = options.transferId ?? newTransferId();
  if (transferId.length < 1 || transferId.length > MAX_TRANSFER_ID) throw new Error('invalid sync_frame transferId');
  const frames: SyncFramePayload[] = [];
  for (let seq = 0; seq < total; seq += 1) {
    const slice = bytes.subarray(seq * chunkBytes, Math.min(bytes.length, (seq + 1) * chunkBytes));
    frames.push({
      type: 'sync_frame',
      transferId,
      seq,
      total,
      chunkB64: bytesToBase64(slice),
      sha256: sha256HexValue,
      chunkKey,
    });
  }
  return frames;
};

/**
 * Produces wire payloads for a CRDT revision: small updates stay a single
 * low-latency crdt_update; large updates become ordered sync_frame payloads.
 */
export const encodeCrdtUpdatePayloads = (chunkKey: ChunkKey, bytes: Uint8Array): LinkPayload[] => {
  const encoded = bytesToBase64(bytes);
  if (encoded.length <= SYNC_FRAME_THRESHOLD_BYTES) {
    return [{ type: 'crdt_update', chunk: chunkKey, update: encoded }];
  }
  return buildSyncFrames(chunkKey, bytes);
};

interface PendingTransfer {
  peerId: string;
  transferId: string;
  chunkKey: ChunkKey;
  total: number;
  sha256: string;
  frames: Map<number, Uint8Array>;
  updatedAt: number;
  byteCount: number;
}

export type SyncFrameReassembler = ReturnType<typeof createSyncFrameReassembler>;

/** Bounded, deterministic per-peer sync_frame reassembler with 30s expiry. */
export const createSyncFrameReassembler = (options: SyncFrameReassemblerOptions = {}) => {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? SYNC_FRAME_TIMEOUT_MS;
  const maxTransfersPerPeer = options.maxTransfersPerPeer ?? SYNC_FRAME_MAX_TRANSFERS_PER_PEER;
  const maxFramesPerTransfer = Math.min(
    options.maxFramesPerTransfer ?? SYNC_FRAME_MAX_FRAMES_PER_TRANSFER,
    SYNC_FRAME_MAX_FRAMES_PER_TRANSFER,
  );
  const maxTotalFramesPerPeer = options.maxTotalFramesPerPeer ?? SYNC_FRAME_MAX_TOTAL_FRAMES_PER_PEER;
  const maxFrameBytes = Math.min(options.maxFrameBytes ?? SYNC_FRAME_CHUNK_BYTES, SYNC_FRAME_CHUNK_BYTES);
  const pending = new Map<string, PendingTransfer>();
  let expiryTimer: ReturnType<typeof setTimeout> | null = null;

  const keyOf = (peerId: string, transferId: string) => `${peerId}\u0000${transferId}`;
  const framesForPeer = (peerId: string): number => {
    let total = 0;
    for (const transfer of pending.values()) if (transfer.peerId === peerId) total += transfer.frames.size;
    return total;
  };
  const transfersForPeer = (peerId: string): number => {
    let total = 0;
    for (const transfer of pending.values()) if (transfer.peerId === peerId) total += 1;
    return total;
  };
  const drop = (peerId: string, transferId: string) => void pending.delete(keyOf(peerId, transferId));
  const scheduleExpiry = () => {
    if (expiryTimer || pending.size === 0) return;
    expiryTimer = setTimeout(() => {
      expiryTimer = null;
      prune();
      scheduleExpiry();
    }, timeoutMs);
    (expiryTimer as unknown as { unref?: () => void }).unref?.();
  };

  const prune = (at = now()): number => {
    let removed = 0;
    for (const [key, transfer] of pending) {
      if (at - transfer.updatedAt >= timeoutMs) {
        pending.delete(key);
        removed += 1;
      }
    }
    return removed;
  };

  const feed = (rawFrame: SyncFramePayload, peerId: string): SyncFrameFeedResult => {
    const transferId = typeof rawFrame?.transferId === 'string' ? rawFrame.transferId : '';
    prune();
    if (!isSyncFrameShape(rawFrame) || rawFrame.total > maxFramesPerTransfer) {
      return { status: 'rejected', reason: 'invalid_frame', transferId };
    }
    let chunkBytes: Uint8Array;
    try {
      chunkBytes = base64ToBytes(rawFrame.chunkB64);
    } catch {
      return { status: 'rejected', reason: 'invalid_frame', transferId };
    }
    if (chunkBytes.length < 1 || chunkBytes.length > maxFrameBytes) {
      return { status: 'rejected', reason: 'invalid_frame', transferId };
    }

    const key = keyOf(peerId, rawFrame.transferId);
    let transfer = pending.get(key);
    if (!transfer) {
      if (transfersForPeer(peerId) >= maxTransfersPerPeer) {
        return { status: 'rejected', reason: 'too_many_transfers', transferId };
      }
      if (framesForPeer(peerId) + rawFrame.total > maxTotalFramesPerPeer) {
        return { status: 'rejected', reason: 'buffer_limit', transferId };
      }
      transfer = {
        peerId,
        transferId: rawFrame.transferId,
        chunkKey: rawFrame.chunkKey,
        total: rawFrame.total,
        sha256: rawFrame.sha256,
        frames: new Map<number, Uint8Array>(),
        updatedAt: now(),
        byteCount: 0,
      };
      pending.set(key, transfer);
      scheduleExpiry();
    } else if (
      transfer.chunkKey !== rawFrame.chunkKey ||
      transfer.total !== rawFrame.total ||
      transfer.sha256 !== rawFrame.sha256
    ) {
      drop(peerId, rawFrame.transferId);
      return { status: 'rejected', reason: 'transfer_mismatch', transferId };
    }
    if (transfer.frames.has(rawFrame.seq)) {
      drop(peerId, rawFrame.transferId);
      return { status: 'rejected', reason: 'duplicate_seq', transferId };
    }
    transfer.frames.set(rawFrame.seq, chunkBytes);
    transfer.updatedAt = now();
    transfer.byteCount += chunkBytes.length;
    if (transfer.frames.size < transfer.total) {
      return { status: 'pending', received: transfer.frames.size, total: transfer.total };
    }

    const assembled = new Uint8Array(transfer.byteCount);
    let offset = 0;
    for (let seq = 0; seq < transfer.total; seq += 1) {
      const part = transfer.frames.get(seq);
      if (!part) {
        drop(peerId, rawFrame.transferId);
        return { status: 'rejected', reason: 'invalid_frame', transferId };
      }
      assembled.set(part, offset);
      offset += part.length;
    }
    const expected = transfer.sha256;
    const { chunkKey } = transfer;
    drop(peerId, rawFrame.transferId);
    if (sha256Hex(assembled) !== expected) {
      return { status: 'rejected', reason: 'hash_mismatch', transferId };
    }
    return {
      status: 'complete',
      transferId,
      chunkKey,
      bytes: assembled,
      payload: { type: 'crdt_update', chunk: chunkKey, update: bytesToBase64(assembled) },
    };
  };

  return {
    feed,
    prune,
    pendingCount: () => pending.size,
    pendingForPeer: (peerId: string) => transfersForPeer(peerId),
    bufferedFramesForPeer: (peerId: string) => framesForPeer(peerId),
    clear: () => {
      pending.clear();
      if (expiryTimer) clearTimeout(expiryTimer);
      expiryTimer = null;
    },
    dispose: () => {
      pending.clear();
      if (expiryTimer) clearTimeout(expiryTimer);
      expiryTimer = null;
    },
  };
};
