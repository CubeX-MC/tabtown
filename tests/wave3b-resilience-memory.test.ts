import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  ACTOR_TIMEOUT_MS,
  ANTI_ENTROPY_MS,
  bytesToBase64,
  chunkStateHash,
  CRDT_REFRESH_COALESCE_MS,
  createCoalescedScheduler,
  createComputeBudget,
  createNoiseBudget,
  createSigner,
  formatSocialContextPlain,
  generateSecretKeyHex,
  isAheadOf,
  retrieveMemories,
  touchSocialLedger,
  type CoreTransformPacket,
  type PeerId,
  type SignedEnvelope,
  type StorageAdapter,
  type TransportAdapter,
} from '../packages/core/src/index';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { buildAutonomousSnapshot } from '../packages/daemon/src/fleet/agentLoop';
import { isAheadOf as coldIsAheadOf, stateHashOf as coldStateHashOf } from '../src/state/coldStore';
import { createCoalescedScheduler as browserCoalesced } from '../src/state/syncCoalesce';
import { retrieveMemories as browserRetrieve, touchSocialLedger as browserTouchSocial } from '../src/agent/memory';
import { wait } from './helpers';

const makeMemoryStorage = (): StorageAdapter => {
  const map = new Map<string, unknown>();
  return {
    get: async <T>(k: string) => map.get(k) as T | undefined,
    set: async <T>(k: string, v: T) => { map.set(k, v); },
    delete: async (k: string) => { map.delete(k); },
    keys: async (prefix = '') => [...map.keys()].filter((k) => k.startsWith(prefix)),
  };
};

interface MockTransport extends TransportAdapter {
  emitIncoming: (env: SignedEnvelope<unknown>, from: PeerId) => void;
  emitTransform: (pkt: CoreTransformPacket, from: PeerId) => void;
  sent: Array<{ to: PeerId; env: SignedEnvelope<unknown> }>;
  addPeer: (p: PeerId) => void;
}

const makeMockTransport = (kind: TransportAdapter['kind'] = 'node-datachannel'): MockTransport => {
  const peers = new Set<PeerId>();
  const handlers = new Set<(env: SignedEnvelope<unknown>, from: PeerId) => void>();
  const tfHandlers = new Set<(pkt: CoreTransformPacket, from: PeerId) => void>();
  const sent: Array<{ to: PeerId; env: SignedEnvelope<unknown> }> = [];
  return {
    kind,
    sent,
    addPeer: (p: PeerId) => peers.add(p),
    emitIncoming: (env: SignedEnvelope<unknown>, from: PeerId) => handlers.forEach((h) => h(env, from)),
    emitTransform: (pkt: CoreTransformPacket, from: PeerId) => tfHandlers.forEach((h) => h(pkt, from)),
    start: async () => {},
    stop: async () => {},
    setChunks: () => {},
    send: (to: PeerId, env: SignedEnvelope<unknown>) => { sent.push({ to, env }); },
    broadcast: () => {},
    onMessage: (h: (env: SignedEnvelope<unknown>, from: PeerId) => void) => {
      handlers.add(h);
      return () => handlers.delete(h);
    },
    onTransform: (h: (pkt: CoreTransformPacket, from: PeerId) => void) => {
      tfHandlers.add(h);
      return () => tfHandlers.delete(h);
    },
    sendTransform: () => {},
    peers: () => [...peers],
  } as unknown as MockTransport;
};

describe('Wave 3B CRDT resilience and shared memory/social retrieval', () => {
  it('shares chunkStateHash, isAheadOf, coalesced scheduler, computeBudget, and noiseBudget via tabtown-core', async () => {
    expect(ANTI_ENTROPY_MS).toBe(20_000);
    expect(CRDT_REFRESH_COALESCE_MS).toBe(64);

    const a = new Y.Doc();
    const b = new Y.Doc();
    a.getMap('notes').set('n1', { id: 'n1', text: 'alpha' });
    a.getMap('notes').set('n2', { id: 'n2', text: 'beta' });
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(chunkStateHash(a)).toBe(chunkStateHash(b));
    expect(coldStateHashOf(a)).toBe(chunkStateHash(a));

    const svA = Y.decodeStateVector(Y.encodeStateVector(a));
    const svEmpty = new Map<number, number>();
    expect(isAheadOf(svA, svEmpty)).toBe(true);
    expect(isAheadOf(svEmpty, svA)).toBe(false);
    expect(coldIsAheadOf).toBe(isAheadOf);

    expect(browserCoalesced).toBe(createCoalescedScheduler);
    let runs = 0;
    const sched = createCoalescedScheduler(20, () => { runs += 1; });
    sched.schedule();
    sched.schedule();
    expect(sched.isPending()).toBe(true);
    await wait(35);
    expect(runs).toBe(1);
    expect(sched.isPending()).toBe(false);

    const cb = createComputeBudget(() => 2);
    expect(cb.canThink('a', 1_000)).toBe(true);
    cb.noteThought('a', 1_000);
    cb.noteThought('a', 1_000);
    expect(cb.canThink('a', 2_000)).toBe(false);
    expect(cb.canThink('a', 65_000)).toBe(true);
    const nb = createNoiseBudget();
    nb.note(1_000);
    nb.note(2_000);
    expect(nb.isSpent(3_000)).toBe(true);
    expect(nb.isSpent(20_000)).toBe(false);
  });

  it('evicts stale remote actors, runs periodic anti-entropy digest gossip, replies to mismatched hashes, and relays CRDT updates across non-adjacent peers', async () => {
    let t = 1_800_000_000_000;
    const tr = makeMockTransport('node-datachannel');
    const farA = createSigner(generateSecretKeyHex(), () => t);
    const farB = createSigner(generateSecretKeyHex(), () => t);
    const daemon = await createDaemonCitizen({
      secretKeyHex: generateSecretKeyHex(),
      displayName: 'MeshBot',
      storage: makeMemoryStorage(),
      transport: tr,
      now: () => t,
      nativeStepMs: 0,
      antiEntropyMs: 40,
    });
    await daemon.start();
    tr.addPeer(farA.peerId);
    tr.addPeer(farB.peerId);

    // farA at chunk -2_0, farB at chunk +2_0 (distance 4 > 1 -> daemon relays updates between them)
    tr.emitTransform({ type: 'transform', actorId: `${farA.peerId.slice(0, 24)}:self`, ownerPeerId: farA.peerId, kind: 'human', displayName: 'FarA', avatarSeed: 1, pos: { x: -128, y: 0, z: 0 }, rotY: 0, anim: 'idle', ts: t }, farA.peerId);
    tr.emitTransform({ type: 'transform', actorId: `${farB.peerId.slice(0, 24)}:self`, ownerPeerId: farB.peerId, kind: 'human', displayName: 'FarB', avatarSeed: 2, pos: { x: 128, y: 0, z: 0 }, rotY: 0, anim: 'idle', ts: t }, farB.peerId);

    // Anti-entropy timer emits chunk_digest_gossip + crdt_state_vector
    await wait(70);
    expect(tr.sent.some((s) => (s.env.payload as { type: string }).type === 'chunk_digest_gossip')).toBe(true);
    expect(tr.sent.some((s) => (s.env.payload as { type: string }).type === 'crdt_state_vector')).toBe(true);

    // Mismatched chunk_digest_gossip triggers crdt_state_vector reply
    tr.sent.length = 0;
    tr.emitIncoming(farA.sign({ type: 'chunk_digest_gossip', chunk: '0_0', propCount: 1, stateHash: 'f'.repeat(32), updatedAt: t }), farA.peerId);
    await wait(15);
    expect(tr.sent.some((s) => s.to === farA.peerId && (s.env.payload as { type: string }).type === 'crdt_state_vector')).toBe(true);

    // crdt_update from farA relays new delta to non-adjacent farB
    tr.sent.length = 0;
    const remoteDoc = new Y.Doc();
    remoteDoc.getMap('notes').set('n_relay', farA.sign({ id: 'n_relay', title: 'R', body: 'B', authorPeerId: farA.peerId, authorName: 'FarA', authorKind: 'human', createdAt: t, tags: [] }));
    tr.emitIncoming(farA.sign({ type: 'crdt_update', chunk: '0_0', update: bytesToBase64(Y.encodeStateAsUpdate(remoteDoc)) }), farA.peerId);
    await wait(90); // allows coalesced 64ms refresh to settle too
    expect(tr.sent.some((s) => s.to === farB.peerId && (s.env.payload as { type: string }).type === 'crdt_update')).toBe(true);

    // Stale actor eviction after ACTOR_TIMEOUT_MS
    t += ACTOR_TIMEOUT_MS + 1_000;
    await wait(50);
    const nearby = daemon.readResource('town://nearby') as Array<{ actorId: string | null }>;
    expect(nearby.every((n) => n.actorId === null)).toBe(true);

    await daemon.stop();
  });

  it('uses shared hybrid memory retrieval and persisted SocialLedger across daemon restarts and agentLoop snapshots', async () => {
    expect(browserRetrieve).toBe(retrieveMemories);
    expect(browserTouchSocial).toBe(touchSocialLedger);

    let t = 1_800_000_000_000;
    const storage = makeMemoryStorage();
    const key = generateSecretKeyHex();
    const tr = makeMockTransport('node-datachannel');
    const alice = createSigner(generateSecretKeyHex(), () => t);
    const daemon = await createDaemonCitizen({
      secretKeyHex: key,
      displayName: 'MemBot',
      storage,
      transport: tr,
      now: () => t,
      nativeStepMs: 0,
    });
    await daemon.start();
    tr.addPeer(alice.peerId);

    // Seed old high-relevance memory about a windmill, then 10 unrelated recent filler events
    await daemon.callTool('record_memory', { kind: 'reflection', summary: 'Alice loves building wooden windmills near the pond', importance: 8 });
    for (let i = 0; i < 10; i += 1) {
      t += 1_000;
      await daemon.callTool('record_memory', { kind: 'read', summary: `Routine weather report ${i}`, importance: 2 });
    }
    // Chat from Alice updates SocialLedger
    tr.emitIncoming(alice.sign({ type: 'agent_card', card: { peerId: alice.peerId, actorId: `${alice.peerId.slice(0, 24)}:self`, displayName: 'Alice', citizenKind: 'human', runtime: 'browser_webgpu', bio: '', capabilities: [], schedulerMode: 'fifo', transparency: 'fog', updatedAt: t } }), alice.peerId);
    tr.emitTransform({ type: 'transform', actorId: `${alice.peerId.slice(0, 24)}:self`, ownerPeerId: alice.peerId, kind: 'human', displayName: 'Alice', avatarSeed: 1, pos: { x: 1, y: 0, z: 8 }, rotY: 0, anim: 'idle', ts: t }, alice.peerId);
    tr.emitIncoming(alice.sign({ type: 'chat', actorId: `${alice.peerId.slice(0, 24)}:self`, channel: 'proximity', text: 'Remember our windmill plan?', pos: { x: 1, y: 0, z: 8 } }), alice.peerId);
    await wait(20);

    // Hybrid query beats recent-6 FIFO cutoff
    const snap = buildAutonomousSnapshot(daemon);
    expect(snap.memories?.some((m) => m.includes('windmill'))).toBe(true);
    expect(snap.social).toContain('Alice');
    expect(formatSocialContextPlain({ [alice.peerId]: { lastSeenAt: t, interactionCount: 1, impressionSummary: 'likes windmills', fulfilledClaims: 1, defaultedClaims: 0 } }, [alice.peerId], { [alice.peerId]: 'Alice' })).toContain('Alice(x1 claims:+1/-0 note:likes windmills)');

    await daemon.stop();

    // Persisted SocialLedger reloads cleanly after restart
    const reloaded = await createDaemonCitizen({
      secretKeyHex: key,
      displayName: 'MemBot',
      storage,
      transport: makeMockTransport('node-datachannel'),
      now: () => t,
      nativeStepMs: 0,
    });
    await reloaded.start();
    const memView = reloaded.readResource('town://memory') as { socialLedger: Record<string, { interactionCount: number }> };
    expect(memView.socialLedger[alice.peerId]?.interactionCount).toBeGreaterThanOrEqual(1);
    await reloaded.stop();
  });
});
