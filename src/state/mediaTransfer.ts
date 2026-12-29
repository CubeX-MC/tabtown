/**
 * On-demand WebRTC Lost Media transfer coordinator (zero Yjs writes!).
 * Handles `media_probe`, `media_have`, `media_want`, `media_chunk` in 16 KB slices,
 * SHA-256 verification on reassembly, and live `seedersByCid` tracking.
 */
import {
  computeCid,
  MEDIA_CHUNK_SLICE_BYTES,
} from '../../packages/core/src/protocol/mediaRelic';
import { fromBase64, toBase64 } from './base64';
import type { MediaBlobStore } from './mediaBlobStore';

export interface MediaTransferMessage {
  type: 'media_probe' | 'media_have' | 'media_want' | 'media_chunk';
  cid: string;
  byteLength?: number;
  requestId?: string;
  index?: number;
  total?: number;
  dataBase64?: string;
}

export interface MediaTransferDeps {
  store: MediaBlobStore;
  sendToPeer: (peerId: string, payload: MediaTransferMessage) => void;
  broadcast: (payload: MediaTransferMessage) => void;
  onSeedersChange?: (cid: string, count: number) => void;
  onBlobReceived?: (cid: string, bytes: Uint8Array, fromPeerId: string) => void;
  onLostRediscovered?: (cid: string, fromPeerId: string) => void;
}

interface PendingTransfer {
  cid: string;
  fromPeerId: string;
  total: number;
  slices: Map<number, Uint8Array>;
  createdAt: number;
  resolve: (bytes: Uint8Array | null) => void;
}

const TRANSFER_TIMEOUT_MS = 10_000;

export const createMediaTransfer = (deps: MediaTransferDeps) => {
  const seeders = new Map<string, Set<string>>();
  const lostCids = new Set<string>();
  const pending = new Map<string, PendingTransfer>();
  const waiters = new Map<string, Array<(bytes: Uint8Array | null) => void>>();

  const notifySeeders = (cid: string) => {
    deps.onSeedersChange?.(cid, seeders.get(cid)?.size ?? 0);
  };

  const seederCount = (cid: string): number => seeders.get(cid)?.size ?? 0;

  const forgetPeer = (peerId: string) => {
    for (const [cid, set] of seeders.entries()) {
      if (set.delete(peerId)) {
        notifySeeders(cid);
      }
    }
  };

  const probe = (cid: string) => {
    deps.broadcast({ type: 'media_probe', cid });
  };

  const requestBlob = async (cid: string, timeoutMs = 1_500): Promise<Uint8Array | null> => {
    const local = await deps.store.get(cid);
    if (local) return local;
    if (await deps.store.isBlocked(cid)) return null;

    return new Promise<Uint8Array | null>((resolve) => {
      let settled = false;
      const finish = (bytes: Uint8Array | null) => {
        if (settled) return;
        settled = true;
        if (!bytes) lostCids.add(cid);
        resolve(bytes);
      };
      const list = waiters.get(cid) ?? [];
      list.push(finish);
      waiters.set(cid, list);

      const known = seeders.get(cid);
      if (known && known.size > 0) {
        const peerId = [...known][0]!;
        const requestId = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        deps.sendToPeer(peerId, { type: 'media_want', cid, requestId });
      } else {
        probe(cid);
      }

      setTimeout(() => {
        const arr = waiters.get(cid);
        if (arr) {
          waiters.set(cid, arr.filter((fn) => fn !== finish));
        }
        finish(null);
      }, timeoutMs);
    });
  };

  const handleMessage = async (fromPeerId: string, msg: MediaTransferMessage): Promise<void> => {
    if (msg.type === 'media_probe') {
      if (await deps.store.isBlocked(msg.cid)) return;
      const bytes = await deps.store.get(msg.cid);
      if (!bytes) return;
      deps.sendToPeer(fromPeerId, {
        type: 'media_have',
        cid: msg.cid,
        byteLength: bytes.byteLength,
      });
      return;
    }

    if (msg.type === 'media_have') {
      const set = seeders.get(msg.cid) ?? new Set<string>();
      const wasEmpty = set.size === 0;
      set.add(fromPeerId);
      seeders.set(msg.cid, set);
      notifySeeders(msg.cid);

      if (wasEmpty && lostCids.has(msg.cid)) {
        lostCids.delete(msg.cid);
        deps.onLostRediscovered?.(msg.cid, fromPeerId);
      }

      // If someone is waiting for this CID right now, immediately pull it!
      const waiting = waiters.get(msg.cid);
      if (waiting && waiting.length > 0) {
        const requestId = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        deps.sendToPeer(fromPeerId, { type: 'media_want', cid: msg.cid, requestId });
      }
      return;
    }

    if (msg.type === 'media_want' && msg.requestId) {
      if (await deps.store.isBlocked(msg.cid)) return;
      const bytes = await deps.store.get(msg.cid);
      if (!bytes) return;
      const total = Math.max(1, Math.ceil(bytes.byteLength / MEDIA_CHUNK_SLICE_BYTES));
      for (let index = 0; index < total; index += 1) {
        const start = index * MEDIA_CHUNK_SLICE_BYTES;
        const slice = bytes.subarray(start, Math.min(bytes.byteLength, start + MEDIA_CHUNK_SLICE_BYTES));
        deps.sendToPeer(fromPeerId, {
          type: 'media_chunk',
          cid: msg.cid,
          requestId: msg.requestId,
          index,
          total,
          dataBase64: toBase64(slice),
        });
      }
      return;
    }

    if (
      msg.type === 'media_chunk' &&
      msg.requestId &&
      typeof msg.index === 'number' &&
      typeof msg.total === 'number' &&
      typeof msg.dataBase64 === 'string'
    ) {
      if (await deps.store.isBlocked(msg.cid)) return;
      let tx = pending.get(msg.requestId);
      if (!tx) {
        tx = {
          cid: msg.cid,
          fromPeerId,
          total: msg.total,
          slices: new Map(),
          createdAt: Date.now(),
          resolve: () => {},
        };
        pending.set(msg.requestId, tx);
        setTimeout(() => pending.delete(msg.requestId!), TRANSFER_TIMEOUT_MS);
      }
      try {
        tx.slices.set(msg.index, fromBase64(msg.dataBase64));
      } catch {
        pending.delete(msg.requestId);
        return;
      }
      if (tx.slices.size < tx.total) return;

      pending.delete(msg.requestId);
      let totalLen = 0;
      const ordered: Uint8Array[] = [];
      for (let i = 0; i < tx.total; i += 1) {
        const part = tx.slices.get(i);
        if (!part) return;
        ordered.push(part);
        totalLen += part.byteLength;
      }
      const joined = new Uint8Array(totalLen);
      let offset = 0;
      for (const part of ordered) {
        joined.set(part, offset);
        offset += part.byteLength;
      }
      // Verify SHA-256 CID strictly before saving!
      const actualCid = await computeCid(joined);
      if (actualCid !== msg.cid) {
        console.warn('[media] discarded tampered media_chunk payload', msg.cid.slice(0, 12));
        return;
      }
      const saved = await deps.store.put(msg.cid, joined, { pinned: false });
      if (!saved.ok) return;

      const set = seeders.get(msg.cid) ?? new Set<string>();
      set.add(fromPeerId);
      seeders.set(msg.cid, set);
      lostCids.delete(msg.cid);
      notifySeeders(msg.cid);
      deps.onBlobReceived?.(msg.cid, joined, fromPeerId);

      const waiting = waiters.get(msg.cid);
      if (waiting && waiting.length > 0) {
        waiters.delete(msg.cid);
        for (const fn of waiting) fn(joined);
      }
    }
  };

  return {
    probe,
    requestBlob,
    handleMessage,
    forgetPeer,
    seederCount,
    markLost: (cid: string) => lostCids.add(cid),
    isLost: (cid: string) => lostCids.has(cid),
    seedersSnapshot: () => Object.fromEntries([...seeders.entries()].map(([k, v]) => [k, v.size])),
  };
};
