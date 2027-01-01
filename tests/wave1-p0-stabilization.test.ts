import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  ACTIVITY_KINDS,
  bytesToBase64,
  computeCid,
  countItemInInventory,
  createOutputClaim,
  createSigner,
  DEFAULT_APP_ID,
  DEFAULT_RELAYS,
  DEFAULT_ROOM_ID,
  generateSecretKeyHex,
  generateSeedSmallvilleArtifacts,
  inventoryFromPackSlots,
  MAX_CHAT_LENGTH,
  MAX_CRDT_STATE_VECTOR_B64,
  MAX_CRDT_UPDATE_B64,
  MAX_NATIVE_STATE_B64,
  MAX_PER_KIND,
  MAX_PROXY_PROMPT_LENGTH,
  MAX_REQUEST_ID_LENGTH,
  MAX_TURN_SERVERS,
  MEDIA_CHUNK_SLICE_BYTES,
  normalizeRoomId,
  OUTPUT_CLAIM_WINDOW_MS,
  poseCode as corePoseCode,
  poseFrom as corePoseFrom,
  POSES as CORE_POSES,
  signalScopeFor,
  SOFT_CAPS,
  stationForCatalog,
  TAP_TOOLS,
  toClaimReceiptRecord,
  type ActorInventory,
  type CoreTransformPacket,
  type MediaRelicMeta,
  type PeerId,
  type SemanticArtifact,
  type SignedEnvelope,
  type StorageAdapter,
  type TransportAdapter,
} from '../packages/core/src/index';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { buildRelayConfig, parseIceServers } from '../packages/daemon/src/adapters/webrtc';
import { createDaemonArchiveStore } from '../packages/daemon/src/archiveStore';
import { createNativeHost } from '../packages/daemon/src/native';
import { createBudgetGate } from '../packages/daemon/src/sandbox/budgetGate';
import { isLinkPayload } from '../src/net/validator';
import { composeArtifacts, toStateRecord } from '../src/state/artifactSync';
import { chunkDbName } from '../src/state/coldStore';
import { normalizeRoomKey } from '../src/state/playerPersistence';
import { poseCode, poseFrom, POSES } from '../src/state/pose';
import { buildDaemonCommands, roomIdFromSearch } from '../src/state/ux';
import { createYjsWorld } from '../src/state/yjsWorld';
import type { IncidentEvidence, PhysicalContainer } from '../src/types/protocol';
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

interface MockWebRtcTransport extends TransportAdapter {
  kind: 'node-datachannel';
  emitIncoming: (env: SignedEnvelope<unknown>, from: PeerId) => void;
  emitTransform: (pkt: CoreTransformPacket, from: PeerId) => void;
  sent: Array<{ to: PeerId; env: SignedEnvelope<unknown> }>;
  broadcasts: SignedEnvelope<unknown>[];
  transforms: CoreTransformPacket[];
  addPeer: (p: PeerId) => void;
}

const makeMockWebRtcTransport = (): MockWebRtcTransport => {
  const peers = new Set<PeerId>();
  const msgHandlers = new Set<(env: SignedEnvelope<unknown>, from: PeerId) => void>();
  const txHandlers = new Set<(pkt: CoreTransformPacket, from: PeerId) => void>();
  const sent: Array<{ to: PeerId; env: SignedEnvelope<unknown> }> = [];
  const broadcasts: SignedEnvelope<unknown>[] = [];
  const transforms: CoreTransformPacket[] = [];
  const t: Record<string, unknown> = {
    kind: 'node-datachannel',
    sent,
    broadcasts,
    transforms,
    addPeer: (p: PeerId) => peers.add(p),
    emitIncoming: (env: SignedEnvelope<unknown>, from: PeerId) => {
      for (const h of msgHandlers) h(env, from);
    },
    emitTransform: (pkt: CoreTransformPacket, from: PeerId) => {
      for (const h of txHandlers) h(pkt, from);
    },
    start: async () => {},
    stop: async () => {},
    setChunks: () => {},
    send: (to: PeerId, env: SignedEnvelope<unknown>) => { sent.push({ to, env }); },
    broadcast: (env: SignedEnvelope<unknown>) => { broadcasts.push(env); },
    onMessage: (h: (env: SignedEnvelope<unknown>, from: PeerId) => void) => {
      msgHandlers.add(h);
      return () => msgHandlers.delete(h);
    },
    onTransform: (h: (pkt: CoreTransformPacket, from: PeerId) => void) => {
      txHandlers.add(h);
      return () => txHandlers.delete(h);
    },
    sendTransform: (pkt: CoreTransformPacket) => { transforms.push(pkt); },
    peers: () => [...peers],
  };
  return t as unknown as MockWebRtcTransport;
};

describe('Wave 1 P0 stabilization regressions', () => {
  it.each([110, OUTPUT_CLAIM_WINDOW_MS - 1])('withdraws a pending redemption when an earlier receipt arrives at %i ms', async (delay) => {
    const stove = generateSeedSmallvilleArtifacts('0_0').find(a => a.catalogId === 'cooking_stove')!;
    const storage = makeMemoryStorage();
    await storage.set('state:citizen', {
      pos: stove.pos, inventory: inventoryFromPackSlots([{ slotIndex: 0, itemId: 'flour', qty: 1 }]),
    });
    const transport = makeMockWebRtcTransport();
    const peer = newSigner();
    transport.addPeer(peer.peerId);
    const daemon = await createDaemonCitizen({
      displayName: 'Baker', storage, transport, nativeStepMs: 0, antiEntropyMs: 0, now: () => Date.now(),
    });
    const remote = new Y.Doc();
    vi.useFakeTimers();
    try {
      await daemon.start();
      const invoke = (action: string) => daemon.callTool('artifact_action', { artifactId: stove.artifactId, action });
      const baked = await invoke('bake_bread');
      expect(baked.ok).toBe(true);
      await vi.advanceTimersByTimeAsync(120);
      const local = await invoke('take_output');
      expect(local).toMatchObject({ ok: true, data: { pending: true } });
      const { batchId } = local.data as { batchId: string };
      const earlier = createOutputClaim(peer.peerId, batchId, Date.now() - 5, 'peer-first');
      const record = toClaimReceiptRecord((baked.data as { artifact: SemanticArtifact }).artifact, earlier);
      remote.getMap('artifactStates').set(record.id, peer.sign(record));
      await vi.advanceTimersByTimeAsync(delay);
      transport.emitIncoming(peer.sign({
        type: 'crdt_update', chunk: '0_0', update: bytesToBase64(Y.encodeStateAsUpdate(remote)),
      }), peer.peerId);
      await vi.advanceTimersByTimeAsync(OUTPUT_CLAIM_WINDOW_MS + 100);
      expect(countItemInInventory(daemon.readResource('town://inventory') as ActorInventory, 'bread')).toBe(0);
      const artifacts = daemon.readResource('town://artifacts') as SemanticArtifact[];
      expect(artifacts.find(a => a.artifactId === stove.artifactId)?.production?.output).toMatchObject({ itemId: 'bread', qty: 1 });
    } finally {
      await daemon.stop();
      vi.useRealTimers();
      remote.destroy();
    }
  });

  it('finishes the last few millimetres of a WebRTC move within the speed cap', async () => {
    const transport = makeMockWebRtcTransport();
    let at = Date.now();
    const daemon = await createDaemonCitizen({
      displayName: 'WalkBot', storage: makeMemoryStorage(), transport, now: () => at, nativeStepMs: 0,
    });
    await daemon.start();
    try {
      const move = () => daemon.callTool('move_to', { x: 2, z: 9 });
      // At 12 m/s, 67 + 119 ms covers 2.232 m of the sqrt(5) m walk from (0, 8).
      await move();
      at += 119;
      await move();
      const penultimate = transport.transforms.at(-1)!;
      expect(Math.hypot(2 - penultimate.pos.x, 9 - penultimate.pos.z)).toBeCloseTo(Math.sqrt(5) - 2.232, 6);
      expect(penultimate.anim).toBe('walk');
      at += 67;
      await move();
      expect(transport.transforms.at(-1)).toMatchObject({ pos: { x: 2, z: 9 }, anim: 'idle' });
    } finally {
      await daemon.stop();
    }
  });

  it('shares canonical pose codes between core, browser, and daemon', async () => {
    expect(POSES).toBe(CORE_POSES);
    expect(poseCode('sit')).toBe(3);
    expect(poseCode('lounge')).toBe(4);
    expect(poseCode('lie')).toBe(5);
    expect(poseCode('down')).toBe(11);
    expect(poseFrom(3)).toBe('sit');
    expect(corePoseFrom(corePoseCode('sit'))).toBe('sit');

    const transport = makeMockWebRtcTransport();
    const daemon = await createDaemonCitizen({
      secretKeyHex: generateSecretKeyHex(),
      displayName: 'PoseBot',
      storage: makeMemoryStorage(),
      transport,
      nativeStepMs: 0,
    });
    await daemon.start();
    const peerSigner = newSigner();
    transport.addPeer(peerSigner.peerId);
    const baseTx = {
      type: 'transform' as const,
      actorId: `${peerSigner.peerId.slice(0, 24)}:self`,
      ownerPeerId: peerSigner.peerId,
      kind: 'human',
      displayName: 'Walker',
      avatarSeed: 1,
      pos: { x: 0, y: 0, z: 8 },
      rotY: 0,
      anim: 'idle',
      ts: Date.now(),
    };
    transport.emitTransform({ ...baseTx, pose: 3 }, peerSigner.peerId);
    expect((daemon.readResource('town://nearby') as Array<{ pose: string }>)[0]?.pose).toBe('sit');
    transport.emitTransform({ ...baseTx, pose: 4 }, peerSigner.peerId);
    expect((daemon.readResource('town://nearby') as Array<{ pose: string }>)[0]?.pose).toBe('lounge');
    transport.emitTransform({ ...baseTx, pose: 5 }, peerSigner.peerId);
    expect((daemon.readResource('town://nearby') as Array<{ pose: string }>)[0]?.pose).toBe('lie');

    // Sitting on a nearby bench sends pose 3 (sit), never 4 (lounge)
    const benches = (daemon.readResource('town://artifacts') as Array<{ artifactId: string; propKind?: string; pos?: { x: number; z: number } }>)
      .filter((a) => a.propKind === 'bench' && a.pos);
    expect(benches.length).toBeGreaterThan(0);
    await daemon.callTool('move_to', { x: benches[0]!.pos!.x, z: benches[0]!.pos!.z });
    await daemon.callTool('sit', { artifactId: benches[0]!.artifactId });
    const sitTx = transport.transforms.at(-1);
    expect(sitTx?.pose).toBe(3);

    await daemon.stop();
  });

  it('validates toggle_lamp activity kinds, canonical limits, damage_prop, and TAP schemas', () => {
    expect(ACTIVITY_KINDS).toContain('lit');
    expect(ACTIVITY_KINDS).toContain('off');
    expect(MAX_CHAT_LENGTH).toBe(280);
    expect(MAX_PROXY_PROMPT_LENGTH).toBe(280);
    expect(MAX_REQUEST_ID_LENGTH).toBe(64);

    const s = newSigner();
    expect(isLinkPayload({
      type: 'artifact_mutate',
      chunk: '0_0',
      artifactId: 'lamp_1',
      actionVerb: 'light',
      newStateText: 'lit',
      activityKind: 'lit',
    }, s.peerId)).toBe(true);
    expect(isLinkPayload({
      type: 'artifact_mutate',
      chunk: '0_0',
      artifactId: 'lamp_1',
      actionVerb: 'dim',
      newStateText: 'off',
      activityKind: 'off',
    }, s.peerId)).toBe(true);
    expect(isLinkPayload({
      type: 'damage_prop',
      targetKind: 'voxel',
      targetId: 'v1',
      damage: 10,
      pos: { x: 0, y: 0, z: 0 },
      chunk: '0_0',
    }, s.peerId)).toBe(false);

    const sayTool = TAP_TOOLS.find((t) => t.name === 'say')!;
    expect((sayTool.inputSchema.properties as { text: { maxLength: number } }).text.maxLength).toBe(280);
    const mintTool = TAP_TOOLS.find((t) => t.name === 'mint_relic')!;
    expect((mintTool.inputSchema.properties as { form: { enum: string[] } }).form.enum).toEqual(['book', 'disc', 'floppy']);
    const reviveTool = TAP_TOOLS.find((t) => t.name === 'revive_actor')!;
    expect(Object.keys(reviveTool.inputSchema.properties as Record<string, unknown>)).toContain('targetActorId');
    expect(Object.keys(reviveTool.inputSchema.properties as Record<string, unknown>)).toContain('targetId');

    expect(stationForCatalog('library_bookshelf')?.kind).toBe('bookshelf');
    expect(SOFT_CAPS.groundItems).toBe(96);
    expect(SOFT_CAPS.artifacts).toBe(128);
    expect(SOFT_CAPS.animals).toBe(14);
    expect(SOFT_CAPS.incidents).toBe(80);
  });

  it('keeps raider/vandal tags in publish_credit, supports targetActorId on revive_actor, and steps /summon smoothly', async () => {
    const transport = makeMockWebRtcTransport();
    const peerA = newSigner();
    const peerB = newSigner();
    const daemon = await createDaemonCitizen({
      secretKeyHex: generateSecretKeyHex(),
      displayName: 'StepBot',
      storage: makeMemoryStorage(),
      transport,
      nativeStepMs: 0,
    });
    await daemon.start();
    transport.addPeer(peerA.peerId);

    // publish_credit keeps raider & vandal tags
    const pub = await daemon.callTool('publish_credit', {
      entries: [
        { target: peerA.peerId, stance: -1, tag: 'raider' },
        { target: peerB.peerId, stance: -1, tag: 'vandal' },
      ],
    });
    expect(pub.ok).toBe(true);
    const trustMsg = transport.broadcasts.find((b) => (b.payload as { type: string }).type === 'trust_list');
    expect((trustMsg?.payload as { entries: Array<{ tag: string }> }).entries.map((e) => e.tag)).toEqual(['raider', 'vandal']);

    // /summon steps smoothly instead of teleporting instantaneously across >10m
    transport.emitTransform({
      type: 'transform',
      actorId: `${peerA.peerId.slice(0, 24)}:self`,
      ownerPeerId: peerA.peerId,
      kind: 'human',
      displayName: 'Caller',
      avatarSeed: 2,
      pos: { x: 40, y: 0, z: 40 },
      rotY: 0,
      anim: 'idle',
      ts: Date.now(),
    }, peerA.peerId);
    transport.transforms.length = 0;
    transport.emitIncoming(peerA.sign({
      type: 'proxy_chat_request',
      targetAgentActorId: 'self',
      promptText: '/summon',
      requestId: 'sum-1',
    }), peerA.peerId);
    await wait(20);
    const stepped = transport.transforms.at(-1);
    expect(stepped).toBeDefined();
    expect(Math.hypot(stepped!.pos.x - 0, stepped!.pos.z - 8)).toBeLessThanOrEqual(1.85);

    // revive_actor accepts targetActorId (fails cleanly on missing_item/target_not_found rather than bad arg)
    const rev = await daemon.callTool('revive_actor', { targetActorId: 'nonexistent:self', itemId: 'bandage' });
    expect(rev).toEqual({ ok: false, error: 'target_not_found' });

    await daemon.stop();
  });

  it('supports trust_gated artifact replay, cleans orphaned artifactStates, and accepts signed containers & witness incidents', async () => {
    const owner = newSigner();
    const trusted = newSigner();
    const stranger = newSigner();

    const base: SemanticArtifact = {
      artifactId: 'trust_box_1',
      name: 'Trust Box',
      parentKind: 'chunk_ground',
      parentId: '0_0',
      pos: { x: 1, y: 0, z: 1 },
      creatorPeerId: owner.peerId,
      holderPeerId: owner.peerId,
      stateText: 'initial',
      accessRule: 'trust_gated',
      portable: false,
      createdAt: 1000,
      lastMutatedAt: 1000,
      lastWitnessedAt: 1000,
      recentWitnesses: [],
      historyTail: [],
    };
    const trustedEdit = toStateRecord({ ...base, stateText: 'by trusted', lastMutatedAt: 2000 }, trusted.peerId);
    const strangerEdit = toStateRecord({ ...base, stateText: 'by stranger', lastMutatedAt: 3000 }, stranger.peerId);
    const composed = composeArtifacts(
      [{ ...base, id: base.artifactId }],
      [trustedEdit, strangerEdit],
      [],
      (holder) => holder === owner.peerId ? new Set([trusted.peerId]) : new Set(),
    );
    expect(composed.find((a) => a.artifactId === base.artifactId)?.stateText).toBe('by trusted');

    // Yjs world: non-creator container updates, witness-signed incidents, orphaned artifactStates cleanup
    const world = createYjsWorld({ signer: owner, links: () => [], send: () => {}, onChange: () => {} });
    world.setWindow(['0_0']);
    await wait(50);

    const cont: PhysicalContainer = {
      id: 'cont_shared_1',
      kind: 'crate',
      chunk: '0_0',
      pos: { x: 2, y: 0, z: 2 },
      rotY: 0,
      capacity: 8,
      slots: Array(8).fill(null),
      lockKind: 'unlocked',
      creatorPeerId: owner.peerId,
      durability: 100,
      maxDurability: 100,
      createdAt: 1000,
      lastMutatedAt: 2000,
    };
    expect(world.putContainer('0_0', cont, trusted)).toBe(true);

    const witnessInc: IncidentEvidence = {
      id: 'inc_witness_1',
      kind: 'strike',
      perpetratorPeerId: stranger.peerId,
      targetId: `${owner.peerId.slice(0, 24)}:self`,
      chunk: '0_0',
      pos: { x: 0, y: 0, z: 0 },
      eventSeq: 42,
      eventSignature: 'a'.repeat(128),
      detail: 'observed strike',
      ts: 2000,
    };
    expect(world.addIncident('0_0', witnessInc, trusted)).toBe(true);

    expect(world.putArtifact('0_0', base, owner)).toBe(true);
    expect(world.putArtifact('0_0', { ...base, stateText: 'edited', lastMutatedAt: 2500 }, trusted)).toBe(true);
    await vi.waitFor(() => {
      expect(world.allContainers().map((c) => c.id)).toContain('cont_shared_1');
      expect(world.allIncidents().map((i) => i.id)).toContain('inc_witness_1');
    });

    const doc = world.docOf('0_0')!;
    expect(doc.getMap('artifactStates').size).toBe(1);
    world.removeArtifact('0_0', base.artifactId);
    expect(doc.getMap('artifacts').has(base.artifactId)).toBe(false);
    expect(doc.getMap('artifactStates').size).toBe(0);
    world.close();
  });

  it('prevents non-leaders from wiping daemonHauls and preserves leader/helper roles on leave_haul', async () => {
    const transport = makeMockWebRtcTransport();
    const leader = newSigner();
    const helper = newSigner();
    const bystander = newSigner();
    const daemon = await createDaemonCitizen({
      secretKeyHex: generateSecretKeyHex(),
      displayName: 'HaulBot',
      storage: makeMemoryStorage(),
      transport,
      nativeStepMs: 0,
    });
    await daemon.start();
    transport.addPeer(leader.peerId);
    transport.addPeer(helper.peerId);

    const bench = (daemon.readResource('town://artifacts') as Array<{ artifactId: string; propKind?: string; pos?: { x: number; z: number } }>)
      .find((a) => a.propKind === 'bench' && a.pos)!;
    expect(bench).toBeDefined();
    const artId = bench.artifactId;
    await daemon.callTool('move_to', { x: bench.pos!.x, z: bench.pos!.z });
    const lease = { sessionId: 'wave1-haul', leaderId: leader.peerId, expiresAt: Date.now() + 60_000 };
    // Clean break: a lease-less start_haul is rejected outright.
    transport.emitIncoming(leader.sign({ type: 'start_haul', artifactId: artId, chunk: '0_0' }), leader.peerId);
    await wait(10);
    expect((await daemon.callTool('assist_haul', { artifactId: artId })).ok).toBe(false);
    transport.emitIncoming(leader.sign({ type: 'start_haul', artifactId: artId, chunk: '0_0', haulLease: lease }), leader.peerId);
    transport.emitIncoming(helper.sign({ type: 'assist_haul', artifactId: artId, chunk: '0_0', haulLease: lease }), helper.peerId);
    await wait(10);

    // Bystander finish_haul or leave_haul must NOT delete the haul
    transport.emitIncoming(bystander.sign({ type: 'finish_haul', artifactId: artId, x: 1, z: 1, rot: 0, chunk: '0_0', haulLease: lease }), bystander.peerId);
    transport.emitIncoming(helper.sign({ type: 'leave_haul', artifactId: artId, chunk: '0_0', haulLease: lease }), helper.peerId);
    await wait(10);
    // Helper left, so daemon assisting should still see active haul led by leader!
    const assistAfterHelperLeft = await daemon.callTool('assist_haul', { artifactId: artId });
    expect(assistAfterHelperLeft.ok).toBe(true);
    // Now daemon itself is a helper — calling leave_haul as helper must NOT delete the session
    const selfLeave = await daemon.callTool('leave_haul', { artifactId: artId });
    expect(selfLeave.ok).toBe(true);
    // Leader still leads it — another assist succeeds
    const reAssist = await daemon.callTool('assist_haul', { artifactId: artId });
    expect(reAssist.ok).toBe(true);

    // Leader leaving removes the session
    transport.emitIncoming(leader.sign({ type: 'leave_haul', artifactId: artId, chunk: '0_0', haulLease: lease }), leader.peerId);
    await wait(10);
    const assistAfterLeaderLeft = await daemon.callTool('assist_haul', { artifactId: artId });
    expect(assistAfterLeaderLeft.ok).toBe(false);

    await daemon.stop();
  });

  it('normalizes room ids identically across core, coldStore, playerPersistence, ux, and signaling', () => {
    for (const alias of [undefined, '', 'default', 'main', 'town', 'bad room!']) {
      expect(normalizeRoomId(alias)).toBe(DEFAULT_ROOM_ID);
      expect(signalScopeFor(DEFAULT_APP_ID, alias ?? '')).toBe(DEFAULT_APP_ID);
      expect(chunkDbName('0_0', alias)).toBe('town-v2-chunk-0_0');
      expect(normalizeRoomKey(alias)).toBe(DEFAULT_ROOM_ID);
      expect(buildDaemonCommands(alias, '0_0').cli).not.toContain('--room');
    }
    expect(roomIdFromSearch('?room=default')).toBe(DEFAULT_ROOM_ID);
    expect(roomIdFromSearch('?room=town')).toBe(DEFAULT_ROOM_ID);
    expect(roomIdFromSearch('?room=qa-lab')).toBe('qa-lab');
    expect(signalScopeFor(DEFAULT_APP_ID, 'qa-lab')).toBe(`${DEFAULT_APP_ID}|room:qa-lab`);
    expect(chunkDbName('0_0', 'qa-lab')).toBe('town-v2-room-qa-lab-chunk-0_0');
  });

  it('hardens daemon media_chunk, syncRelicsFromDoc, CRDT caps, native_doc_state cap, and buildRelayConfig/parseIceServers', async () => {
    // archiveStore blocklist
    const store = createDaemonArchiveStore(null);
    const goodBytes = new TextEncoder().encode('hello archive');
    const goodCid = await computeCid(goodBytes);
    expect(store.isBlocked(goodCid)).toBe(false);
    store.block(goodCid);
    expect(store.isBlocked(goodCid)).toBe(true);

    // media_chunk + CRDT + syncRelicsFromDoc guards on daemon
    const transport = makeMockWebRtcTransport();
    const peer = newSigner();
    const daemon = await createDaemonCitizen({
      secretKeyHex: generateSecretKeyHex(),
      displayName: 'GuardBot',
      storage: makeMemoryStorage(),
      transport,
      nativeStepMs: 0,
    });
    await daemon.start();
    transport.addPeer(peer.peerId);

    // Rejects invalid total (> 8) and out-of-range index and oversized slice
    const badBytes = new Uint8Array(MEDIA_CHUNK_SLICE_BYTES + 10);
    transport.emitIncoming(peer.sign({
      type: 'media_chunk', cid: goodCid, requestId: 'r_bad_total', index: 0, total: 9, dataBase64: bytesToBase64(new Uint8Array([1, 2])),
    }), peer.peerId);
    transport.emitIncoming(peer.sign({
      type: 'media_chunk', cid: goodCid, requestId: 'r_bad_idx', index: 2, total: 2, dataBase64: bytesToBase64(new Uint8Array([1, 2])),
    }), peer.peerId);
    transport.emitIncoming(peer.sign({
      type: 'media_chunk', cid: goodCid, requestId: 'r_big_slice', index: 0, total: 1, dataBase64: bytesToBase64(badBytes),
    }), peer.peerId);

    // Valid single-chunk media payload is stored and readable; tampered/blocked/mismatched slices are ignored
    const validRelic: MediaRelicMeta = {
      id: 'rel_good_1',
      chunkKey: '0_0',
      x: 1, z: 1,
      title: 'Good',
      kind: 'text',
      form: 'book',
      ext: '.txt',
      byteLength: goodBytes.byteLength,
      cid: goodCid,
      authorId: peer.peerId,
      authorName: 'Peer',
      createdAt: 1000,
      lastTouchedAt: 1000,
    };
    transport.emitIncoming(peer.sign({ type: 'mint_relic', relic: validRelic, chunk: '0_0' }), peer.peerId);
    transport.emitIncoming(peer.sign({
      type: 'media_chunk', cid: goodCid, requestId: 'r_good', index: 0, total: 1, dataBase64: bytesToBase64(goodBytes),
    }), peer.peerId);
    await wait(20);
    const readRes = await daemon.callTool('read_relic', { relicId: validRelic.id });
    expect(readRes.ok).toBe(true);
    expect(JSON.stringify(readRes.data)).toContain('hello archive');

    // Accepts valid single-chunk media payload & rejects tampered author in CRDT relics map
    const relicDoc = new Y.Doc();
    const forgedRelic: MediaRelicMeta = {
      id: 'rel_forged',
      chunkKey: '0_0',
      x: 1, z: 1,
      title: 'Forged',
      kind: 'text',
      form: 'book',
      ext: '.txt',
      byteLength: goodBytes.byteLength,
      cid: goodCid,
      authorId: 'f'.repeat(64),
      authorName: 'Fake',
      createdAt: 1000,
      lastTouchedAt: 1000,
    };
    relicDoc.getMap('relics').set(forgedRelic.id, peer.sign(forgedRelic));
    relicDoc.getMap('relics').set('rel_raw', forgedRelic);
    const updateB64 = bytesToBase64(Y.encodeStateAsUpdate(relicDoc));
    transport.emitIncoming(peer.sign({ type: 'crdt_update', chunk: '0_0', update: updateB64 }), peer.peerId);
    // Oversized CRDT frames are ignored cleanly
    transport.emitIncoming(peer.sign({ type: 'crdt_state_vector', chunk: '1_0', vector: 'A'.repeat(MAX_CRDT_STATE_VECTOR_B64 + 1) }), peer.peerId);
    transport.emitIncoming(peer.sign({ type: 'crdt_update', chunk: '1_0', update: 'A'.repeat(MAX_CRDT_UPDATE_B64 + 1) }), peer.peerId);
    await wait(20);
    const archiveView = daemon.readResource('town://archive') as { relics: Array<{ id: string }> };
    expect(archiveView.relics.some((r) => r.id === 'rel_forged' || r.id === 'rel_raw')).toBe(false);

    // Evicts untracked chunk docs safely beyond cap
    for (let i = 1; i <= 10; i += 1) {
      for (const cz of [0, 1]) {
        const d = new Y.Doc();
        d.getMap('notes').set(`n_${i}_${cz}`, 'x');
        transport.emitIncoming(peer.sign({ type: 'crdt_update', chunk: `${i}_${cz}`, update: bytesToBase64(Y.encodeStateAsUpdate(d)) }), peer.peerId);
      }
    }
    await wait(20);
    await daemon.stop();

    // native_doc_state rejects payloads above MAX_NATIVE_STATE_B64 (400_000)
    const nativeDoc = new Y.Doc();
    const nativeHost = await createNativeHost({
      signer: createSigner(generateSecretKeyHex()),
      storage: makeMemoryStorage(),
      transport: makeMockWebRtcTransport(),
      budget: createBudgetGate(),
      displayName: 'NativeHost',
      now: Date.now,
      chunk: () => '0_0',
      pos: () => ({ x: 0, y: 0, z: 0 }),
      docOf: () => nativeDoc,
      isWebRtc: true,
      trustOf: () => 0,
      cradleAt: () => null,
      others: () => [],
    });
    expect(nativeHost.handle(peer.sign({
      type: 'native_doc_state',
      chunk: '0_0',
      update: 'A'.repeat(MAX_NATIVE_STATE_B64 + 10),
    }), peer.peerId)).toBe(true);
    expect(nativeDoc.getMap('nativeAgents').size).toBe(0);

    // buildRelayConfig preserves default mqtt/torrent when only --nostr is set, and caps lists
    const nostrOnly = buildRelayConfig({ nostr: ['wss://custom.nostr'] });
    expect(nostrOnly.nostr).toEqual(['wss://custom.nostr']);
    expect(nostrOnly.mqtt).toEqual(DEFAULT_RELAYS.mqtt);
    expect(nostrOnly.torrent).toEqual(DEFAULT_RELAYS.torrent);

    const manyStun = Array.from({ length: 15 }, (_, i) => `stun:stun${i}.example.com:3478`).join(',');
    expect(await parseIceServers(manyStun)).toHaveLength(MAX_PER_KIND);
    const manyTurn = Array.from({ length: 10 }, (_, i) => ({
      urls: `turns:turn${i}.example.com:443?transport=tcp`,
      username: 'u',
      credential: 'p',
    }));
    expect(await parseIceServers(JSON.stringify(manyTurn))).toHaveLength(MAX_TURN_SERVERS);
  });
});
