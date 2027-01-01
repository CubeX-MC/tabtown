import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { bytesToBase64, createSigner, generateSecretKeyHex } from '../packages/core/src/index';
import {
  createOutputClaimCoordinator,
  OUTPUT_CLAIM_WINDOW_MS,
  type OutputClaimCoordinator,
} from '../packages/core/src/protocol/production';
import {
  applyArtifactAction,
  claimableOutputOf,
  inventoryFromPackSlots,
} from '../packages/core/src/protocol/production';
import {
  composeArtifacts,
  toClaimReceiptRecord,
  toStateRecord,
  type ArtifactRecord,
  type ArtifactStateRecord,
} from '../packages/core/src/protocol/artifactSync';
import { createOutputClaim } from '../packages/core/src/protocol/artifactClaims';
import { emptySmelter } from '../packages/core/src/protocol/stations';
import {
  existingOutputClaimOf,
  planOutputClaimReceipt,
} from '../packages/core/src/protocol/outputClaimFlow';
import {
  countItemInInventory,
  type ActorInventory,
  type ItemSlot,
} from '../packages/core/src/protocol/items';
import type { PeerId, SemanticArtifact, SignedEnvelope } from '../packages/core/src/protocol/types';
import type { ExtendedTransportAdapter } from '../packages/daemon/src/adapters/webrtc';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { chunkStatePath } from '../packages/daemon/src/adapters/chunkStore';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';

const NOW = Date.now();
const tempDirs: string[] = [];
const stops: Array<() => Promise<unknown>> = [];

afterEach(async () => {
  vi.useRealTimers();
  while (stops.length) await stops.pop()!().catch(() => {});
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

type EnvelopeSigner = ReturnType<typeof createSigner>;

const makeSigners = (count: number): EnvelopeSigner[] =>
  Array.from({ length: count }, () => createSigner(generateSecretKeyHex()));

const emptySlot = (): null => null;

const inventoryOf = (slots: Array<ItemSlot | null>): ActorInventory => ({
  capacity: 8,
  heldSlot: 0,
  slots: [...slots, ...Array.from({ length: Math.max(0, 8 - slots.length) }, emptySlot)].slice(0, 8),
});

const fullFlourInventory = (): ActorInventory => inventoryOf(Array.from({ length: 8 }, () => ({ kind: 'item' as const, itemId: 'flour' as const, qty: 16 })));

type ToolCallResult = { ok: boolean; error?: string; data?: Record<string, unknown> };
const call = async (
  citizen: { callTool: (name: string, args: Record<string, unknown>) => Promise<unknown> },
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolCallResult> => (await citizen.callTool(name, args)) as ToolCallResult;

const createStove = async (citizen: Parameters<typeof call>[0]): Promise<string> => {
  const res = await call(citizen, 'create_artifact', {
    name: 'Oven', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 1, y: 0, z: 8 },
    stateText: 'idle', accessRule: 'public', catalogId: 'cooking_stove',
  });
  expect(res.ok).toBe(true);
  return String((res.data as { artifactId: string }).artifactId);
};

interface HarnessOptions {
  peers?: boolean;
  inventory?: ActorInventory;
  now?: () => number;
  dataDir?: string;
  roomId?: string;
}

const boot = async (options: HarnessOptions = {}) => {
  const remote = createSigner(generateSecretKeyHex());
  let handler: ((env: SignedEnvelope<unknown>, from: PeerId) => void) | null = null;
  const broadcast = vi.fn();
  const send = vi.fn();
  const transport = {
    kind: 'node-datachannel', appId: 'tabtown', roomId: options.roomId ?? 'p83-output-claims',
    start: async () => {}, stop: async () => {}, setChunks: () => {},
    send, broadcast,
    onMessage: (next: (env: SignedEnvelope<unknown>, from: PeerId) => void) => {
      handler = next;
      return () => { handler = null; };
    },
    peers: () => (options.peers ? [remote.peerId] : []),
    peerMeta: () => ({ chunk: '0_0', interest: ['0_0'], device: 'dev' }),
    sendTransform: () => {},
  } as unknown as ExtendedTransportAdapter;
  const storage = createMemoryStorage();
  const secretKeyHex = generateSecretKeyHex();
  const signer = createSigner(secretKeyHex);
  if (options.inventory) await storage.set('state:citizen', { inventory: options.inventory, lastSavedAt: 0 });
  const daemon = await createDaemonCitizen({
    secretKeyHex, displayName: 'Smith', chunks: ['0_0'], storage, transport,
    nativeStepMs: 0, antiEntropyMs: 0,
    ...(options.now ? { now: options.now } : {}),
    ...(options.dataDir ? { dataDir: options.dataDir, chunkFlushDebounceMs: 10 } : {}),
    ...(options.roomId ? { roomId: options.roomId } : {}),
  });
  await daemon.start();
  stops.push(() => daemon.stop());
  const pushRaw = (env: SignedEnvelope<unknown>, from: PeerId) => handler?.(env, from);
  const pushDoc = (doc: Y.Doc, author: EnvelopeSigner = remote) => {
    const env = author.sign({ type: 'crdt_update', chunk: '0_0', update: bytesToBase64(Y.encodeStateAsUpdate(doc)) });
    pushRaw(env as SignedEnvelope<unknown>, author.peerId);
  };
  const pushRecords = (originals: SemanticArtifact[], states: ArtifactStateRecord[], authors: EnvelopeSigner[], extra?: (doc: Y.Doc) => void, author: EnvelopeSigner = remote) => {
    const doc = new Y.Doc();
    const byPeer = new Map<PeerId, EnvelopeSigner>(authors.map((a) => [a.peerId, a]));
    byPeer.set(signer.peerId, signer);
    byPeer.set(remote.peerId, remote);
    doc.transact(() => {
      for (const artifact of originals) {
        const who = byPeer.get(artifact.creatorPeerId) ?? remote;
        doc.getMap('artifacts').set(artifact.artifactId, who.sign({ ...artifact, id: artifact.artifactId }));
      }
      for (const record of states) {
        const who = byPeer.get(record.actorPeerId) ?? remote;
        doc.getMap('artifactStates').set(record.id, who.sign(record));
      }
      extra?.(doc);
    });
    pushDoc(doc, author);
    return doc;
  };
  return { daemon, signer, secretKeyHex, storage, transport, remote, pushRaw, pushDoc, pushRecords, broadcast, send };
};

const baseArtifacts = (authors: EnvelopeSigner[], count: number, opts: { portable?: boolean; microGeo?: boolean } = {}): SemanticArtifact[] => {
  const out: SemanticArtifact[] = [];
  for (let i = 0; i < count; i += 1) {
    const creator = authors[i % authors.length]!;
    out.push({
      artifactId: `p83_base_${i}`,
      name: `Fixture ${i}`,
      parentKind: 'chunk_ground',
      parentId: '0_0',
      pos: { x: 1 + (i % 5) * 0.2, y: 0, z: 8 },
      creatorPeerId: creator.peerId,
      holderPeerId: creator.peerId,
      stateText: 'fixture',
      accessRule: 'public',
      portable: opts.portable ?? true,
      ...(opts.microGeo ? { microGeo: { version: 1 as const, parts: [] } } : {}),
      createdAt: 1_000 + i,
      lastMutatedAt: 1_000 + i,
      lastWitnessedAt: 1_000 + i,
      recentWitnesses: [],
      historyTail: [],
    });
  }
  return out;
};

const stateRecordsFor = (
  authors: EnvelopeSigner[],
  bases: SemanticArtifact[],
  counts: number[],
  timestamp = NOW - 5_000,
): ArtifactStateRecord[] => {
  let n = 0;
  const out: ArtifactStateRecord[] = [];
  for (let a = 0; a < authors.length; a += 1) {
    const author = authors[a]!;
    for (let j = 0; j < (counts[a] ?? 0); j += 1) {
      const base = bases[n % bases.length]!;
      const ts = timestamp + n;
      const record = { ...toStateRecord({ ...base, lastMutatedAt: ts }, author.peerId), createdAt: ts };
      out.push(record);
      n += 1;
    }
  }
  return out;
};

const remoteOven = (creator: EnvelopeSigner, batchId = 'out:p83_oven:batch-1'): SemanticArtifact => ({
  artifactId: 'p83_oven',
  name: 'Output Oven',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 1, y: 0, z: 8 },
  creatorPeerId: creator.peerId,
  holderPeerId: creator.peerId,
  stateText: 'Fresh bread on the surface',
  accessRule: 'public',
  portable: false,
  createdAt: 1_000,
  lastMutatedAt: 1_000,
  lastWitnessedAt: 1_000,
  recentWitnesses: [],
  historyTail: [],
  production: { output: { itemId: 'bread', qty: 1 }, lastBakedAt: 1_000, outputBatchId: batchId },
});

const minimalArtifact = (artifactId: string, actor: PeerId): SemanticArtifact => ({
  artifactId, name: 'x', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 1, y: 0, z: 8 },
  creatorPeerId: actor, holderPeerId: actor, stateText: 'x', accessRule: 'public', portable: false,
  createdAt: 1_000, lastMutatedAt: 1_000, lastWitnessedAt: 1_000, recentWitnesses: [], historyTail: [],
});

const receiptRecord = (artifactId: string, actor: PeerId, batchId: string, ts: number, claimId: string): ArtifactStateRecord =>
  toClaimReceiptRecord(minimalArtifact(artifactId, actor), createOutputClaim(actor, batchId, ts, claimId));

const readChunkDoc = (dir: string, roomId = 'p83-output-claims'): Y.Doc => {
  const raw = readFileSync(chunkStatePath(dir, roomId, '0_0'));
  const doc = new Y.Doc();
  Y.applyUpdate(doc, new Uint8Array(raw));
  return doc;
};

const ownStateEntries = (doc: Y.Doc, peerId: PeerId): ArtifactStateRecord[] => {
  const out: ArtifactStateRecord[] = [];
  for (const raw of doc.getMap<unknown>('artifactStates').values()) {
    const env = raw as SignedEnvelope<ArtifactStateRecord>;
    if (env?.payload?.actorPeerId === peerId) out.push(env.payload);
  }
  return out;
};

const composedFromDoc = (doc: Y.Doc): SemanticArtifact[] => {
  const originals: ArtifactRecord[] = [];
  for (const raw of doc.getMap<unknown>('artifacts').values()) {
    const env = raw as SignedEnvelope<ArtifactRecord>;
    if (env?.payload) originals.push(env.payload);
  }
  const states: ArtifactStateRecord[] = [];
  for (const raw of doc.getMap<unknown>('artifactStates').values()) {
    const env = raw as SignedEnvelope<ArtifactStateRecord>;
    if (env?.payload) states.push(env.payload);
  }
  return composeArtifacts(originals, states, [], undefined, { now: NOW + 60_000 });
};

const recipeFixture = async (total: number, options: HarnessOptions = {}) => {
  const h = await boot(options);
  const authors = makeSigners(4);
  const bases = baseArtifacts(authors, 50, { portable: true });
  const oven = remoteOven(authors[0]!);
  return { ...h, authors, bases, oven, total };
};

describe('P8.3 output claims and production conservation (#74 #79)', () => {
  test('1. full chunk rejects bake_bread without changing inventory, quota, stove, or emitting', async () => {
    const h = await boot({ inventory: inventoryOf([{ kind: 'item', itemId: 'flour', qty: 2 }]) });
    const stoveId = await createStove(h.daemon);
    const authors = makeSigners(4);
    const bases = baseArtifacts(authors, 50);
    h.pushRecords(bases, stateRecordsFor(authors, bases, [50, 50, 50, 50]), authors);
    // The quota check reads the raw map; wait until the fixture view is live before snapshotting.
    await vi.waitFor(() => expect((h.daemon.readResource('town://artifacts') as SemanticArtifact[]).some((a) => a.artifactId === 'p83_base_0')).toBe(true));
    const beforeQuota = h.daemon.budget.remaining();
    const beforeStove = (h.daemon.readResource('town://artifacts') as SemanticArtifact[]).find((a) => a.artifactId === stoveId)!;
    h.broadcast.mockClear();
    h.send.mockClear();
    const res = await call(h.daemon, 'artifact_action', { artifactId: stoveId, action: 'bake_bread' });
    expect(res.ok).toBe(false);
    expect(res.error).toBe('full_chunk');
    const inv = h.daemon.readResource('town://inventory') as ActorInventory;
    expect(countItemInInventory(inv, 'flour')).toBe(2);
    expect(h.daemon.budget.remaining().hourlyMutationsLeft).toBe(beforeQuota.hourlyMutationsLeft);
    const afterStove = (h.daemon.readResource('town://artifacts') as SemanticArtifact[]).find((a) => a.artifactId === stoveId)!;
    expect(afterStove).toEqual(beforeStove);
    expect(h.broadcast).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  }, 30_000);

  test('2. 199 states allows bake_bread to consume flour and one mutation quota', async () => {
    const h = await boot({ inventory: inventoryOf([{ kind: 'item', itemId: 'flour', qty: 2 }]) });
    const stoveId = await createStove(h.daemon);
    const authors = makeSigners(4);
    const bases = baseArtifacts(authors, 50);
    h.pushRecords(bases, stateRecordsFor(authors, bases, [50, 50, 50, 49]), authors);
    await vi.waitFor(() => expect((h.daemon.readResource('town://artifacts') as SemanticArtifact[]).some((a) => a.artifactId === 'p83_base_0')).toBe(true));
    const beforeQuota = h.daemon.budget.remaining();
    const res = await call(h.daemon, 'artifact_action', { artifactId: stoveId, action: 'bake_bread' });
    expect(res.ok).toBe(true);
    const inv = h.daemon.readResource('town://inventory') as ActorInventory;
    expect(countItemInInventory(inv, 'flour')).toBe(1);
    expect(h.daemon.budget.remaining().hourlyMutationsLeft).toBe(beforeQuota.hourlyMutationsLeft - 1);
  }, 30_000);

  test('3. full chunk rejects take_output and station_take output without receipts or pending', async () => {
    const h = await recipeFixture(200);
    const { authors, bases } = h;
    const oven: SemanticArtifact = {
      ...h.oven,
      catalogId: 'cooking_stove',
      station: { kind: 'smelter', smelter: { ...emptySmelter(1_000), output: { itemId: 'bread', qty: 1 }, outputBornAt: 1_000 } },
    };
    h.pushRecords([oven, ...bases], stateRecordsFor(authors, bases, [50, 50, 50, 50]), authors);
    await vi.waitFor(() => expect((h.daemon.readResource('town://artifacts') as SemanticArtifact[]).some((a) => a.artifactId === oven.artifactId)).toBe(true));
    const beforeQuota = h.daemon.budget.remaining();
    const take = await call(h.daemon, 'artifact_action', { artifactId: oven.artifactId, action: 'take_output' });
    expect(take.ok).toBe(false);
    expect(take.error).toBe('full_chunk');
    expect(Object.prototype.hasOwnProperty.call(take.data ?? {}, 'pending')).toBe(false);
    const station = await call(h.daemon, 'artifact_action', { artifactId: oven.artifactId, action: 'station_take', slot: 'output' });
    expect(station.ok).toBe(false);
    expect(station.error).toBe('full_chunk');
    expect(Object.prototype.hasOwnProperty.call(station.data ?? {}, 'pending')).toBe(false);
    expect(h.daemon.budget.remaining()).toEqual(beforeQuota);
    const after = (h.daemon.readResource('town://artifacts') as SemanticArtifact[]).find((a) => a.artifactId === oven.artifactId)!;
    expect(after.production?.output).toEqual({ itemId: 'bread', qty: 1 });
  }, 30_000);

  test('4. solo 199-state boundary deletes a newly written receipt when redemption fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtown-p83-claims-'));
    tempDirs.push(dir);
    const h = await recipeFixture(199, { dataDir: dir });
    const { authors, bases, oven } = h;
    h.pushRecords([oven, ...bases], stateRecordsFor(authors, bases, [50, 50, 50, 49]), authors);
    await vi.waitFor(() => expect((h.daemon.readResource('town://artifacts') as SemanticArtifact[]).some((a) => a.artifactId === oven.artifactId)).toBe(true));
    const res = await call(h.daemon, 'artifact_action', { artifactId: oven.artifactId, action: 'take_output' });
    expect(res.ok).toBe(false);
    expect(res.error).toBe('full_chunk');
    expect(countItemInInventory(h.daemon.readResource('town://inventory') as ActorInventory, 'bread')).toBe(0);
    const after = (h.daemon.readResource('town://artifacts') as SemanticArtifact[]).find((a) => a.artifactId === oven.artifactId)!;
    expect(after.production?.output).toEqual({ itemId: 'bread', qty: 1 });
    stops.pop();
    await h.daemon.stop();
    const doc = readChunkDoc(dir);
    expect(ownStateEntries(doc, h.signer.peerId)).toHaveLength(0);
    doc.destroy();
  }, 30_000);

  test('5. real inbound earlier claim arriving inside the window beats the local claim (#74)', async () => {
    const clock = NOW;
    const dir = mkdtempSync(join(tmpdir(), 'tabtown-p83-claims-'));
    tempDirs.push(dir);
    const h = await boot({ peers: true, now: () => clock, dataDir: dir, inventory: inventoryOf([{ kind: 'item', itemId: 'flour', qty: 2 }]) });
    const stoveId = await createStove(h.daemon);
    const baked = await call(h.daemon, 'artifact_action', { artifactId: stoveId, action: 'bake_bread' });
    expect(baked.ok).toBe(true);
    vi.useFakeTimers();
    const taken = await call(h.daemon, 'artifact_action', { artifactId: stoveId, action: 'take_output' });
    expect(taken.ok).toBe(true);
    const data = taken.data as { batchId: string; pending?: boolean };
    expect(data.pending).toBe(true);
    // A peer's receipt is 5 ms earlier than ours and arrives as a real crdt_update message.
    const remoteClaim = receiptRecord(stoveId, h.remote.peerId, data.batchId, clock - 5, 'claim-remote-earlier');
    h.pushRecords([], [remoteClaim], [h.remote]);
    await vi.advanceTimersByTimeAsync(OUTPUT_CLAIM_WINDOW_MS + 120);
    expect(countItemInInventory(h.daemon.readResource('town://inventory') as ActorInventory, 'bread')).toBe(0);
    const live = (h.daemon.readResource('town://artifacts') as SemanticArtifact[]).find((a) => a.artifactId === stoveId)!;
    expect(live.production?.output).toEqual({ itemId: 'bread', qty: 1 });
    stops.pop();
    await h.daemon.stop();
    const doc = readChunkDoc(dir);
    const composed = composedFromDoc(doc).find((a) => a.artifactId === stoveId)!;
    expect(composed.claimWinners?.find((w) => w.batchId === data.batchId)?.claimedBy).toBe(h.remote.peerId);
    const peerTake = applyArtifactAction(composed, inventoryFromPackSlots([]), 'take_output', clock + 1000, {
      actorPeerId: h.remote.peerId, batchId: data.batchId,
    });
    expect(peerTake.ok).toBe(true);
    expect(countItemInInventory(peerTake.inventory, 'bread')).toBe(1);
    doc.destroy();
  }, 30_000);

  test('6. an earlier claim merged only when the timer fires still blocks redemption', async () => {
    const clock = NOW;
    const h = await boot({ peers: true, now: () => clock, inventory: inventoryOf([{ kind: 'item', itemId: 'flour', qty: 2 }]) });
    const stoveId = await createStove(h.daemon);
    expect((await call(h.daemon, 'artifact_action', { artifactId: stoveId, action: 'bake_bread' })).ok).toBe(true);
    vi.useFakeTimers();
    const taken = await call(h.daemon, 'artifact_action', { artifactId: stoveId, action: 'take_output' });
    expect(taken.ok).toBe(true);
    const data = taken.data as { batchId: string; pending?: boolean };
    expect(data.pending).toBe(true);
    await vi.advanceTimersByTimeAsync(OUTPUT_CLAIM_WINDOW_MS - 1);
    // Arrives 1 ms before the window closes; the 64 ms view coalescer has not merged it yet.
    const remoteClaim = receiptRecord(stoveId, h.remote.peerId, data.batchId, clock - 5, 'claim-remote-late-arrival');
    h.pushRecords([], [remoteClaim], [h.remote]);
    await vi.advanceTimersByTimeAsync(1);
    expect(countItemInInventory(h.daemon.readResource('town://inventory') as ActorInventory, 'bread')).toBe(0);
    const live = (h.daemon.readResource('town://artifacts') as SemanticArtifact[]).find((a) => a.artifactId === stoveId)!;
    expect(live.production?.output).toEqual({ itemId: 'bread', qty: 1 });
  }, 30_000);

  test('7. a pending claim is dropped and onClaimLost fires exactly once when the batch disappears', async () => {
    const base = remoteOven(createSigner(generateSecretKeyHex()));
    const selfId = 'a'.repeat(64) as PeerId;
    const timers = new Map<number, unknown>();
    let nextTimer = 1;
    const lost = vi.fn();
    const redeemed = vi.fn();
    const coordinator: OutputClaimCoordinator = createOutputClaimCoordinator({
      selfActorId: selfId,
      hasPeers: () => true,
      now: () => NOW,
      setTimer: (fn) => { const handle = nextTimer++; timers.set(handle, fn); return handle; },
      clearTimer: (handle) => { timers.delete(handle as number); },
      onRedeem: () => { redeemed(); return true; },
      onClaimLost: lost,
    });
    const claim = receiptRecord(base.artifactId, selfId, 'out:p83_oven:batch-1', NOW, 'claim-self');
    const withClaim = { ...base, claimWinners: [{ batchId: 'out:p83_oven:batch-1', claimedBy: selfId, claimId: 'claim-self', actorId: selfId, ts: NOW }] };
    expect(coordinator.observe(withClaim)).toBe(false);
    expect(coordinator.pendingBatchId(base.artifactId)).toBe('out:p83_oven:batch-1');
    expect(timers.size).toBe(1);
    const consumed: SemanticArtifact = { ...base, production: { lastBakedAt: 1_000, output: null, outputBatchId: undefined }, claimWinners: undefined };
    coordinator.observe(consumed);
    expect(coordinator.pendingBatchId(base.artifactId)).toBeNull();
    expect(lost).toHaveBeenCalledTimes(1);
    coordinator.observe(consumed);
    expect(lost).toHaveBeenCalledTimes(1);
    expect(redeemed).not.toHaveBeenCalled();
    void claim;
  });

  test('8. two claims for the same batch inside the window reuse one receipt and redeem once', async () => {
    const clock = NOW;
    const dir = mkdtempSync(join(tmpdir(), 'tabtown-p83-claims-'));
    tempDirs.push(dir);
    const h = await boot({ peers: true, now: () => clock, dataDir: dir, inventory: inventoryOf([{ kind: 'item', itemId: 'flour', qty: 2 }]) });
    const stoveId = await createStove(h.daemon);
    expect((await call(h.daemon, 'artifact_action', { artifactId: stoveId, action: 'bake_bread' })).ok).toBe(true);
    const first = await call(h.daemon, 'artifact_action', { artifactId: stoveId, action: 'take_output' });
    const second = await call(h.daemon, 'artifact_action', { artifactId: stoveId, action: 'take_output' });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    const firstData = first.data as { claimId?: string; pending?: boolean };
    const secondData = second.data as { claimId?: string; pending?: boolean };
    expect(firstData.pending).toBe(true);
    expect(secondData.pending).toBe(true);
    expect(firstData.claimId).toBeTruthy();
    expect(secondData.claimId).toBe(firstData.claimId);
    expect(countItemInInventory(h.daemon.readResource('town://inventory') as ActorInventory, 'bread')).toBe(0);
    // Flush the 10 ms chunk debounce without reaching the 300 ms redemption window: exactly one receipt exists.
    await new Promise((resolve) => setTimeout(resolve, 90));
    const pendingDoc = readChunkDoc(dir);
    const pendingOwn = [...pendingDoc.getMap<unknown>('artifactStates').values()]
      .map((raw) => (raw as SignedEnvelope<ArtifactStateRecord>).payload)
      .filter((r) => r?.actorPeerId === h.signer.peerId && r.claimOutput);
    expect(pendingOwn).toHaveLength(1);
    pendingDoc.destroy();
    await new Promise((resolve) => setTimeout(resolve, OUTPUT_CLAIM_WINDOW_MS));
    expect(countItemInInventory(h.daemon.readResource('town://inventory') as ActorInventory, 'bread')).toBe(1);
    stops.pop();
    await h.daemon.stop();
    const doc = readChunkDoc(dir);
    const ownClaims = [...doc.getMap<unknown>('artifactStates').values()]
      .map((raw) => (raw as SignedEnvelope<ArtifactStateRecord>).payload)
      .filter((r) => r?.actorPeerId === h.signer.peerId && r.claimOutput);
    expect(ownClaims).toHaveLength(0); // pruned after redemption
    const ownFinal = [...doc.getMap<unknown>('artifactStates').values()]
      .map((raw) => (raw as SignedEnvelope<ArtifactStateRecord>).payload)
      .filter((r) => r?.actorPeerId === h.signer.peerId && !r.claimOutput);
    expect(ownFinal).toHaveLength(1);
    doc.destroy();
  }, 30_000);

  test('9. an existing own receipt is reused even when the state map is full', async () => {
    const clock = NOW;
    const dir = mkdtempSync(join(tmpdir(), 'tabtown-p83-claims-'));
    tempDirs.push(dir);
    const h = await boot({ peers: true, now: () => clock, dataDir: dir });
    vi.useFakeTimers();
    const authors = makeSigners(4);
    const bases = baseArtifacts(authors, 50);
    const oven = remoteOven(authors[0]!);
    const oldReceipt = receiptRecord(oven.artifactId, h.signer.peerId, 'out:p83_oven:batch-1', clock - 1000, 'claim-existing-old');
    // 200 states total: 199 foreign + the existing own receipt.
    const states199 = stateRecordsFor(authors, bases, [50, 50, 50, 49]);
    h.pushRecords([oven, ...bases], [...states199, oldReceipt], authors);
    await vi.advanceTimersByTimeAsync(80);
    expect((h.daemon.readResource('town://artifacts') as SemanticArtifact[]).some((a) => a.artifactId === oven.artifactId)).toBe(true);
    const res = await call(h.daemon, 'artifact_action', { artifactId: oven.artifactId, action: 'take_output' });
    expect(res.ok).toBe(true);
    expect((res.data as { claimId?: string }).claimId).toBe('claim-existing-old');
    expect((res.data as { pending?: boolean }).pending).toBe(true);
    stops.pop();
    await h.daemon.stop();
    const doc = readChunkDoc(dir);
    const stored = doc.getMap<unknown>('artifactStates').get(`p83_oven:claim:claim-existing-old`) as SignedEnvelope<ArtifactStateRecord> | undefined;
    expect(stored?.payload.claimOutput?.claimId).toBe('claim-existing-old');
    expect(ownStateEntries(doc, h.signer.peerId).filter((r) => r.claimOutput)).toHaveLength(1);
    doc.destroy();
  }, 30_000);

  test('10. a full backpack rejects take_output before writing any receipt or consuming quota', async () => {
    const h = await boot({ inventory: fullFlourInventory() });
    const authors = makeSigners(4);
    const oven = remoteOven(authors[0]!);
    h.pushRecords([oven], [], authors);
    await vi.waitFor(() => expect((h.daemon.readResource('town://artifacts') as SemanticArtifact[]).some((a) => a.artifactId === oven.artifactId)).toBe(true));
    const beforeQuota = h.daemon.budget.remaining();
    h.broadcast.mockClear();
    const res = await call(h.daemon, 'artifact_action', { artifactId: oven.artifactId, action: 'take_output' });
    expect(res.ok).toBe(false);
    expect(res.error).toBe('backpack_full');
    expect(h.daemon.budget.remaining()).toEqual(beforeQuota);
    expect(h.broadcast).not.toHaveBeenCalled();
    expect((h.daemon.readResource('town://artifacts') as SemanticArtifact[]).find((a) => a.artifactId === oven.artifactId)?.production?.output)
      .toEqual({ itemId: 'bread', qty: 1 });
    // No receipt was written: own state entries are empty in the live document.
    await vi.waitFor(() => {
      const owners = (h.daemon.readResource('town://artifacts') as SemanticArtifact[]).find((a) => a.artifactId === oven.artifactId)?.claimWinners;
      expect(owners ?? []).toEqual([]);
    });
  }, 30_000);

  test('11. a redemption triggered synchronously during another write is not overwritten', async () => {
    let clock = NOW;
    const h = await boot({ now: () => clock, inventory: inventoryOf([{ kind: 'item', itemId: 'flour', qty: 2 }]) });
    const stoveA = await createStove(h.daemon);
    const stoveB = await createStove(h.daemon);
    expect((await call(h.daemon, 'artifact_action', { artifactId: stoveA, action: 'bake_bread' })).ok).toBe(true);
    expect((await call(h.daemon, 'artifact_action', { artifactId: stoveB, action: 'bake_bread' })).ok).toBe(true);
    const artifactsBefore = h.daemon.readResource('town://artifacts') as SemanticArtifact[];
    const batchA = claimableOutputOf(artifactsBefore.find((a) => a.artifactId === stoveA)!, clock)!.batchId;
    const artB = (h.daemon.readResource('town://artifacts') as SemanticArtifact[]).find((a) => a.artifactId === stoveB)!;
    const batchB = claimableOutputOf(artB, clock)!.batchId;
    // Both winning receipts arrive as one unobserved remote update (the 64 ms view coalescer has not run yet).
    const receipts = [
      receiptRecord(stoveA, h.signer.peerId, batchA, clock - 1, 'claim-local-A'),
      receiptRecord(stoveB, h.signer.peerId, batchB, clock - 1, 'claim-local-B'),
    ];
    h.pushRecords([], receipts, [h.signer]);
    // Mutating A forces the coalesced view refresh; redeeming A writes a state record whose nested refresh
    // synchronously redeems B while A's write is still in flight.
    clock += 10_000;
    const mutated = await call(h.daemon, 'mutate_artifact', { artifactId: stoveA, actionVerb: 'update', newStateText: 'busy' });
    expect(mutated.ok).toBe(true);
    const inv = h.daemon.readResource('town://inventory') as ActorInventory;
    expect(countItemInInventory(inv, 'bread')).toBe(2);
    const artifacts = h.daemon.readResource('town://artifacts') as SemanticArtifact[];
    expect(artifacts.find((a) => a.artifactId === stoveA)?.production?.output ?? null).toBeNull();
    expect(artifacts.find((a) => a.artifactId === stoveB)?.production?.output ?? null).toBeNull();
  }, 30_000);

  test('12. forged receipt with the actor payload set to self but signed by another peer is ignored', () => {
    const self = createSigner(generateSecretKeyHex());
    const other = createSigner(generateSecretKeyHex());
    const batchId = 'out:p83_oven:batch-1';
    const forged = receiptRecord('p83_oven', self.peerId, batchId, NOW, 'claim-forged');
    const forgedEnv = other.sign(forged);
    const entries: Array<[string, unknown]> = [[forged.id, forgedEnv]];
    expect(existingOutputClaimOf(entries, 'p83_oven', self.peerId, batchId)).toBeNull();
    const valid = receiptRecord('p83_oven', self.peerId, batchId, NOW + 10, 'claim-valid');
    const validEnv = self.sign(valid);
    expect(existingOutputClaimOf([[valid.id, validEnv]], 'p83_oven', self.peerId, batchId)).toEqual(valid.claimOutput);
    // Other-actor receipts for the same batch are not "existing own" receipts either.
    const otherClaim = receiptRecord('p83_oven', other.peerId, batchId, NOW - 5, 'claim-other');
    expect(existingOutputClaimOf([[otherClaim.id, other.sign(otherClaim)]], 'p83_oven', self.peerId, batchId)).toBeNull();
    // staleKeys plan still identifies this actor's duplicate receipts (unchanged contract).
    const plan = planOutputClaimReceipt({
      artifact: minimalArtifact('p83_oven', self.peerId), actorId: self.peerId, batchId,
      now: NOW + 20, claimId: 'claim-new', existing: [[valid.id, validEnv]],
    });
    expect(plan.staleKeys).toEqual([valid.id]);
  });
});
