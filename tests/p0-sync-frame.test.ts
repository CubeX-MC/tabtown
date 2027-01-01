import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  MAX_SYNC_FRAME_B64_CHARS,
  SYNC_FRAME_CHUNK_BYTES,
  SYNC_FRAME_MAX_TRANSFERS_PER_PEER,
  SYNC_FRAME_TIMEOUT_MS,
  base64ToBytes,
  buildSyncFrames,
  bytesToBase64,
  createSyncFrameReassembler,
  createWebRtcTransport,
  encodeCrdtUpdatePayloads,
} from '../packages/core/src/index';
import { chunkStateHash } from '../packages/core/src/net/crdtSync';
import { newSigner } from './helpers';

const h = vi.hoisted(() => ({
  sent: [] as Array<{ d: unknown; to: unknown }>,
  message: null as null | ((raw: unknown, meta: { peerId: string }) => void),
  join: null as null | ((peer: { peerId: string }) => void),
  leave: null as null | ((peer: { peerId: string }) => void),
  error: null as null | ((err: unknown) => void),
  connection: null as null | { close: ReturnType<typeof vi.fn>; createDataChannel: ReturnType<typeof vi.fn> },
}));

vi.mock('@trystero-p2p/core', () => ({
  createTopicStrategy: () => () => ({
    makeAction: () => ({
      send: async (d: unknown, options: { target: unknown }) => void h.sent.push({ d, to: options.target }),
      onMessage: (handler: typeof h.message) => { h.message = handler; },
    }),
    getSelf: async () => ({ peerId: 'me' }),
    getPeers: () => ({ t1: { connection: h.connection } }),
    onPeerJoin: (handler: typeof h.join) => { h.join = handler; },
    onPeerLeave: (handler: typeof h.leave) => { h.leave = handler; },
    onError: (handler: typeof h.error) => { h.error = handler; },
    leave: async () => {},
  }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('P0.3 sync_frame fragmentation', () => {
  test('splits a >3,000,000-char Yjs diff into bounded frames and restores identical state', () => {
    const source = new Y.Doc();
    source.getMap('payload').set('large', 'x'.repeat(2_400_000));
    const fullUpdate = Y.encodeStateAsUpdate(source);
    expect(bytesToBase64(fullUpdate).length).toBeGreaterThan(3_000_000);

    const payloads = encodeCrdtUpdatePayloads('0_0', fullUpdate);
    expect(payloads.length).toBeGreaterThan(30);
    expect(payloads.every((payload) => payload.type === 'sync_frame')).toBe(true);
    const frames = payloads as Array<Extract<typeof payloads[number], { type: 'sync_frame' }>>;
    for (const frame of frames) {
      expect(frame.chunkB64.length).toBeLessThanOrEqual(MAX_SYNC_FRAME_B64_CHARS);
      expect(frame.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(frame.total).toBe(frames.length);
    }
    expect(frames.filter((frame) => frame.chunkB64.length >= 64 * 1024).length).toBeGreaterThan(30);

    const reassembler = createSyncFrameReassembler();
    let complete: ReturnType<typeof reassembler.feed> | null = null;
    for (const frame of [...frames].reverse()) {
      const result = reassembler.feed(frame, 'peer-a');
      if (result.status === 'complete') complete = result;
      else if (result.status === 'rejected') throw new Error(result.reason);
    }
    expect(complete?.status).toBe('complete');
    if (!complete || complete.status !== 'complete') throw new Error('not complete');
    expect(complete.bytes).toEqual(fullUpdate);
    const restored = new Y.Doc();
    Y.applyUpdate(restored, complete.bytes);
    expect(restored.getMap('payload').get('large')).toBe('x'.repeat(2_400_000));
    expect(chunkStateHash(restored)).toBe(chunkStateHash(source));
    expect(reassembler.pendingCount()).toBe(0);
    reassembler.dispose();
    restored.destroy();
    source.destroy();
  });

  test('rejects hash mismatch, duplicate frames, transfer overflow, and expires incomplete transfers after 30s', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const bytes = new TextEncoder().encode('0123456789abcdef');
    const frames = buildSyncFrames('0_0', bytes, { chunkBytes: 4, transferId: 'tamper' });
    const reassembler = createSyncFrameReassembler({
      maxTransfersPerPeer: 1,
      maxTotalFramesPerPeer: 4,
    });
    const pending = reassembler.feed(frames[0]!, 'peer-a');
    expect(pending.status).toBe('pending');
    expect(reassembler.feed({ ...frames[1]!, transferId: 'other' }, 'peer-a')).toMatchObject({ status: 'rejected', reason: 'too_many_transfers' });
    expect(reassembler.feed(frames[0]!, 'peer-a')).toMatchObject({ status: 'rejected', reason: 'duplicate_seq' });
    reassembler.clear();

    for (let i = 0; i < 3; i += 1) expect(reassembler.feed(frames[i]!, 'peer-a').status).toBe('pending');
    const tampered = { ...frames[3]!, chunkB64: bytesToBase64(new Uint8Array([1, 2, 3, 4])) };
    expect(reassembler.feed(tampered, 'peer-a')).toMatchObject({ status: 'rejected', reason: 'hash_mismatch' });
    expect(reassembler.pendingCount()).toBe(0);

    reassembler.feed(frames[0]!, 'peer-b');
    expect(reassembler.pendingCount()).toBe(1);
    vi.advanceTimersByTime(SYNC_FRAME_TIMEOUT_MS);
    expect(reassembler.pendingCount()).toBe(0);
    expect(SYNC_FRAME_TIMEOUT_MS).toBe(30_000);
    expect(SYNC_FRAME_CHUNK_BYTES).toBe(64 * 1024);
    reassembler.dispose();
  });

  test('transport auto-fragments large crdt_update sends, receives frames with zero violations, and preserves small packets', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fast = { readyState: 'open', bufferedAmount: 0, send: vi.fn(), close: vi.fn(), onmessage: null as unknown };
    h.connection = { close: vi.fn(), createDataChannel: vi.fn(() => fast) };
    h.sent = [];
    const handlers = {
      onLinkUp: vi.fn(), onLinkDown: vi.fn(), onInterest: vi.fn(), onTransform: vi.fn(), onEvent: vi.fn(), onPulse: vi.fn(),
    };
    const me = newSigner();
    const peer = newSigner();
    const transport = createWebRtcTransport(
      { nostr: [], torrent: [], mqtt: [], stun: [], turn: [], turnEndpoint: '' },
      me,
      handlers,
      { pool: [], platform: {} },
    );
    h.join!({ peerId: 't1' });
    await vi.advanceTimersByTimeAsync(0);
    h.message!(peer.sign({ type: 'hello', from: 't1', to: 'me', chunk: '0_0', interest: ['0_0'], protocolVersion: 2 }), { peerId: 't1' });
    expect(transport.links()).toHaveLength(1);
    const link = transport.links()[0]!;

    h.sent = [];
    transport.send(link, { type: 'crdt_update', chunk: '0_0', update: bytesToBase64(new TextEncoder().encode('small')) } as never);
    expect(h.sent).toHaveLength(1);
    expect((h.sent[0]!.d as { payload: { type: string } }).payload.type).toBe('crdt_update');

    const source = new Y.Doc();
    source.getMap('payload').set('large', 'y'.repeat(2_400_000));
    const largeUpdate = bytesToBase64(Y.encodeStateAsUpdate(source));
    expect(largeUpdate.length).toBeGreaterThan(3_000_000);
    h.sent = [];
    transport.send(link, { type: 'crdt_update', chunk: '0_0', update: largeUpdate } as never);
    const sentFrames = h.sent.map((entry) => (entry.d as { payload: { type: 'sync_frame'; chunkB64: string } }).payload);
    expect(sentFrames.length).toBeGreaterThan(30);
    expect(sentFrames.every((payload) => payload.type === 'sync_frame')).toBe(true);
    for (const frame of sentFrames) expect(frame.chunkB64.length).toBeLessThanOrEqual(96 * 1024);

    // Simulate the remote peer sending the same frames back; each is a valid signed frame
    // and must pass the gate without counting payload/rate violations or closing the link.
    for (const frame of sentFrames) {
      h.message!(peer.sign(frame), { peerId: 't1' });
    }
    expect(handlers.onEvent).toHaveBeenCalledTimes(sentFrames.length);
    expect(transport.stats().rejected).toEqual({});
    expect(h.connection!.close).not.toHaveBeenCalled();
    expect(transport.links()).toHaveLength(1);
    await transport.close();
    source.destroy();
  });

  test('reassembler limits concurrent transfers per peer and decoded frame size', () => {
    const tiny = buildSyncFrames('0_0', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), { chunkBytes: 4 });
    const r = createSyncFrameReassembler({ maxTransfersPerPeer: 1, maxTotalFramesPerPeer: SYNC_FRAME_MAX_TRANSFERS_PER_PEER });
    expect(r.feed(tiny[0]!, 'p1').status).toBe('pending');
    const second = { ...tiny[1]!, transferId: 'second' };
    expect(r.feed(second, 'p1')).toMatchObject({ status: 'rejected', reason: 'too_many_transfers' });
    expect(r.feed({ ...tiny[0]!, transferId: 'bad-size', chunkB64: bytesToBase64(new Uint8Array(70 * 1024)) }, 'p2'))
      .toMatchObject({ status: 'rejected', reason: 'invalid_frame' });
    r.dispose();
    expect(base64ToBytes(bytesToBase64(new Uint8Array([7, 8, 9])))).toEqual(new Uint8Array([7, 8, 9]));
  });
});
