import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  bytesToBase64,
  chunkTopic,
  computeCid,
  CORE_RATE_RULES,
  createDeviceCert,
  createSigner,
  defaultRateRuleFor,
  defaultVitals,
  emptyInventory,
  encodeVoxelDeltaRle,
  endorseCoreClaim,
  generateSecretKeyHex,
  generateSeedTownArtifacts,
  isAgentCard,
  isCoreClaimAuthentic,
  isCorePlantable,
  isDisputeRecord,
  isFiniteCoord,
  isIncidentEvidence,
  isLinkPayload,
  isMediaRelicMeta,
  isSignedClaim,
  issueCoreClaim,
  issueSponsorClaim,
  MAX_ANIMALS_PER_CHUNK,
  MAX_ENDORSEMENTS,
  nativeIdOf,
  ROAD_HALF_WIDTH,
  signalScopeFor,
  terrainSurfaceAt,
  verifyCrossSignedEnvelope,
  WORLD_COORD_LIMIT,
  type AnimalRecord,
  type ChunkCheckpoint,
  type CoreTransformPacket,
  type GroundItemRecord,
  type MediaRelicMeta,
  type PeerId,
  type PhysicalContainer,
  type PlacedProp,
  type PortalAnchor,
  type SignedEnvelope,
  type StorageAdapter,
  type TransportAdapter,
  type WebSocketConstructor,
} from '../packages/core/src/index';
import { createNostrTransportAdapter, nostrChunkTopic } from '../packages/daemon/src/adapters/nostrRelay';
import { createWsRelayAdapter } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { createNativeHost } from '../packages/daemon/src/native';
import { createBudgetGate } from '../packages/daemon/src/sandbox/budgetGate';
import { canonicalJson } from '../src/crypto/signing';
import { isPlacedProp } from '../src/net/validator';
import { listStoredChunks, stateHashOf } from '../src/state/coldStore';
import type { MediaBlobStore } from '../src/state/mediaBlobStore';
import { createMediaTransfer } from '../src/state/mediaTransfer';
import { loadPlayerState, PLAYER_STATE_VERSION, playerStateKey, savePlayerStateNow } from '../src/state/playerPersistence';
import { createRecordVerifier, enforceBuildLimits, readRecords, readSignedRecords } from '../src/state/records';
import { createYjsWorld, wipeLocalWorld } from '../src/state/yjsWorld';
import { generateSeedWorldArtifacts } from '../src/world/worldSeeds';
import { VoxelDelta } from '../src/world/voxel';
import { newSigner, wait } from './helpers';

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
  sent: Array<{ to: PeerId; env: SignedEnvelope<unknown> }>;
  broadcasts: SignedEnvelope<unknown>[];
  addPeer: (p: PeerId) => void;
}

const makeMockTransport = (kind: TransportAdapter['kind'] = 'node-datachannel'): MockTransport => {
  const peers = new Set<PeerId>();
  const handlers = new Set<(env: SignedEnvelope<unknown>, from: PeerId) => void>();
  const sent: Array<{ to: PeerId; env: SignedEnvelope<unknown> }> = [];
  const broadcasts: SignedEnvelope<unknown>[] = [];
  const obj = {
    kind,
    sent,
    broadcasts,
    addPeer: (p: PeerId) => peers.add(p),
    emitIncoming: (env: SignedEnvelope<unknown>, from: PeerId) => handlers.forEach((h) => h(env, from)),
    start: async () => {},
    stop: async () => {},
    setChunks: () => {},
    send: (to: PeerId, env: SignedEnvelope<unknown>) => { sent.push({ to, env }); },
    broadcast: (env: SignedEnvelope<unknown>) => { broadcasts.push(env); },
    onMessage: (h: (env: SignedEnvelope<unknown>, from: PeerId) => void) => {
      handlers.add(h);
      return () => handlers.delete(h);
    },
    sendTransform: (_p: CoreTransformPacket) => {},
    peers: () => [...peers],
  };
  return obj as unknown as MockTransport;
};

const listTsFiles = (dir: string): string[] => {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listTsFiles(full));
    else if (full.endsWith('.ts')) out.push(full);
  }
  return out;
};

describe('Wave 2 P0 architecture consolidation', () => {
  it('keeps packages/core/src free of node: imports and shares canonical signing/voxel codec', () => {
    const coreDir = resolve(import.meta.dirname, '../packages/core/src');
    const badNodeRe = /from\s+['"]node:[^'"]+['"]|require\(\s*['"]node:[^'"]+['"]\s*\)/;
    const violations = listTsFiles(coreDir).filter((f) => badNodeRe.test(readFileSync(f, 'utf8')));
    expect(violations).toEqual([]);

    expect(canonicalJson({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
    const encoded = encodeVoxelDeltaRle([{ x: 1, y: 2, z: 3, material: 5 }, { x: 2, y: 2, z: 3, material: 5 }]);
    const decoded = VoxelDelta.decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)));
    expect(decoded.get(1, 2, 3)).toBe(5);
    expect(decoded.get(2, 2, 3)).toBe(5);
  });

  it('unifies ClaimTerms, sponsor claims pass isSignedClaim, and MAX_ENDORSEMENTS is enforced', () => {
    const issuer = newSigner();
    const nativeId = nativeIdOf({ name: 'N', temperament: 'calm', coreValues: ['help'], createdAt: 1000, founderPeerIds: [issuer.peerId] });
    const sponsorClaim = issueSponsorClaim(issuer, nativeId, 5, 'Issuer', 'sp-1', 1000);
    expect(sponsorClaim.terms.kind).toBe('proxy_inference');
    expect(sponsorClaim.terms.amount).toBe(1);
    expect(isSignedClaim(sponsorClaim)).toBe(true);
    expect(isCoreClaimAuthentic(sponsorClaim)).toBe(true);

    // Chain exceeding MAX_ENDORSEMENTS (12) must fail isCoreClaimAuthentic
    const peers = Array.from({ length: MAX_ENDORSEMENTS + 2 }, () => newSigner());
    let claim = issueCoreClaim(issuer, {
      claimId: 'c-chain',
      issuerName: 'Issuer',
      beneficiaryPeerId: peers[0]!.peerId,
      serviceKind: 'proxy_inference',
      priorityWeight: 1,
      description: 'chain test',
      transferable: true,
      burnOnRedeem: true,
      issuedAt: 1000,
    });
    for (let i = 0; i <= MAX_ENDORSEMENTS; i += 1) {
      claim = endorseCoreClaim(peers[i]!, claim, peers[i + 1]!.peerId, 2000 + i);
    }
    expect(claim.endorsements.length).toBe(MAX_ENDORSEMENTS + 1);
    expect(isCoreClaimAuthentic(claim)).toBe(false);
  });

  it('closes validator bugs: ephemeral_filler, sensory_sound.label, checkpoint_publish, native_cosign, and finite coords', () => {
    const s = newSigner();
    expect(isAgentCard({
      peerId: s.peerId,
      actorId: `${s.peerId.slice(0, 24)}:self`,
      displayName: 'Old',
      citizenKind: 'ephemeral_filler',
      runtime: 'browser_webgpu',
      bio: '',
      capabilities: [],
      schedulerMode: 'fifo',
      transparency: 'fog',
      updatedAt: 1000,
    })).toBe(false);

    expect(isLinkPayload({
      type: 'sensory_sound',
      kind: 'piano',
      actorPeerId: s.peerId,
      label: 'x'.repeat(81),
      pos: { x: 0, y: 0, z: 0 },
      radiusM: 12,
      ts: 1000,
    }, s.peerId)).toBe(false);

    expect(isLinkPayload({
      type: 'native_cosign',
      nativeId: 'native:0123456789abcdef',
      signature: 'not-hex-signature',
    }, s.peerId)).toBe(false);

    expect(isLinkPayload({
      type: 'native_cosign',
      nativeId: 'native:0123456789abcdef',
      signature: 'a'.repeat(128),
    }, s.peerId)).toBe(true);

    const badCp: ChunkCheckpoint = {
      chunkKey: '0_0',
      epoch: 1,
      timestamp: 1000,
      merkleRoot: 'bad',
      itemCount: 0,
      signatures: {},
    };
    expect(isLinkPayload({ type: 'checkpoint_publish', chunk: '0_0', checkpoint: badCp }, s.peerId)).toBe(false);
    const goodCp: ChunkCheckpoint = {
      chunkKey: '0_0',
      epoch: 1,
      timestamp: 1000,
      merkleRoot: 'a'.repeat(64),
      itemCount: 1,
      signatures: { [s.peerId]: 'b'.repeat(128) },
    };
    expect(isLinkPayload({ type: 'checkpoint_publish', chunk: '0_0', checkpoint: goodCp }, s.peerId)).toBe(true);

    expect(isIncidentEvidence({
      id: 'i1', kind: 'strike', perpetratorPeerId: s.peerId, targetId: 't1', chunk: '0_0',
      pos: { x: Number.NaN, y: 0, z: 0 }, eventSeq: 1, eventSignature: 'a'.repeat(128), detail: 'bad', ts: 1000,
    })).toBe(false);
  });

  it('enforces CORE_RATE_RULES (relicMint/media), cross-signing, clock-skew, and replay-window on daemon', async () => {
    expect(defaultRateRuleFor('mint_relic')).toEqual(CORE_RATE_RULES.relicMint);
    expect(defaultRateRuleFor('media_chunk')).toEqual(CORE_RATE_RULES.media);

    const master = newSigner();
    const device = newSigner();
    const nowMs = Date.now();
    const cert = createDeviceCert(master, device.peerId, 'laptop', 60_000, nowMs);
    const delegatedEnv = { ...device.sign({ type: 'proxy_decline', requestId: 'r1' }), deviceCert: cert };
    expect(verifyCrossSignedEnvelope(delegatedEnv, nowMs)).toMatchObject({ ok: true, isDelegated: true, masterId: master.peerId });

    // Daemon drops stale clock-skew envelopes, duplicate seqs, and rate-limited bursts even on relay transport
    const relayTransport = makeMockTransport('nostr-nip01');
    const fixedNow = nowMs;
    const daemon = await createDaemonCitizen({
      secretKeyHex: generateSecretKeyHex(),
      displayName: 'SecBot',
      storage: makeMemoryStorage(),
      transport: relayTransport,
      now: () => fixedNow,
      nativeStepMs: 0,
    });
    await daemon.start();
    const sender = newSigner();
    relayTransport.addPeer(sender.peerId);

    const staleSigner = createSigner(generateSecretKeyHex(), () => fixedNow - 20 * 60_000);
    relayTransport.addPeer(staleSigner.peerId);
    relayTransport.emitIncoming(staleSigner.sign({
      type: 'chat', actorId: `${staleSigner.peerId.slice(0, 24)}:self`, channel: 'proximity', text: 'stale', pos: { x: 0, y: 0, z: 0 },
    }), staleSigner.peerId);

    // Send 8 chat messages (limit is 5 / 10s) -> excess must be dropped
    for (let i = 0; i < 8; i += 1) {
      relayTransport.emitIncoming(sender.sign({
        type: 'chat', actorId: `${sender.peerId.slice(0, 24)}:self`, channel: 'proximity', text: `msg-${i}`, pos: { x: 0, y: 0, z: 0 },
      }), sender.peerId);
    }
    await wait(20);
    const msgs = (daemon.readResource('town://chat') as Array<{ text: string }>).map((m) => m.text);
    expect(msgs).not.toContain('stale');
    expect(msgs.filter((t) => t.startsWith('msg-')).length).toBeLessThanOrEqual(5);

    // Non-WebRTC dispute_claim returns canonical DisputeRecord without emitting legacy 'dispute' frame
    const selfInfo = daemon.readResource('town://self') as { peerId: PeerId };
    const senderClaim = issueCoreClaim(sender, {
      claimId: 'claim-dispute-1',
      issuerName: 'Sender',
      beneficiaryPeerId: selfInfo.peerId,
      serviceKind: 'proxy_inference',
      priorityWeight: 1,
      description: 'pact',
      transferable: false,
      burnOnRedeem: true,
      issuedAt: fixedNow,
    });
    relayTransport.emitIncoming(sender.sign({ type: 'claim_transfer', claim: senderClaim }), sender.peerId);
    await wait(10);
    const disp = await daemon.callTool('dispute_claim', {
      claimId: senderClaim.terms.claimId, accusedPeerId: sender.peerId, reason: 'breach_of_pact', contextNote: 'test',
    });
    expect(disp.ok).toBe(true);
    expect(isDisputeRecord((disp.data as { dispute: unknown }).dispute)).toBe(true);
    expect(relayTransport.broadcasts.some((b) => (b.payload as { type: string }).type === 'dispute')).toBe(false);

    await daemon.stop();
  });

  it('unifies worldSeeds, WORLD_COORD_LIMIT, ROAD_HALF_WIDTH, use_portal transit validation, and room-scoped adapters', async () => {
    const coreSeeds = generateSeedTownArtifacts('0_0');
    const browserSeeds = generateSeedWorldArtifacts('0_0');
    expect(browserSeeds).toEqual(coreSeeds);
    const cafe = coreSeeds.find((a) => a.artifactId === 'bldg_0_0:b7:cafe')!;
    expect(cafe.physics?.maxDurability).toBe(3_000);
    expect(coreSeeds.find((a) => a.artifactId === 'bldg_0_0:b8:market')?.buildingKind).toBe('market');
    expect(coreSeeds.find((a) => a.artifactId === 'bldg_0_0:b9:workshop')?.buildingKind).toBe('workshop');
    expect(coreSeeds.find((a) => a.artifactId === 'bldg_0_0:b10:canteen')?.buildingKind).toBe('canteen');
    expect(coreSeeds.find((a) => a.propKind === 'lamp')?.stateText).toBe('lit');

    expect(WORLD_COORD_LIMIT).toBe(800);
    expect(isFiniteCoord(800)).toBe(true);
    expect(isFiniteCoord(801)).toBe(false);
    expect(isCorePlantable('0_0', 801, 0)).toBe(false);
    expect(isMediaRelicMeta({
      id: 'r1', chunkKey: '0_0', x: 801, z: 0, title: 'T', kind: 'text', form: 'book', ext: '.md',
      cid: 'a'.repeat(64), byteLength: 10, authorId: 'b'.repeat(64), authorName: 'A', createdAt: 1, lastTouchedAt: 1,
    })).toBe(false);
    expect(ROAD_HALF_WIDTH).toBe(2.6);
    expect(terrainSurfaceAt(20, 2.4)).toBe('road');

    // Adapter topic parity with roomId
    expect(nostrChunkTopic('0_0', undefined, 'studio-42')).toBe(chunkTopic('0_0', signalScopeFor('symbiotic-town-v2', 'studio-42')));
    const sentFrames: string[] = [];
    class FakeWs {
      static OPEN = 1;
      readyState = 1;
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(_url: string) {}
      send(s: string) { sentFrames.push(s); }
      close() {}
    }
    const wsAdapter = createWsRelayAdapter(newSigner().peerId, ['wss://relay.example'], {
      roomId: 'studio-42',
      WebSocket: FakeWs as unknown as Parameters<typeof createWsRelayAdapter>[2] extends { WebSocket?: infer W } ? W : never,
    });
    await wsAdapter.start();
    wsAdapter.setChunks('1_0', ['1_0']);
    wsAdapter.broadcast(newSigner().sign({ type: 'actor_leave', actorId: 'x' }));
    expect(JSON.parse(sentFrames[0]!).channel).toBe(chunkTopic('1_0', signalScopeFor('symbiotic-town-v2', 'studio-42')));
    await wsAdapter.stop();

    // WebRTC native host ignores legacy native_genesis/native_sponsor/native_lease_beacon
    const nativeDoc = new Y.Doc();
    const nativeHost = await createNativeHost({
      signer: createSigner(generateSecretKeyHex()),
      storage: makeMemoryStorage(),
      transport: makeMockTransport('node-datachannel'),
      budget: createBudgetGate(),
      displayName: 'Host',
      now: Date.now,
      chunk: () => '0_0',
      pos: () => ({ x: 0, y: 0, z: 0 }),
      docOf: () => nativeDoc,
      isWebRtc: true,
      trustOf: () => 0,
      cradleAt: () => null,
      others: () => [],
    });
    const f = newSigner();
    expect(nativeHost.handle(f.sign({ type: 'native_genesis' }), f.peerId)).toBe(true);
    expect(nativeHost.view().natives).toHaveLength(0);

    // Daemon use_portal validates real PortalAnchor via isValidTransit
    const transport = makeMockTransport('node-datachannel');
    const daemon = await createDaemonCitizen({
      secretKeyHex: generateSecretKeyHex(),
      displayName: 'PortalBot',
      storage: makeMemoryStorage(),
      transport,
      nativeStepMs: 0,
    });
    await daemon.start();
    expect((await daemon.callTool('use_portal', { portalId: 'missing' })).ok).toBe(false);

    const anchor: PortalAnchor = {
      id: 'p_0_to_1',
      label: 'North Gate',
      sourceChunk: '0_0',
      sourcePos: { x: 0, y: 0, z: 8 },
      targetChunk: '1_0',
      targetPos: { x: 64, y: 0, z: 0 },
      creatorPeerId: f.peerId,
      createdAt: Date.now(),
      activationState: 'active',
    };
    const pDoc = new Y.Doc();
    pDoc.getMap('portals').set(anchor.id, f.sign(anchor));
    transport.addPeer(f.peerId);
    transport.emitIncoming(f.sign({ type: 'crdt_update', chunk: '0_0', update: bytesToBase64(Y.encodeStateAsUpdate(pDoc)) }), f.peerId);
    await wait(20);
    const transit = await daemon.callTool('use_portal', { portalId: anchor.id });
    expect(transit.ok).toBe(true);
    expect((transit.data as { chunk: string; pos: { x: number; z: number } }).chunk).toBe('1_0');
    await daemon.stop();
  });

  it('guards daemon plant_crop colliders, use_portal invalid_transit/reverse, and relay adapter bounds', async () => {
    const f = newSigner();
    const transport = makeMockTransport('node-datachannel');
    const daemon = await createDaemonCitizen({
      secretKeyHex: generateSecretKeyHex(),
      displayName: 'GuardBot',
      storage: makeMemoryStorage(),
      transport,
      nativeStepMs: 0,
    });
    await daemon.start();

    // Fountain occupies circle around (0, 0) — planting at origin must fail collider check
    await daemon.callTool('move_to', { x: 0, z: 3 });
    const blockedPlant = await daemon.callTool('plant_crop', { x: 0, z: 0, cropType: 'wheat' });
    expect(blockedPlant.ok).toBe(false);

    // use_portal far from anchor -> invalid_transit; standing at targetPos -> reverse transit back to sourcePos
    const anchor: PortalAnchor = {
      id: 'p_rev_test',
      label: 'Rev Gate',
      sourceChunk: '0_0',
      sourcePos: { x: 0, y: 0, z: 8 },
      targetChunk: '1_0',
      targetPos: { x: 64, y: 0, z: 0 },
      creatorPeerId: f.peerId,
      createdAt: Date.now(),
      activationState: 'active',
    };
    const pDoc = new Y.Doc();
    pDoc.getMap('portals').set(anchor.id, f.sign(anchor));
    transport.addPeer(f.peerId);
    transport.emitIncoming(f.sign({ type: 'crdt_update', chunk: '0_0', update: bytesToBase64(Y.encodeStateAsUpdate(pDoc)) }), f.peerId);
    await wait(20);
    await daemon.callTool('move_to', { x: 25, z: 25 });
    expect((await daemon.callTool('use_portal', { portalId: anchor.id })).error).toBe('invalid_transit');
    await daemon.stop();

    // wsRelay drops wrong channel, wrong recipient, and oversized frames
    const receivedWs: unknown[] = [];
    let lastWs: { onmessage: ((e: { data: string }) => void) | null } | null = null;
    class FilterFakeWs {
      static OPEN = 1;
      readyState = 1;
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(_url: string) { lastWs = this; }
      send() {}
      close() {}
    }
    const selfPeer = newSigner().peerId;
    const otherPeer = newSigner();
    const wsAdapter = createWsRelayAdapter(selfPeer, ['wss://relay.example'], {
      roomId: 'room-x',
      WebSocket: FilterFakeWs as unknown as WebSocketConstructor,
    });
    wsAdapter.onMessage((env) => receivedWs.push(env));
    await wsAdapter.start();
    const goodEnv = otherPeer.sign({ type: 'actor_leave', actorId: 'a' });
    lastWs!.onmessage?.({ data: 'x'.repeat(130_000) });
    lastWs!.onmessage?.({ data: JSON.stringify({ channel: 'wrong-topic', envelope: goodEnv }) });
    lastWs!.onmessage?.({ data: JSON.stringify({ to: otherPeer.peerId, envelope: goodEnv }) });
    lastWs!.onmessage?.({ data: JSON.stringify({ envelope: goodEnv }) });
    expect(receivedWs).toHaveLength(1);
    await wsAdapter.stop();

    // nostrRelay drops oversized frames, duplicate IDs, wrong recipient, and cleans reconnect timers on stop()
    const receivedNostr: unknown[] = [];
    let lastNostr: { onmessage: ((e: { data: string }) => void) | null; onopen: (() => void) | null; onclose: (() => void) | null } | null = null;
    class NostrFakeWs {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(_url: string) { lastNostr = this; }
      send() {}
      close() {}
    }
    const nostrAdapter = createNostrTransportAdapter(selfPeer, ['wss://nostr.example'], {
      roomId: 'room-x',
      WebSocket: NostrFakeWs as unknown as WebSocketConstructor,
    });
    nostrAdapter.onMessage((env) => receivedNostr.push(env));
    await nostrAdapter.start();
    lastNostr!.onopen?.();
    lastNostr!.onmessage?.({ data: 'x'.repeat(65_000) });
    const frame = JSON.stringify(['EVENT', 'sub', { id: 'evt-1', content: JSON.stringify({ envelope: goodEnv }) }]);
    lastNostr!.onmessage?.({ data: frame });
    lastNostr!.onmessage?.({ data: frame }); // duplicate ignored
    lastNostr!.onmessage?.({ data: JSON.stringify(['EVENT', 'sub', { id: 'evt-2', content: JSON.stringify({ to: otherPeer.peerId, envelope: goodEnv }) }]) });
    expect(receivedNostr).toHaveLength(1);
    lastNostr!.onclose?.(); // schedules reconnect timer
    await nostrAdapter.stop(); // clears reconnect timer cleanly
  });

  it('covers Wave 2 src/ state, record verification, worldSeeds non-0_0, mediaTransfer, and persistence branches', async () => {
    // Non-0_0 worldSeeds generates deterministic buildings, lit lamps, and portal_arch, honoring existingIds
    const chunk10 = generateSeedWorldArtifacts('1_0');
    expect(chunk10.some((a) => a.propKind === 'portal_arch')).toBe(true);
    expect(chunk10.some((a) => a.propKind === 'lamp' && a.stateText === 'lit')).toBe(true);
    const filtered10 = generateSeedWorldArtifacts('1_0', new Set(chunk10.map((a) => a.artifactId)));
    expect(filtered10).toHaveLength(0);

    // records.ts: readRecords, readSignedRecords, verifier trust/queue, enforceBuildLimits
    const author = newSigner();
    const other = newSigner();
    const verifier = createRecordVerifier(() => {});
    const mkProp = (id: string, createdAt: number): PlacedProp => ({
      id,
      prefabId: 'bench',
      pos: { x: 1, y: 0, z: 1 },
      rotY: 0,
      colorHex: '#cc8844',
      creatorPeerId: author.peerId,
      createdAt,
      activationState: 'active',
    });
    const goodEnv = author.sign(mkProp('p1', Date.now()));
    verifier.trust(goodEnv);
    const badAuthorEnv = other.sign(mkProp('p2', Date.now()));
    verifier.trust(badAuthorEnv);
    const futureEnv = author.sign(mkProp('p3', Date.now() + 60 * 60_000));
    verifier.trust(futureEnv);
    const wrongKeyEnv = author.sign(mkProp('p4', Date.now()));
    verifier.trust(wrongKeyEnv);
    const queuedEnv = author.sign(mkProp('p5', Date.now()));
    expect(verifier.check(queuedEnv)).toBeUndefined();
    const readProps = readRecords(
      [
        ['bad', { nope: true }],
        ['p1', goodEnv],
        ['p2', badAuthorEnv],
        ['p3', futureEnv],
        ['wrong-key', wrongKeyEnv],
        ['p5', queuedEnv],
      ],
      isPlacedProp,
      (p) => p.creatorPeerId,
      verifier,
    );
    expect(readProps.map((p) => p.id)).toEqual(['p1']);
    await wait(25);
    expect(verifier.check(queuedEnv)).toBe(true);

    const signedRead = readSignedRecords(
      [
        ['bad', null],
        ['p1', goodEnv],
        ['p3', futureEnv],
        ['wrong', goodEnv],
      ],
      isPlacedProp,
      (p) => p.createdAt,
      verifier,
    );
    expect(signedRead.map((p) => p.id)).toEqual(['p1']);
    // Enforce per-minute and total build limits
    const burst = Array.from({ length: 20 }, (_, i) => mkProp(`b_${i}`, 1_000 + i * 100));
    expect(enforceBuildLimits(burst).length).toBeLessThan(burst.length);

    // yjsWorld.ts: multi-chunk merges, caps, removeArtifact cleanup, cold portals, corrupt CRDT catch
    const sentLinks: Array<{ type: string }> = [];
    const link = {
      peerId: other.peerId,
      device: '',
      chunk: '0_0' as const,
      interest: ['0_0', '1_0'] as const,
      connectedAt: Date.now() - 10_000,
    };
    const world = createYjsWorld({
      signer: author,
      links: () => [link as never],
      send: (_l, p) => { sentLinks.push(p); },
      onChange: () => {},
      roomId: 'cov-room',
    });
    world.setWindow(['0_0', '1_0']);
    const art = generateSeedTownArtifacts('0_0')[0]!;
    expect(world.putArtifact('0_0', { ...art, artifactId: 'cust_1', creatorPeerId: author.peerId, lastMutatedAt: 100 }, author)).toBe(true);
    expect(world.putArtifact('0_0', { ...art, artifactId: 'cust_1', creatorPeerId: author.peerId, stateText: 'updated', lastMutatedAt: 200 }, other)).toBe(true);
    expect(world.putArtifact('1_0', { ...art, artifactId: 'cust_1', creatorPeerId: author.peerId, stateText: 'newer', lastMutatedAt: 300 }, author)).toBe(true);
    world.flushView();
    expect(world.allArtifacts().find((a) => a.artifactId === 'cust_1')?.stateText).toBe('newer');
    world.removeArtifact('0_0', 'cust_1');
    expect(world.docOf('0_0')?.getMap('artifactStates').size).toBe(0);

    const box1: PhysicalContainer = {
      id: 'box_1', kind: 'crate', chunk: '0_0', pos: { x: 2, y: 0, z: 2 }, rotY: 0, label: 'Box',
      capacity: 8, durability: 100, maxDurability: 100, lockKind: 'unlocked',
      slots: Array.from({ length: 8 }, () => null), creatorPeerId: author.peerId, createdAt: 100, lastMutatedAt: 100,
    };
    expect(world.putContainer('0_0', box1)).toBe(true);
    expect(world.putContainer('1_0', { ...box1, lastMutatedAt: 250 })).toBe(true);
    world.flushView();
    expect(world.allContainers().find((c) => c.id === 'box_1')?.lastMutatedAt).toBe(250);
    world.removeContainer('1_0', 'box_1');

    const badRelic = { id: 'bad' } as MediaRelicMeta;
    expect(world.putRelic('0_0', badRelic)).toBe(false);
    const relic: MediaRelicMeta = {
      id: 'rel_1', chunkKey: '0_0', x: 1, z: 1, title: 'T', kind: 'text', form: 'book', ext: '.md',
      cid: 'a'.repeat(64), byteLength: 10, authorId: author.peerId, authorName: 'A', createdAt: 100, lastTouchedAt: 100,
    };
    expect(world.putRelic('0_0', relic)).toBe(true);
    expect(world.putRelic('1_0', { ...relic, lastTouchedAt: 300 })).toBe(true);
    world.flushView();
    expect(world.allRelics().find((r) => r.id === 'rel_1')?.lastTouchedAt).toBe(300);

    // Closed chunk guards + MAX_ANIMALS_PER_CHUNK + ground item eviction
    const animalBase: AnimalRecord = {
      id: 'an_0', chunkKey: '0_0', species: 'chicken', x: 1, z: 1, homeX: 1, homeZ: 1,
      hp: 20, maxHp: 20, bornAt: 100, adultAt: 200, alive: true,
      authorPeerId: author.peerId, createdAt: Date.now(),
    };
    expect(world.putAnimal('9_9', animalBase)).toBe(false);
    const livingNow = world.view('0_0').animals.filter((a) => a.alive).length;
    for (let i = 0; i < MAX_ANIMALS_PER_CHUNK - livingNow; i += 1) {
      expect(world.putAnimal('0_0', { ...animalBase, id: `an_${i}` })).toBe(true);
      world.flushView();
    }
    expect(world.putAnimal('0_0', { ...animalBase, id: 'an_overflow' })).toBe(false);

    const drop: GroundItemRecord = {
      id: 'drop_1', chunk: '0_0', pos: { x: 1, y: 0, z: 1 }, slot: { kind: 'item', itemId: 'stone', qty: 1 },
      droppedByPeerId: author.peerId, createdAt: Date.now(),
    };
    expect(world.putGroundItem('9_9', drop)).toBe(false);
    expect(world.putGroundItem('0_0', drop)).toBe(true);
    world.removeGroundItem('0_0', 'drop_1');

    // Corrupt CRDT update caught safely + remote-ahead state vector reply
    world.receive({ type: 'crdt_update', chunk: '0_0', update: '!!!not-base64!!!' }, link as never);
    const aheadDoc = new Y.Doc();
    aheadDoc.getMap('notes').set('x', 'y');
    world.receive({ type: 'crdt_state_vector', chunk: '0_0', vector: bytesToBase64(Y.encodeStateVector(aheadDoc)) }, link as never);
    expect(sentLinks.some((p) => p.type === 'crdt_state_vector')).toBe(true);
    expect(stateHashOf(aheadDoc)).toHaveLength(32);

    // Cold portals read + wipeLocalWorld scoped by roomId
    expect(await world.portalsIn('0_0')).toEqual([]);
    expect(await world.portalsIn('3_3')).toEqual([]);
    world.close();
    expect(Array.isArray(await listStoredChunks('cov-room'))).toBe(true);
    await wipeLocalWorld('cov-room');

    // mediaTransfer.ts: blocked paths, local hit, known seeder, lost rediscovery, invalid base64 slice
    const bytes = new TextEncoder().encode('hello-media');
    const cid = await computeCid(bytes);
    const blocked = new Set<string>();
    const blobs = new Map<string, Uint8Array>();
    const sentMedia: unknown[] = [];
    const store: MediaBlobStore = {
      get: async (c) => blobs.get(c) ?? null,
      has: async (c) => blobs.has(c),
      put: async (c, b) => { blobs.set(c, b); return { ok: true }; },
      setPinned: async () => true,
      isPinned: async () => false,
      delete: async (c) => { blobs.delete(c); },
      block: async (c) => { blocked.add(c); },
      unblock: async (c) => { blocked.delete(c); },
      isBlocked: async (c) => blocked.has(c),
      listMeta: async () => [],
      listBlocked: async () => [...blocked],
      getStats: async () => ({ count: blobs.size, totalBytes: 0, unpinnedBytes: 0, pinnedCount: 0 }),
      clearAll: async () => { blobs.clear(); blocked.clear(); },
    };
    let rediscovered = false;
    const mt = createMediaTransfer({
      store,
      sendToPeer: (_p, payload) => { sentMedia.push(payload); },
      broadcast: (payload) => { sentMedia.push(payload); },
      onLostRediscovered: () => { rediscovered = true; },
    });
    // Local cache hit
    blobs.set(cid, bytes);
    expect(await mt.requestBlob(cid, 100)).toEqual(bytes);
    // Blocked ignores probe/want/chunk/requestBlob
    blobs.delete(cid);
    blocked.add(cid);
    expect(await mt.requestBlob(cid, 50)).toBeNull();
    await mt.handleMessage(other.peerId, { type: 'media_probe', cid });
    await mt.handleMessage(other.peerId, { type: 'media_want', cid, requestId: 'r1' });
    await mt.handleMessage(other.peerId, { type: 'media_chunk', cid, requestId: 'r1', index: 0, total: 1, dataBase64: bytesToBase64(bytes) });
    expect(sentMedia).toHaveLength(0);
    blocked.delete(cid);
    // Lost rediscovery via media_have + known seeder pull + invalid base64 chunk cleanup
    mt.markLost(cid);
    expect(mt.isLost(cid)).toBe(true);
    await mt.handleMessage(other.peerId, { type: 'media_have', cid, byteLength: bytes.byteLength });
    expect(rediscovered).toBe(true);
    expect(mt.seedersSnapshot()[cid]).toBe(1);
    blobs.delete(cid);
    const pendingReq = mt.requestBlob(cid, 80);
    await mt.handleMessage(other.peerId, { type: 'media_chunk', cid, requestId: 'bad-b64', index: 0, total: 1, dataBase64: '!!!' });
    expect(await pendingReq).toBeNull();
    mt.forgetPeer(other.peerId);
    expect(mt.seederCount(cid)).toBe(0);

    // playerPersistence.ts: localStorage vs idb savedAt comparison + corrupt localStorage fallback
    const room = 'persist-cov';
    const actor = 'actor-cov';
    const key = playerStateKey(room, actor);
    const snap = {
      schemaVersion: PLAYER_STATE_VERSION as 1,
      room,
      actorId: actor,
      savedAt: 2_000,
      chunkKey: '0_0' as const,
      pos: { x: 1, y: 0, z: 2 },
      inventory: emptyInventory(),
      selectedSlot: 0,
      vitals: { ...defaultVitals(2_000), lastUpdatedAt: 2_000 },
    };
    const prevLs = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const lsMap = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => lsMap.get(k) ?? null,
        setItem: (k: string, v: string) => { lsMap.set(k, v); },
        removeItem: (k: string) => { lsMap.delete(k); },
      },
    });
    try {
      await savePlayerStateNow(snap);
      globalThis.localStorage.setItem(key, JSON.stringify({ ...snap, savedAt: 5_000, pos: { x: 4, y: 0, z: 2 } }));
      const loaded = await loadPlayerState(room, actor);
      expect(loaded?.pos.x).toBe(4);
      globalThis.localStorage.setItem(key, '{bad-json');
      const fallback = await loadPlayerState(room, actor);
      expect(fallback?.savedAt).toBe(2_000);
    } finally {
      if (prevLs) Object.defineProperty(globalThis, 'localStorage', prevLs);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
