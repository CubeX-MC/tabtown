import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  base64ToBytes,
  bytesToBase64,
  chunkTopic,
  createReconnectingSocket,
  createSigner,
  createWebRtcTransport,
  DEFAULT_APP_ID,
  DEFAULT_RELAYS,
  DEFAULT_ROOM_ID,
  generateSecretKeyHex,
  globalPulseTopic,
  issueCoreClaim,
  normalizeBinaryPayload,
  signalScopeFor,
  toTightUint8Array,
  toUint8Array,
  topicHash,
  type CoreLinkPayload,
  type CoreTransformPacket,
  type RelayClient,
  type SignedEnvelope,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import {
  buildRelayConfig,
  createWebRtcTransportAdapter,
  normalizeDataChannel,
  parseIceServers,
  wrapNodePeerConnection,
  type ExtendedTransportAdapter,
} from '../packages/daemon/src/adapters/webrtc';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { createBridgeEngine, isRemoteBridgeUrl, normalizeBridgeUrl } from '../src/agent/engines/bridgeEngine';
import { buildAffordances, createMind } from '../src/agent/engines/fsmEngine';
import { formatSocialContext, recallText, retrieveMemories, touchSocialLedger } from '../src/agent/memory';
import { createComputeBudget, createNoiseBudget } from '../src/agent/noiseBudget';
import {
  activePlanBlock,
  buildDayPlanPrompt,
  buildDeterministicDayPlan,
  buildReflectionPrompt,
  parseDayPlan,
  parseHourFromLabel,
  parseReflections,
  shouldReflect,
} from '../src/agent/planner';
import { buildAffordancePrompt, cleanOutput, parseAffordanceOutput } from '../src/agent/prompt';
import { createPriorityQueue, INFERENCE_PRIORITY } from '../packages/core/src/agent/priorityQueue';
import { restLabel, seatFor } from '../src/agent/rest';
import { createSenses } from '../src/agent/senses';
import { fill, pickLang, saveLang, t } from '../src/i18n';
import { isDisputeRecord, isSignedClaim } from '../src/net/claimShape';
import { isLinkPayload, isSemanticArtifact } from '../src/net/validator';
import { actors, applyTransform, createActor, toPacket } from '../src/state/actors';
import { composeArtifacts, isArtifactStateRecord, toStateRecord } from '../src/state/artifactSync';
import { loadControls, saveControls } from '../src/state/controls';
import { loadFog, saveFog } from '../src/state/fog';
import { parseMemorySlice } from '../src/state/memorySlice';
import { cleanRental, DEFAULT_RENTAL, loadRental, saveRental } from '../src/state/rental';
import {
  chooseControls,
  chooseFog,
  choosePlannerEnabled,
  chooseQuality,
  chooseThoughtsPerMinute,
  hasLiveModel,
  patchIfChanged,
  patchTown,
  pushChat,
  showToast,
  useTownStore,
} from '../src/state/useTownStore';
import { createYjsWorld } from '../src/state/yjsWorld';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('v2.3 binary payload normalization', () => {
  test('converts Buffer slices, ArrayBuffer, DataView, and TypedArrays strictly to Uint8Array', () => {
    const backing = Buffer.from([0xaa, 0xbb, 1, 2, 3, 4, 0xcc]);
    const pooled = backing.subarray(2, 6);
    const fromBuf = toUint8Array(pooled);
    expect(fromBuf).toBeInstanceOf(Uint8Array);
    expect(fromBuf.constructor).toBe(Uint8Array);
    expect([...fromBuf]).toEqual([1, 2, 3, 4]);

    const plain = new Uint8Array([9, 8, 7]);
    expect(toUint8Array(plain)).toBe(plain);

    const ab = new Uint8Array([5, 6, 7]).buffer;
    const fromAb = toUint8Array(ab);
    expect(fromAb.constructor).toBe(Uint8Array);
    expect([...fromAb]).toEqual([5, 6, 7]);

    const dv = new DataView(backing.buffer, backing.byteOffset + 2, 4);
    expect([...toUint8Array(dv)]).toEqual([1, 2, 3, 4]);

    expect(normalizeBinaryPayload('hello')).toBe('hello');
    expect(normalizeBinaryPayload(pooled)).toBeInstanceOf(Uint8Array);
    expect(normalizeBinaryPayload(42)).toBeNull();

    const tight = toTightUint8Array(pooled);
    expect(tight.byteOffset).toBe(0);
    expect(tight.byteLength).toBe(4);
    expect(tight.buffer.byteLength).toBe(4);
    expect([...tight]).toEqual([1, 2, 3, 4]);
    expect(toTightUint8Array(plain)).toBe(plain);
  });

  test('pure-TS base64 round-trips Yjs updates and rejects malformed strings', () => {
    expect([...base64ToBytes('')]).toEqual([]);
    for (const bytes of [
      new Uint8Array([1]),
      new Uint8Array([1, 2]),
      new Uint8Array([1, 2, 3]),
      new Uint8Array([0, 127, 128, 255]),
    ]) {
      expect([...base64ToBytes(bytesToBase64(bytes))]).toEqual([...bytes]);
    }
    const doc = new Y.Doc();
    doc.getMap('props').set('p1', { ok: true });
    const update = Y.encodeStateAsUpdate(doc);
    const copy = new Y.Doc();
    Y.applyUpdate(copy, base64ToBytes(bytesToBase64(update)));
    expect(copy.getMap('props').get('p1')).toEqual({ ok: true });

    expect(() => base64ToBytes('abc')).toThrow();
    expect(() => base64ToBytes('ab$d')).toThrow();
  });
});

describe('v2.3 shared signaling scoping and adapter injection', () => {
  test('default room keeps exact tabtown.org topic hashes; custom room isolates topics', () => {
    expect(signalScopeFor(DEFAULT_APP_ID, DEFAULT_ROOM_ID)).toBe(DEFAULT_APP_ID);
    expect(chunkTopic('0_0')).toBe(topicHash('town-v1-chunk-0-0', DEFAULT_APP_ID));
    expect(globalPulseTopic()).toBe(topicHash('town-v1-global-pulse', DEFAULT_APP_ID));

    const customScope = signalScopeFor(DEFAULT_APP_ID, 'e2e-room-1');
    expect(customScope).toBe(`${DEFAULT_APP_ID}|room:e2e-room-1`);
    expect(chunkTopic('0_0', customScope)).not.toBe(chunkTopic('0_0'));
    expect(globalPulseTopic(customScope)).not.toBe(globalPulseTopic());
  });

  test('createReconnectingSocket uses injected WebSocket and onOnline hook and normalizes view frames', () => {
    const instances: FakeWs[] = [];
    let onlineCb: (() => void) | null = null;
    const offOnline = vi.fn();

    class FakeWs {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 0;
      binaryType = '';
      onopen: ((e: unknown) => void) | null = null;
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onclose: ((e: unknown) => void) | null = null;
      sent: unknown[] = [];
      closed = false;
      constructor(public url: string, public protocol?: string | string[]) {
        instances.push(this);
      }
      send(data: unknown) { this.sent.push(data); }
      close() { this.closed = true; this.readyState = 3; }
    }

    const received: Array<string | ArrayBuffer> = [];
    const sock = createReconnectingSocket(
      'wss://relay.example',
      (d) => received.push(d),
      () => {},
      {
        protocol: 'mqtt',
        platform: {
          WebSocket: FakeWs,
          onOnline: (cb) => {
            onlineCb = cb;
            return offOnline;
          },
        },
      },
    );
    expect(instances).toHaveLength(1);
    expect(instances[0]!.protocol).toBe('mqtt');
    instances[0]!.readyState = 1;
    instances[0]!.onopen?.({});
    const pooled = Buffer.from([99, 10, 20, 30, 88]).subarray(1, 4);
    instances[0]!.onmessage?.({ data: pooled });
    expect(received).toHaveLength(1);
    expect(received[0]).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(received[0] as ArrayBuffer)]).toEqual([10, 20, 30]);

    instances[0]!.readyState = 3;
    (onlineCb as (() => void) | null)?.();
    expect(instances).toHaveLength(2);
    sock.close();
    expect(offOnline).toHaveBeenCalledOnce();
    expect(instances[1]!.closed).toBe(true);
  });

  test('createReconnectingSocket disables cleanly when WebSocket constructor is missing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const orig = globalThis.WebSocket;
    (globalThis as { WebSocket?: unknown }).WebSocket = undefined;
    try {
      const sock = createReconnectingSocket('wss://relay.example', () => {}, () => {}, { platform: {} });
      expect(sock.isOpen()).toBe(false);
      expect(warn).toHaveBeenCalled();
      sock.close();
    } finally {
      globalThis.WebSocket = orig;
    }
  });
});

describe('v2.3 daemon WebRTC adapter utilities', () => {
  test('normalizeDataChannel normalizes incoming and outgoing binary payloads to Uint8Array', () => {
    const sent: unknown[] = [];
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    let rawOnMessage: ((e: { data: unknown }) => void) | null = null;
    const channel = {
      send: (d: unknown) => sent.push(d),
      close: vi.fn(),
      get onmessage() { return rawOnMessage; },
      set onmessage(fn: ((e: { data: unknown }) => void) | null) { rawOnMessage = fn; },
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        listeners.get(type)?.delete(fn);
      },
    };
    normalizeDataChannel(channel);
    // Calling twice is idempotent
    normalizeDataChannel(channel);

    const pooled = Buffer.from([7, 1, 2, 3, 8]).subarray(1, 4);
    channel.send('text');
    channel.send(pooled);
    channel.send(new Uint8Array([4, 5]).buffer);
    expect(sent[0]).toBe('text');
    expect((sent[1] as Uint8Array).constructor).toBe(Uint8Array);
    expect((sent[1] as Uint8Array).byteOffset).toBe(0);
    expect([...(sent[1] as Uint8Array)]).toEqual([1, 2, 3]);
    expect((sent[2] as Uint8Array).constructor).toBe(Uint8Array);
    expect([...(sent[2] as Uint8Array)]).toEqual([4, 5]);

    const gotProp: unknown[] = [];
    const gotEvt: unknown[] = [];
    channel.onmessage = (e) => gotProp.push(e.data);
    const evtListener = (e: unknown) => gotEvt.push((e as { data: unknown }).data);
    channel.addEventListener('message', evtListener);

    (rawOnMessage as ((e: { data: unknown }) => void) | null)?.({ data: pooled });
    expect((gotProp[0] as Uint8Array).constructor).toBe(Uint8Array);
    expect([...(gotProp[0] as Uint8Array)]).toEqual([1, 2, 3]);

    for (const fn of listeners.get('message') ?? []) fn({ data: new Uint8Array([9, 8]).buffer });
    expect((gotEvt[0] as Uint8Array).constructor).toBe(Uint8Array);
    expect([...(gotEvt[0] as Uint8Array)]).toEqual([9, 8]);

    channel.removeEventListener('message', evtListener);
    expect(listeners.get('message')?.size).toBe(0);
  });

  test('wrapNodePeerConnection aligns SDP state, clones iceServers, and closes channels on teardown', async () => {
    const openPcs = new Set<{ close: () => void }>();
    const createdConfigs: Array<Record<string, unknown> | undefined> = [];
    const dcClose = vi.fn();
    let dcSetter: ((e: { channel: { send: (data: unknown) => unknown; close: () => void; onmessage?: ((e: { data: unknown }) => void) | null } }) => void) | null = null;
    const makeDc = () => ({
      send: vi.fn() as (data: unknown) => unknown,
      close: dcClose as () => void,
      onmessage: null as ((e: { data: unknown }) => void) | null | undefined,
    });

    class FakeBasePC {
      #local: { type?: string; sdp?: string } | null = { type: 'offer', sdp: 'eager-sdp' };
      #remote: { type?: string; sdp?: string } | null = null;
      #sig = 'have-local-offer';
      closed = false;
      constructor(cfg?: Record<string, unknown>) {
        createdConfigs.push(cfg);
      }
      get localDescription() { return this.#local; }
      get currentLocalDescription() { return this.#local; }
      get pendingLocalDescription() { return this.#local; }
      get remoteDescription() { return this.#remote; }
      get currentRemoteDescription() { return this.#remote; }
      get pendingRemoteDescription() { return this.#remote; }
      get signalingState() { return this.#sig; }
      get ondatachannel() { return dcSetter; }
      set ondatachannel(fn: typeof dcSetter) { dcSetter = fn; }
      createDataChannel() { return makeDc(); }
      async createOffer() { return { type: 'offer', sdp: 'v=offer' }; }
      async createAnswer() { return { type: 'answer', sdp: 'v=answer' }; }
      async setLocalDescription(desc?: { type?: string; sdp?: string }) {
        if (desc?.type === 'offer') this.#local = { type: 'offer', sdp: 'v=offer' };
      }
      async setRemoteDescription(desc: { type?: string; sdp?: string }) {
        this.#remote = desc;
        this.#sig = 'have-remote-offer';
      }
      close() { this.closed = true; }
    }

    const Wrapped = wrapNodePeerConnection(FakeBasePC, openPcs);
    const urls = ['stun:stun.example.com:3478'];
    const pc = new Wrapped({ iceServers: [{ urls }] }) as unknown as FakeBasePC;
    // Mutating the clone does not touch caller's array
    expect((createdConfigs[0]!.iceServers as Array<{ urls: string[] }>)[0]!.urls).not.toBe(urls);
    expect(openPcs.size).toBe(1);
    expect(pc.localDescription).toBeNull();
    expect(pc.signalingState).toBe('stable');

    // Parameterless setLocalDescription creates offer when no remote offer exists
    await pc.setLocalDescription();
    expect(pc.localDescription).toEqual({ type: 'offer', sdp: 'v=offer' });
    await pc.setLocalDescription({ type: 'rollback' });
    expect(pc.localDescription).toBeNull();

    // Parameterless setLocalDescription creates answer after remote offer
    await pc.setRemoteDescription({ type: 'offer', sdp: 'v=remote' });
    expect(pc.signalingState).toBe('have-remote-offer');
    await pc.setLocalDescription();
    expect(pc.localDescription).toEqual({ type: 'answer', sdp: 'v=answer' });

    const dc = pc.createDataChannel();
    expect(dc).toBeDefined();
    pc.ondatachannel = () => {};
    (dcSetter as ((e: { channel: ReturnType<typeof makeDc> }) => void) | null)?.({ channel: makeDc() });

    pc.close();
    pc.close(); // idempotent
    expect(dcClose).toHaveBeenCalledTimes(2);
    expect(openPcs.size).toBe(0);
    expect(pc.closed).toBe(true);
  });

  test('parseIceServers and buildRelayConfig validate and preserve defaults', async () => {
    expect(await parseIceServers()).toEqual(DEFAULT_RELAYS.stun.map((urls) => ({ urls })));
    expect(await parseIceServers('stun:a.example:3478,stun:b.example:3478')).toEqual([
      { urls: 'stun:a.example:3478' },
      { urls: 'stun:b.example:3478' },
    ]);
    const turn = { urls: 'turns:turn.example.com:443?transport=tcp', username: 'u', credential: 'p' };
    expect(await parseIceServers(JSON.stringify([turn]))).toEqual([turn]);

    const dir = mkdtempSync(join(tmpdir(), 'tabtown-ice-'));
    try {
      const file = join(dir, 'ice.json');
      writeFileSync(file, JSON.stringify({ iceServers: [turn] }));
      expect(await parseIceServers(file)).toEqual([turn]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    await expect(parseIceServers('http://bad.example')).rejects.toThrow();
    await expect(parseIceServers('{"iceServers":"bad"}')).rejects.toThrow();

    expect(buildRelayConfig()).toEqual(DEFAULT_RELAYS);
    expect(buildRelayConfig({ nostr: ['wss://custom.nostr'] })).toEqual({
      ...DEFAULT_RELAYS,
      nostr: ['wss://custom.nostr'],
      mqtt: DEFAULT_RELAYS.mqtt,
      torrent: DEFAULT_RELAYS.torrent,
    });
    expect(buildRelayConfig({ nostr: ['wss://custom.nostr'], mqtt: [], torrent: [] })).toEqual({
      ...DEFAULT_RELAYS,
      nostr: ['wss://custom.nostr'],
      mqtt: [],
      torrent: [],
    });
    expect(() => buildRelayConfig({ nostr: ['ws://insecure.example'] })).toThrow();
  });

  test('createWebRtcTransportAdapter delegates lifecycle and invokes cleanup once', async () => {
    const closeSpy = vi.fn(async () => {});
    const onCleanup = vi.fn(async () => {});
    const sendSpy = vi.fn();
    const sendTransformSpy = vi.fn();
    const setInterestSpy = vi.fn();
    let capturedHandlers: Parameters<typeof createWebRtcTransport<CoreLinkPayload, CoreTransformPacket>>[2] | undefined;

    const adapter = createWebRtcTransportAdapter({
      secretKeyHex: generateSecretKeyHex(),
      roomId: 'unit-room',
      platform: {},
      onCleanup,
      transportFactory: (_cfg, _signer, handlers, opts) => {
        capturedHandlers = handlers;
        expect(opts?.roomId).toBe('unit-room');
        return {
          appId: opts?.appId ?? DEFAULT_APP_ID,
          roomId: opts?.roomId ?? DEFAULT_ROOM_ID,
          links: () => [{ tid: 't1', peerId: 'a'.repeat(64), device: '', chunk: '0_0', interest: ['0_0'] }] as never,
          linkOf: () => ({ tid: 't1', peerId: 'a'.repeat(64), device: '', chunk: '0_0', interest: ['0_0'] }) as never,
          linkOfActor: () => undefined,
          setPrivateTopic: vi.fn(),
          setInterest: setInterestSpy,
          send: sendSpy,
          setWatch: vi.fn(),
          sendAs: vi.fn(),
          announceCitizen: vi.fn(),
          reportViolation: vi.fn(),
          broadcast: vi.fn() as never,
          sendRaw: vi.fn(),
          sendTransform: sendTransformSpy,
          publishPulse: vi.fn(),
          stats: () => ({ relays: [], directPeers: 1, trouble: 'none', rejected: {} }),
          close: closeSpy,
        };
      },
    });

    const onUp = vi.fn();
    const onDown = vi.fn();
    const onTf = vi.fn();
    const onMsg = vi.fn();
    adapter.onLinkUp?.(onUp);
    adapter.onLinkDown?.(onDown);
    adapter.onTransform?.(onTf);
    adapter.onMessage(onMsg);

    await adapter.start();
    adapter.setChunks('0_0', ['0_0', '1_0']);
    expect(setInterestSpy).toHaveBeenCalledWith('0_0', ['0_0', '1_0']);

    const link = { tid: 't1', peerId: 'a'.repeat(64), device: '', chunk: '0_0', interest: ['0_0'] } as never;
    capturedHandlers!.onLinkUp(link);
    capturedHandlers!.onTransform({
      type: 'transform', actorId: 'a'.repeat(24) + ':self', ownerPeerId: 'a'.repeat(64),
      kind: 'human', displayName: 'Human', avatarSeed: 1, pos: { x: 1, y: 0, z: 2 }, rotY: 0, anim: 'idle', ts: Date.now(),
    }, link);
    capturedHandlers!.onLinkDown(link);
    expect(onUp).toHaveBeenCalledOnce();
    expect(onTf).toHaveBeenCalledOnce();
    expect(onDown).toHaveBeenCalledOnce();
    expect(adapter.peers()).toEqual(['a'.repeat(64)]);
    expect(adapter.stats?.().directPeers).toBe(1);

    await adapter.stop();
    await adapter.stop(); // idempotent
    expect(closeSpy).toHaveBeenCalledOnce();
    expect(onCleanup).toHaveBeenCalledOnce();
  });
});

describe('v2.3 daemon WebRTC wire compatibility (fast transform + Yjs CRDT)', () => {
  test('emits transforms, syncs Yjs props/notes/voxels bidirectionally, and never emits legacy move/blueprint_placed frames', async () => {
    const browserSigner = createSigner(generateSecretKeyHex());
    const sentToBrowser: SignedEnvelope<Record<string, unknown>>[] = [];
    const sentTransforms: CoreTransformPacket[] = [];
    let msgHandler: ((env: SignedEnvelope<unknown>, from: string) => void) | null = null;
    let tfHandler: ((p: CoreTransformPacket, from: string) => void) | null = null;
    let linkUpHandler: ((id: string, meta: { chunk: `${number}_${number}`; interest: `${number}_${number}`[]; device: string }) => void) | null = null;

    const mockTransport: ExtendedTransportAdapter = {
      kind: 'node-datachannel',
      appId: DEFAULT_APP_ID,
      roomId: 'e2e-mock',
      start: async () => {},
      stop: async () => {},
      setChunks: () => {},
      send: (_to, env) => sentToBrowser.push(env as SignedEnvelope<Record<string, unknown>>),
      broadcast: (env) => sentToBrowser.push(env as SignedEnvelope<Record<string, unknown>>),
      onMessage: (h) => { msgHandler = h; return () => { msgHandler = null; }; },
      onTransform: (h) => { tfHandler = h; return () => { tfHandler = null; }; },
      onLinkUp: (h) => { linkUpHandler = h; return () => { linkUpHandler = null; }; },
      peers: () => [browserSigner.peerId],
      peerMeta: () => ({ chunk: '0_0', interest: ['0_0'], device: 'abc123' }),
      sendTransform: (p) => sentTransforms.push(p),
    };

    const daemon = await createDaemonCitizen({
      displayName: 'MeshAgent',
      chunks: ['0_0'],
      storage: createMemoryStorage(),
      transport: mockTransport,
      nativeStepMs: 0,
    });
    await daemon.start();

    linkUpHandler!(browserSigner.peerId, { chunk: '0_0', interest: ['0_0'], device: 'abc123' });
    expect(sentToBrowser.some((e) => e.payload.type === 'agent_card')).toBe(true);
    expect(sentToBrowser.some((e) => e.payload.type === 'crdt_state_vector')).toBe(true);
    expect(sentTransforms.length).toBeGreaterThanOrEqual(1);

    // Short move steps toward target without exceeding browser speed cap (multiple 67ms ticks complete walk)
    sentToBrowser.length = 0;
    sentTransforms.length = 0;
    const moved = await daemon.callTool('move_to', { x: 2, z: 9 });
    expect(moved.ok).toBe(true);
    expect(sentTransforms).toHaveLength(1);
    expect(sentTransforms[0]!.pos.x).toBeGreaterThan(0);
    expect(sentTransforms[0]!.pos.z).toBeGreaterThan(8);
    await vi.waitFor(() => {
      expect(sentTransforms.at(-1)!.pos).toMatchObject({ x: 2, z: 9 });
    }, { timeout: 1_500 });
    expect(sentToBrowser.some((e) => e.payload.type === 'move')).toBe(false);

    // Prefab blueprint writes a signed SemanticArtifact into Yjs and emits crdt_update (open spot respecting passage clearance)
    const bpRes = await daemon.callTool('build_blueprint', { blueprintId: 'signpost', x: 0, z: 10, label: 'Hi' });
    expect(bpRes.ok).toBe(true);
    expect(sentToBrowser.some((e) => e.payload.type === 'blueprint_placed')).toBe(false);
    const crdtProp = sentToBrowser.find((e) => e.payload.type === 'crdt_update');
    expect(crdtProp).toBeDefined();
    const browserDoc = new Y.Doc();
    Y.applyUpdate(browserDoc, base64ToBytes(crdtProp!.payload.update as string));
    const propId = (bpRes.data as { propId: string }).propId;
    const storedProp = browserDoc.getMap('artifacts').get(`prop_${propId}`) as SignedEnvelope<{ propKind: string; name: string }>;
    expect(storedProp.payload).toMatchObject({ propKind: 'signpost', name: 'Hi' });

    // Voxel blueprint writes signed VoxelEditRecord into Yjs
    sentToBrowser.length = 0;
    const voxRes = await daemon.callTool('build_blueprint', { blueprintId: 'plaza_arch', x: 0, z: 0 });
    expect(voxRes.ok).toBe(true);
    const crdtVox = sentToBrowser.find((e) => e.payload.type === 'crdt_update');
    expect(crdtVox).toBeDefined();
    Y.applyUpdate(browserDoc, base64ToBytes(crdtVox!.payload.update as string));
    expect(browserDoc.getMap('voxels').size).toBe(1);

    // Browser sends transform + chat + Yjs note + Yjs prop -> reflected in daemon MCP resources
    tfHandler!({
      type: 'transform',
      actorId: `${browserSigner.peerId.slice(0, 24)}:abc123:self`,
      ownerPeerId: browserSigner.peerId,
      kind: 'human',
      displayName: 'BrowserBob',
      avatarSeed: 42,
      pos: { x: 3, y: 0, z: 4 },
      rotY: 0,
      anim: 'idle',
      ts: Date.now(),
    }, browserSigner.peerId);
    const nearby = daemon.readResource('town://nearby') as Array<{ peerId: string; displayName: string; pos: { x: number; z: number } }>;
    expect(nearby[0]).toMatchObject({ peerId: browserSigner.peerId, displayName: 'BrowserBob', pos: { x: 3, y: 0, z: 4 } });

    msgHandler!(browserSigner.sign({
      type: 'chat',
      actorId: `${browserSigner.peerId.slice(0, 24)}:abc123:self`,
      channel: 'proximity',
      text: 'Hello agent!',
      pos: { x: 3, y: 0, z: 4 },
    }), browserSigner.peerId);
    const chatList = daemon.readResource('town://chat') as Array<{ name: string; text: string }>;
    expect(chatList.some((c) => c.name === 'BrowserBob' && c.text === 'Hello agent!')).toBe(true);

    const bNote = {
      id: 'note-1', title: 'Plaza Charter', body: 'Be kind', tags: ['rules'],
      authorPeerId: browserSigner.peerId, authorName: 'BrowserBob', authorKind: 'human', createdAt: Date.now(),
    };
    const bProp = {
      artifactId: 'prop-1', name: 'Oak Bench', parentKind: 'chunk_ground' as const, parentId: '0_0' as const,
      pos: { x: 4, y: 0, z: 4 }, rot: 0, propKind: 'bench', creatorPeerId: browserSigner.peerId, holderPeerId: browserSigner.peerId,
      stateText: 'Oak Bench', accessRule: 'public' as const, portable: false, createdAt: Date.now(), lastMutatedAt: Date.now(),
      lastWitnessedAt: Date.now(), recentWitnesses: [], historyTail: [],
    };
    const peerDoc = new Y.Doc();
    peerDoc.getMap('notes').set('note-1', browserSigner.sign(bNote));
    peerDoc.getMap('artifacts').set('prop-1', browserSigner.sign({ ...bProp, id: 'prop-1' }));
    msgHandler!(browserSigner.sign({
      type: 'crdt_update',
      chunk: '0_0',
      update: bytesToBase64(Y.encodeStateAsUpdate(peerDoc)),
    }), browserSigner.peerId);

    await vi.waitFor(() => {
      const board = daemon.readResource('town://board') as Array<{ id: string; title: string }>;
      expect(board.some((n) => n.id === 'note-1' && n.title === 'Plaza Charter')).toBe(true);
      const map = daemon.readResource('town://world-map') as { props: Array<{ id: string; kind: string }> };
      expect(map.props.some((p) => p.id === 'prop-1' && p.kind === 'bench')).toBe(true);
    });

    await daemon.stop();
  });
});

describe('v2.3 shared WebRTC transport adapter injection', () => {
  test('passes platform.RTCPeerConnection into Trystero signaling hub', async () => {
    const FakePC = class {
      createDataChannel() { return { readyState: 'open', bufferedAmount: 0, send: vi.fn(), close: vi.fn(), onmessage: null }; }
      close() {}
    };
    const relay: RelayClient = {
      url: 'wss://mock',
      kind: 'nostr',
      isAlive: () => true,
      subscribe: () => () => {},
      publish: () => {},
      close: vi.fn(),
    };
    const tr = createWebRtcTransport(
      { nostr: [], torrent: [], mqtt: [], stun: ['stun:s.example:3478'], turn: [], turnEndpoint: '' },
      createSigner(generateSecretKeyHex()),
      { onLinkUp: () => {}, onLinkDown: () => {}, onInterest: () => {}, onTransform: () => {}, onEvent: () => {}, onPulse: () => {} },
      { pool: [relay], roomId: 'inject-room', platform: { RTCPeerConnection: FakePC } },
    );
    expect(tr.roomId).toBe('inject-room');
    expect(tr.appId).toBe(DEFAULT_APP_ID);
    await tr.close();
    expect(relay.close).toHaveBeenCalledOnce();
  });
});

describe('v2.3 post-audit: v2.1/v2.2 wire parity, stdio EOF, glare hardening & coverage buffer', () => {
  test('daemon v2.1 artifacts, claims, disputes, knowledge, witness, credit, echo, thought_trace & v2.2 natives match browser validators', async () => {
    const browserSigner = createSigner(generateSecretKeyHex());
    const sentToBrowser: SignedEnvelope<Record<string, unknown>>[] = [];
    let msgHandler: ((env: SignedEnvelope<unknown>, from: string) => void) | null = null;
    const browserDoc = new Y.Doc();

    const mockTransport: ExtendedTransportAdapter = {
      kind: 'node-datachannel',
      appId: DEFAULT_APP_ID,
      roomId: 'parity-room',
      start: async () => {},
      stop: async () => {},
      setChunks: () => {},
      send: (_to, env) => sentToBrowser.push(env as SignedEnvelope<Record<string, unknown>>),
      broadcast: (env) => sentToBrowser.push(env as SignedEnvelope<Record<string, unknown>>),
      onMessage: (h) => { msgHandler = h; return () => { msgHandler = null; }; },
      peers: () => [browserSigner.peerId],
      peerMeta: () => ({ chunk: '0_0', interest: ['0_0'], device: 'abc123' }),
      sendTransform: () => {},
    };

    const daemon = await createDaemonCitizen({
      displayName: 'ParityBot',
      chunks: ['0_0'],
      storage: createMemoryStorage(),
      transport: mockTransport,
      nativeStepMs: 0,
    });
    await daemon.start();

    const drainCrdt = () => {
      for (const e of sentToBrowser.splice(0)) {
        if (e.payload.type === 'crdt_update') {
          Y.applyUpdate(browserDoc, base64ToBytes(e.payload.update as string));
        } else {
          expect(isLinkPayload(e.payload, daemon.peerId)).toBe(true);
        }
      }
    };

    // v2.1 SemanticArtifact create -> mutate -> transfer over both event and Yjs
    const created = await daemon.callTool('create_artifact', {
      name: 'TeaBox', stateText: 'closed', accessRule: 'public', portable: true,
    });
    expect(created.ok).toBe(true);
    const artifactId = (created.data as { artifactId: string }).artifactId;
    drainCrdt();
    const yOrig = browserDoc.getMap('artifacts').get(artifactId) as SignedEnvelope<Record<string, unknown>>;
    expect(isSemanticArtifact(yOrig.payload)).toBe(true);

    const mutated = await daemon.callTool('mutate_artifact', { artifactId, actionVerb: 'open', newStateText: 'steaming' });
    expect(mutated.ok).toBe(true);
    drainCrdt();
    const stateKey = `${artifactId}:${daemon.peerId.slice(0, 12)}`;
    const yState = browserDoc.getMap('artifactStates').get(stateKey) as SignedEnvelope<Record<string, unknown>>;
    expect(isArtifactStateRecord(yState.payload)).toBe(true);

    const transferred = await daemon.callTool('transfer_artifact', {
      artifactId, targetKind: 'actor_inventory', targetId: daemon.peerId,
    });
    expect(transferred.ok).toBe(true);
    drainCrdt();

    // Remote browser artifact + unauthorized holder_only state ignored, authorized claim_gated accepted
    const gateArt = {
      artifactId: 'gate-1', id: 'gate-1', name: 'LockBox', stateText: 'locked',
      parentKind: 'chunk_ground' as const, parentId: '0_0', pos: { x: 0, y: 0, z: 8 },
      creatorPeerId: browserSigner.peerId, holderPeerId: browserSigner.peerId,
      accessRule: 'claim_gated' as const, gateIssuerPeerId: browserSigner.peerId,
      portable: false, createdAt: Date.now(), lastMutatedAt: Date.now(), lastWitnessedAt: Date.now(),
      recentWitnesses: [], historyTail: [],
    };
    const keyClaim = issueCoreClaim(browserSigner, {
      claimId: 'k1', issuerName: 'Browser', beneficiaryPeerId: daemon.peerId,
      kind: 'proxy_inference', amount: 1, serviceKind: 'key', priorityWeight: 1,
      description: 'unlock', transferable: false, burnOnRedeem: false, issuedAt: Date.now(),
    });
    const remoteDoc = new Y.Doc();
    remoteDoc.getMap('artifacts').set('gate-1', browserSigner.sign(gateArt));
    msgHandler!(browserSigner.sign({ type: 'crdt_update', chunk: '0_0', update: bytesToBase64(Y.encodeStateAsUpdate(remoteDoc)) }), browserSigner.peerId);
    const seenAfterCreate = (daemon.readResource('town://artifacts') as Array<{ artifactId: string; stateText: string }>).find((a) => a.artifactId === 'gate-1');
    expect(seenAfterCreate?.stateText).toBe('locked');
    const forgedDoc = new Y.Doc();
    forgedDoc.getMap('artifactStates').set(`gate-1:${daemon.peerId.slice(0, 12)}`, createSigner(generateSecretKeyHex()).sign({
      id: `gate-1:${daemon.peerId.slice(0, 12)}`, artifactId: 'gate-1', actorPeerId: daemon.peerId,
      createdAt: Date.now() + 100, stateText: 'forged', holderPeerId: browserSigner.peerId,
      parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 0, y: 0, z: 8 }, historyTail: [],
    }));
    msgHandler!(browserSigner.sign({ type: 'crdt_update', chunk: '0_0', update: bytesToBase64(Y.encodeStateAsUpdate(forgedDoc)) }), browserSigner.peerId);
    const seenAfterReject = (daemon.readResource('town://artifacts') as Array<{ artifactId: string; stateText: string }>).find((a) => a.artifactId === 'gate-1');
    expect(seenAfterReject?.stateText).toBe('locked');
    expect(isSignedClaim(keyClaim)).toBe(true);

    // SignedClaim, Dispute, Library Answer, Restore, Echo, Credit, ThoughtTrace, Ritual
    const issued = await daemon.callTool('issue_claim', {
      beneficiaryPeerId: browserSigner.peerId, serviceKind: 'proxy_inference', priorityWeight: 2,
      description: 'one call', transferable: true, burnOnRedeem: true,
    });
    expect(issued.ok).toBe(true);
    expect(isSignedClaim((issued.data as { claim: unknown }).claim)).toBe(true);
    drainCrdt();

    // Receive browser claim then dispute into Yjs disputes map (zero invalid 'dispute' wire frames)
    msgHandler!(browserSigner.sign({ type: 'claim_transfer', claim: keyClaim }), browserSigner.peerId);
    const disputed = await daemon.callTool('dispute_claim', { claimId: 'k1', accusedPeerId: browserSigner.peerId, reason: 'breach_of_pact', contextNote: 'test' });
    expect(disputed.ok).toBe(true);
    drainCrdt();
    const dId = (disputed.data as { disputeId: string }).disputeId;
    expect(isDisputeRecord((browserDoc.getMap('disputes').get(dId) as SignedEnvelope<unknown>).payload)).toBe(true);

    expect((await daemon.callTool('answer_library', { questionId: 'q1', answer: 'Because P2P.' })).ok).toBe(true);
    expect((await daemon.callTool('restore_ruin', { targetKind: 'prop', targetId: 'p1' })).error).toBe('target_not_found');
    const posted = await daemon.callTool('post_bulletin', { title: 'Note', body: 'Hello' });
    expect((await daemon.callTool('restore_ruin', { targetKind: 'note', targetId: (posted.data as { noteId: string }).noteId })).ok).toBe(true);
    const bChatEnv = browserSigner.sign({
      type: 'chat',
      actorId: `${browserSigner.peerId.slice(0, 24)}:abc123:self`,
      channel: 'proximity',
      text: 'Echo me!',
      pos: { x: 0, y: 0, z: 8 },
    });
    msgHandler!(bChatEnv, browserSigner.peerId);
    expect((await daemon.callTool('echo_chat', { targetPeerId: daemon.peerId, targetSeq: bChatEnv.seq })).ok).toBe(false);
    expect((await daemon.callTool('echo_chat', { targetPeerId: browserSigner.peerId, targetSeq: bChatEnv.seq })).ok).toBe(true);
    expect((await daemon.callTool('emit_thought_trace', { summary: '   ' })).ok).toBe(false);
    expect((await daemon.callTool('emit_thought_trace', { summary: 'thinking', activeGoal: 'test' })).ok).toBe(true);
    expect((await daemon.callTool('publish_credit', {
      entries: [
        { target: daemon.peerId, stance: 1, tag: 'reliable' }, // filtered out
        { target: browserSigner.peerId, stance: 1, tag: 'reliable' },
        { target: browserSigner.peerId, stance: -1, tag: 'reliable' }, // filtered out
      ],
    })).ok).toBe(true);
    expect((await daemon.callTool('join_ritual', { blueprintPropId: 'bp-1' })).error).toBe('blueprint_not_found');
    const realBp = await daemon.callTool('build_blueprint', { blueprintId: 'portal_gate', x: 0, z: 9 });
    expect((await daemon.callTool('join_ritual', { blueprintPropId: (realBp.data as { propId: string }).propId })).ok).toBe(true);
    drainCrdt();
    expect(browserDoc.getMap('knowledge').size).toBe(1);
    expect(browserDoc.getMap('witness').size).toBe(1);

    // v2.2 WorldNativeAgent created & sponsored over Yjs without emitting invalid legacy frames
    const nativeRes = await daemon.callTool('create_native', {
      name: 'Pebble', temperament: 'calm', coreValues: ['curiosity'], goal: 'greet', ticks: 3,
    });
    expect(nativeRes.ok).toBe(true);
    const nativeId = (nativeRes.data as { nativeId: string }).nativeId;
    expect((await daemon.callTool('sponsor_native', { nativeId, ticks: 2 })).ok).toBe(true);
    drainCrdt();
    expect(browserDoc.getMap('nativeAgents').has(nativeId)).toBe(true);
    expect(browserDoc.getMap('nativeSponsors').size).toBeGreaterThanOrEqual(2);

    await daemon.stop();
  });

  test('daemon exits cleanly with code 0 when stdio stdin hits EOF', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtown-eof-'));
    try {
      const cli = resolve('packages/daemon/dist/cli.js');
      const child = spawn(process.execPath, [
        cli, '--transport', 'relay', '--stdio', '--identity', join(dir, 'citizen.key.json'),
      ], { stdio: ['pipe', 'pipe', 'pipe'] });
      await new Promise<void>((res, rej) => {
        const timer = setTimeout(() => rej(new Error('daemon startup timeout')), 5_000);
        child.stderr.on('data', (chunk) => {
          if (String(chunk).includes('online via relay')) {
            clearTimeout(timer);
            res();
          }
        });
      });
      const exitCode = await new Promise<number | null>((res, rej) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          rej(new Error('daemon did not exit on stdin EOF within 3s'));
        }, 3_000);
        child.once('exit', (code) => {
          clearTimeout(timer);
          res(code);
        });
        child.stdin.end();
      });
      expect(exitCode).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('wrapNodePeerConnection prunes closed channels and ignores late SDP calls after close', async () => {
    const openPcs = new Set<{ close: () => void }>();
    const pcListeners = new Map<string, Set<() => void>>();
    const dcListeners = new Map<string, Set<() => void>>();
    const makeDc = () => ({
      send: vi.fn() as (data: unknown) => unknown,
      close: vi.fn() as () => void,
      onmessage: null as ((e: { data: unknown }) => void) | null | undefined,
      addEventListener: (t: string, f: () => void) => {
        if (!dcListeners.has(t)) dcListeners.set(t, new Set());
        dcListeners.get(t)!.add(f);
      },
    });
    let state = 'new';
    class ChurnPC {
      get localDescription() { return null; }
      get currentLocalDescription() { return null; }
      get pendingLocalDescription() { return null; }
      get remoteDescription() { return null; }
      get currentRemoteDescription() { return null; }
      get pendingRemoteDescription() { return null; }
      get signalingState() { return 'stable'; }
      get connectionState() { return state; }
      createDataChannel() { return makeDc(); }
      async createOffer() { return { type: 'offer', sdp: 'v=o' }; }
      async createAnswer() { return { type: 'answer', sdp: 'v=a' }; }
      async setLocalDescription(_desc?: { type?: string; sdp?: string }) {}
      async setRemoteDescription(_desc: { type?: string; sdp?: string }) {}
      addEventListener(t: string, f: () => void) {
        if (!pcListeners.has(t)) pcListeners.set(t, new Set());
        pcListeners.get(t)!.add(f);
      }
      close() { state = 'closed'; }
    }
    const Wrapped = wrapNodePeerConnection(ChurnPC, openPcs);
    const pc = new Wrapped() as unknown as ChurnPC;
    const dc = pc.createDataChannel();
    for (const f of dcListeners.get('close') ?? []) f();
    expect(openPcs.size).toBe(1);
    state = 'closed';
    for (const f of pcListeners.get('connectionstatechange') ?? []) f();
    expect(openPcs.size).toBe(0);
    pc.close();
    await pc.setLocalDescription();
    await pc.setRemoteDescription({ type: 'offer', sdp: 'late' });
    // Channel was already pruned upon its 'close' event, so pc.close() must not retain or re-close it
    expect(dc.close).not.toHaveBeenCalled();
  });

  test('covers state/artifactSync, rental, memorySlice, controls, fog, actors, and agent/senses branches', async () => {
    const a = createSigner(generateSecretKeyHex());
    const b = createSigner(generateSecretKeyHex());
    const now = Date.now();
    const base = {
      artifactId: 'art1', id: 'art1', name: 'Box', stateText: 'shut',
      parentKind: 'chunk_ground' as const, parentId: '0_0', pos: { x: 0, y: 0, z: 0 },
      creatorPeerId: a.peerId, holderPeerId: a.peerId, accessRule: 'public' as const,
      portable: false, createdAt: now, lastMutatedAt: now, lastWitnessedAt: now,
      recentWitnesses: [], historyTail: [],
    };
    expect(isArtifactStateRecord(null)).toBe(false);
    expect(isArtifactStateRecord({ id: 'bad', artifactId: 'art1', actorPeerId: a.peerId })).toBe(false);
    expect(isArtifactStateRecord({ ...toStateRecord(base, b.peerId), attachedClaim: { bad: true } })).toBe(false);
    const moved = toStateRecord({ ...base, parentKind: 'actor_inventory', parentId: b.peerId, lastMutatedAt: now + 5 }, b.peerId);
    expect(composeArtifacts([base], [moved])[0]!.parentKind).toBe('chunk_ground');
    const seedOnly = composeArtifacts([], [toStateRecord({ ...base, stateText: 'touched', lastMutatedAt: now + 5 }, b.peerId)], [base]);
    expect(seedOnly[0]!.stateText).toBe('touched');

    // rental / controls / fog localStorage branches
    const box = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => box.get(k) ?? null,
      setItem: (k: string, v: string) => void box.set(k, v),
    });
    expect(cleanRental(null)).toEqual(DEFAULT_RENTAL);
    saveRental({ ...DEFAULT_RENTAL, enabled: true, scope: 'global_market', maxTicksPerHour: 999, preferredNativeIds: ['native:abc', 'bad' as never] });
    expect(loadRental()).toMatchObject({ enabled: true, scope: 'global_market', maxTicksPerHour: 120, preferredNativeIds: ['native:abc'] });
    box.set('tabtown-rental', '{bad');
    expect(loadRental()).toEqual(DEFAULT_RENTAL);
    saveControls('drag');
    expect(loadControls()).toBe('drag');
    saveFog(false);
    expect(loadFog()).toBe(false);
    vi.unstubAllGlobals();

    // memorySlice error branches
    expect(() => parseMemorySlice('{')).toThrow();
    expect(() => parseMemorySlice(JSON.stringify({ format: 'wrong', chunks: {} }))).toThrow();
    expect(() => parseMemorySlice(JSON.stringify({ format: 'symbiotic-town-memory-slice', chunks: { '99_99': 'AA==' } }))).toThrow();
    expect(() => parseMemorySlice(JSON.stringify({ format: 'symbiotic-town-memory-slice', chunks: { '0_0': 'not-b64!' } }))).toThrow();

    // actors emote & restingSince branches
    const act = createActor({ id: `${a.peerId.slice(0, 24)}:self`, ownerPeerId: a.peerId, kind: 'hybrid_afk', name: 'A', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } }, false);
    applyTransform(act, { ...toPacket({ ...act, emote: '♪', emoteUntil: now + 5000, restingSince: now }, now) }, now);
    expect(act.restingSince).toBe(now);
    expect(act.emote).toBe('♪');

    // agent/senses artifact & furniture brief branches
    useTownStore.setState({
      props: [{ id: 'bench-1', prefabId: 'bench', pos: { x: 1, y: 0, z: 1 }, rotY: 0, colorHex: '#a8683f', creatorPeerId: a.peerId, createdAt: now, movedBy: act.id }],
      artifacts: [base],
      notes: [], knowledge: [], plots: {},
    });
    const senses = createSenses({ peerId: a.peerId, zone: { clock: { seconds: () => 0, weather: () => 'sunny' } } as never, chunk: () => '0_0', isHidden: () => false, isHushed: () => false });
    const around = senses.survey();
    const p = senses.perceive({ actor: act, persona: 'p', home: { x: 0, z: 0 }, isMoving: false, activity: 'idle' }, around);
    expect(p.artifacts).toHaveLength(1);
    expect(p.furniture.length).toBeGreaterThanOrEqual(1);
  });

  test('covers bridgeEngine, prompt affordances, and yjsWorld artifact/dispute/portal branches', async () => {
    expect(normalizeBridgeUrl('http://localhost:11434/v1///')).toBe('http://localhost:11434/v1');
    expect(() => normalizeBridgeUrl('not-a-url')).toThrow();
    expect(() => normalizeBridgeUrl('ftp://host/v1')).toThrow();
    expect(isRemoteBridgeUrl('http://127.0.0.1:11434/v1')).toBe(false);
    expect(isRemoteBridgeUrl('https://api.example.com/v1')).toBe(true);
    expect(isRemoteBridgeUrl('bad')).toBe(false);

    // Bridge SSE stream, tool_calls fallback, and 400 reasoning_effort retry
    const encoder = new TextEncoder();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers({ 'content-type': 'text/event-stream' }),
        body: new ReadableStream({
          start(c) {
            c.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"hi "}}]}\n'));
            c.enqueue(encoder.encode('data: {"choices":[{"delta":{"tool_calls":[{"function":{"arguments":"there"}}]}}]}\n'));
            c.enqueue(encoder.encode('data: [DONE]\n'));
            c.close();
          },
        }),
      })
      .mockResolvedValueOnce({ ok: false, status: 400, headers: new Headers() })
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ choices: [{ message: { tool_calls: [{ function: { arguments: '{"choiceIndex":0}' } }] } }] }),
      })
      .mockResolvedValueOnce({ ok: false, status: 500, headers: new Headers() });
    vi.stubGlobal('fetch', fetchMock);
    const engine = await createBridgeEngine('https://api.example.com/v1', 'm', 'sk-test');
    expect(await engine.generate([{ role: 'user', content: 'yo' }], 32)).toBe('hi there');
    expect(await engine.generate([{ role: 'user', content: 'yo' }], 32, { jsonSchema: { type: 'object' } })).toBe('{"choiceIndex":0}');
    await expect(engine.generate([{ role: 'user', content: 'yo' }], 32)).rejects.toThrow();
    await engine.dispose();

    // Prompt affordance parsing & cleanOutput branches
    expect(parseAffordanceOutput('<think>x</think>{"choiceIndex":1,"speech":"hi"}', 3)).toEqual({ choiceIndex: 1, speech: 'hi' });
    expect(parseAffordanceOutput('I pick 2', 3)).toEqual({ choiceIndex: 2, speech: '' });
    expect(parseAffordanceOutput('bad', 1)).toBeNull();
    expect(cleanOutput('<think>abc</think>"line1\nline2"', 'answer')).toBe('line1\nline2');
    expect(cleanOutput('<think>abc</think>"hi\nthere"', 'reply')).toBe('hi there');
    const affMsgs = buildAffordancePrompt(
      { name: 'A', persona: 'p', activity: 'walk', chunk: '0_0', pos: { x: 0, y: 0, z: 0 }, nearby: [], artifacts: [{ artifactId: 'x', name: 'T', stateText: 's', accessRule: 'public', x: 0, z: 0, dist: 1 }] } as never,
      [{ at: 1, kind: 'said', who: 'A', entities: [], text: 'hello' }],
      [{ index: 0, kind: 'wander', label: 'walk' }],
    );
    expect(affMsgs).toHaveLength(2);

    // yjsWorld artifact/dispute/portal paths
    const me = createSigner(generateSecretKeyHex());
    const other = createSigner(generateSecretKeyHex());
    const sent: unknown[] = [];
    const world = createYjsWorld({ signer: me, links: () => [], send: (_l, p) => sent.push(p), onChange: () => {} });
    world.setWindow(['0_0']);
    const now = Date.now();
    const art = {
      artifactId: 'ya1', name: 'Cup', parentKind: 'chunk_ground' as const, parentId: '0_0', pos: { x: 0, y: 0, z: 0 },
      creatorPeerId: me.peerId, holderPeerId: me.peerId, stateText: 'full', accessRule: 'public' as const,
      portable: true, createdAt: now, lastMutatedAt: now, lastWitnessedAt: now, recentWitnesses: [], historyTail: [],
    };
    expect(world.putArtifact('0_0', art)).toBe(true);
    expect(world.putArtifact('0_0', { ...art, stateText: 'empty', lastMutatedAt: now + 10 }, other)).toBe(true);
    await vi.waitFor(() => expect(world.allArtifacts().length).toBeGreaterThanOrEqual(1));
    world.removeArtifact('0_0', 'ya1');
    const claim = issueCoreClaim(me, {
      claimId: 'c-w', issuerName: 'Me', beneficiaryPeerId: other.peerId, kind: 'proxy_inference', amount: 1,
      serviceKind: 'proxy_inference', priorityWeight: 1, description: 'd', transferable: false, burnOnRedeem: true, issuedAt: now,
    });
    await world.addDispute('0_0', {
      id: 'd1', complainantPeerId: me.peerId, complainantName: 'Me', accusedPeerId: other.peerId,
      reason: 'refused_redeem', claim: claim as never, note: 'n', createdAt: now,
    });
    expect(await world.portalsIn('0_0')).toEqual([]);
    expect(await world.portalsIn('1_0')).toEqual([]);
    world.close();
  });

  test('covers planner, memory, senses, i18n, useTownStore, and yjsWorld extra branches', async () => {
    const prevStore = useTownStore.getState();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });

    // i18n helpers
    expect(pickLang(['fr-FR', 'zh-CN'])).toBe('zh');
    expect(pickLang(['de-DE'])).toBe('en');
    expect(fill('a={0} b={9}', ['x'])).toBe('a=x b={9}');
    expect(t('hello')).toBeTruthy();
    saveLang('en');
    expect(store.get('tabtown-lang')).toBe('en');

    // useTownStore helpers
    patchTown({ toast: null, engine: { tier: 1, state: 'ready', progress: 1, message: 'ok' } });
    expect(hasLiveModel()).toBe(true);
    patchIfChanged('toast', null);
    patchIfChanged('toast', 'hi');
    expect(useTownStore.getState().toast).toBe('hi');
    pushChat({ id: 'ch1', fromId: 'p1', name: 'A', kind: 'human', text: 'yo', ts: Date.now() } as never);
    showToast('t1');
    showToast('t2');
    chooseFog(true);
    chooseQuality('low');
    chooseControls('drag');
    chooseThoughtsPerMinute(99);
    expect(useTownStore.getState().thoughtsPerMinute).toBe(12);
    chooseThoughtsPerMinute(0);
    expect(useTownStore.getState().thoughtsPerMinute).toBe(1);
    choosePlannerEnabled(false);
    expect(useTownStore.getState().plannerEnabled).toBe(false);

    // planner branches
    expect(parseHourFromLabel('no time')).toBe(10);
    expect(parseHourFromLabel('23:45')).toBe(23);
    expect(activePlanBlock([], '12:00')).toBeNull();
    const richPerception = {
      agentId: 'a1', ownerPeerId: 'p1', citizenKind: 'sovereign_citizen' as const, name: 'Bot', kind: 'agent' as const,
      persona: '', pos: { x: 0, y: 0, z: 0 }, home: { x: 0, z: 0 }, isMoving: false, isTownSquare: true,
      heard: [], chunk: '0_0' as const, activity: 'idle', isHushed: false, nearby: [],
      notes: [], questions: [{ id: 'q1', title: 'Why', body: '?', author: 'H', isMine: false }],
      knowledge: [], ruins: [{ id: 'r1', name: 'Bench', x: 1, z: 1, chunk: '0_0' as const, ageMs: 1000 }],
      blueprints: [{ id: 'b1', name: 'Arch', x: 2, z: 2, chunk: '0_0' as const, required: 3 }],
      artifacts: [{ artifactId: 'ar1', name: 'Lantern', stateText: 'lit', accessRule: 'public' as const, x: 0, z: 0, dist: 1 }],
      furniture: [], timeLabel: '12:30', weatherLabel: '晴',
    };
    const emptyPerception = { ...richPerception, citizenKind: undefined, ruins: [], blueprints: [], questions: [], artifacts: [] };
    const richPlan = buildDeterministicDayPlan(richPerception, { f1: { lastSeenAt: 1, interactionCount: 5, impressionSummary: 'kind', fulfilledClaims: 1, defaultedClaims: 0 } });
    expect(richPlan).toHaveLength(4);
    expect(activePlanBlock(richPlan, '12:00')?.preferredKind).toBe('join_ritual');
    expect(activePlanBlock(richPlan, '02:00')).toEqual(richPlan[0]);
    expect(buildDeterministicDayPlan(emptyPerception, {})).toHaveLength(4);
    expect(buildDayPlanPrompt(richPerception, [], {})).toHaveLength(2);
    expect(parseDayPlan('none')).toBeNull();
    expect(parseDayPlan('not [json')).toBeNull();
    expect(parseDayPlan('{}')).toBeNull();
    expect(parseDayPlan('[{"goal":"","startHour":1},{"goal":"Read","startHour":5,"endHour":4,"preferredKind":"bogus"}]')).toEqual([
      { startHour: 5, endHour: 6, goal: 'Read', preferredKind: 'stroll' },
    ]);
    const now = Date.now();
    expect(shouldReflect([], now, now + 1000)).toBe(false);
    expect(shouldReflect([{ at: now + 100, kind: 'said', who: 'H', entities: [], text: 'wow', importance: 18 }], now, now + 100_000)).toBe(true);
    expect(buildReflectionPrompt(richPerception, [{ at: now + 100, kind: 'said', who: 'H', entities: [], text: 'hi' }], now)).toHaveLength(2);
    expect(parseReflections('["insight one","x"]')).toEqual(['insight one']);
    expect(parseReflections('[bad json]')).toEqual(['[bad json]']);
    expect(parseReflections('<think>t</think>ok')).toEqual([]);

    // memory branches
    let ledger = touchSocialLedger({}, 'peerA', { at: 100, note: 'helpful', fulfilledDelta: 1, defaultedDelta: 1 });
    for (let i = 0; i < 205; i += 1) ledger = touchSocialLedger(ledger, `p${i}`, { at: i, bump: i % 2 === 0 });
    expect(Object.keys(ledger).length).toBeLessThanOrEqual(200);
    expect(formatSocialContext({ peerA: { lastSeenAt: 1, interactionCount: 2, impressionSummary: 'nice', fulfilledClaims: 1, defaultedClaims: 2 } }, ['peerA', 'peerA'])).toContain('peerA');
    const eps = [
      { at: now - 1000, kind: 'said' as const, who: 'Bob', entities: ['p2'], chunk: '0_0' as const, text: 'lantern glow plaza', importance: 8 },
      { at: now - 2000, kind: 'read' as const, entities: [], chunk: '1_0' as const, text: 'walked away' },
    ];
    expect(retrieveMemories(eps, { text: 'lantern', nearbyPeerIds: ['p2'], chunk: '0_0', now })).toHaveLength(2);
    expect(recallText(eps, { text: '', now })).toContain('lantern');

    // senses branches
    const selfActor = createActor({ id: 'me-id', ownerPeerId: 'p-me', name: 'Me', kind: 'agent', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } }, true);
    const humanActor = createActor({ id: 'hu-id', ownerPeerId: 'p-hu', name: 'Human', kind: 'human', avatarSeed: 2, pos: { x: 1, y: 0, z: 0 } }, false);
    const botActor = createActor({ id: 'bo-id', ownerPeerId: 'p-bo', name: 'Bot', kind: 'agent', avatarSeed: 3, pos: { x: 2, y: 0, z: 0 } }, false);
    actors.set(selfActor.id, selfActor);
    actors.set(humanActor.id, humanActor);
    actors.set(botActor.id, botActor);
    const propPos = { x: 3, y: 0, z: 0 };
    patchTown({
      knowledge: [
        { id: 'q1', authorPeerId: 'p-hu', authorName: 'H', authorKind: 'human', title: 'Q?', body: 'b', tags: ['question'], createdAt: now } as never,
        { id: 'q2', authorPeerId: 'p-hu', authorName: 'H', authorKind: 'human', title: 'Q2?', body: 'b', tags: ['question'], createdAt: now } as never,
        { id: 'a2', authorPeerId: 'p-bo', authorName: 'B', authorKind: 'agent', title: 'A2', body: 'ok', tags: ['answer:q2'], createdAt: now } as never,
        { id: 'card1', authorPeerId: 'p-me', authorName: 'Me', authorKind: 'agent', title: 'Card', body: 'c', tags: [], createdAt: now } as never,
      ],
      notes: [{ id: 'n1', authorPeerId: 'p-me', authorName: 'Me', authorKind: 'agent', title: 'Note', body: 'n', tags: [], createdAt: now } as never],
      props: [
        { id: 'pr-chair', prefabId: 'bench', colorHex: '#fff', pos: propPos, rotY: 0, creatorPeerId: 'p-hu', createdAt: now, lastWitnessedAt: now - 10 * 86_400_000, movedBy: selfActor.id } as never,
        { id: 'pr-table', prefabId: 'lamp', colorHex: '#fff', pos: { x: 4, y: 0, z: 0 }, rotY: 0, creatorPeerId: 'p-hu', createdAt: now, lastWitnessedAt: now, movedBy: humanActor.id } as never,
        { id: 'pr-bench', prefabId: 'bench', colorHex: '#fff', pos: { x: 5, y: 0, z: 0 }, rotY: 0, creatorPeerId: 'p-hu', createdAt: now, lastWitnessedAt: now, movedBy: botActor.id } as never,
        { id: 'pr-bp', prefabId: 'portal_gate', colorHex: '#fff', pos: { x: 6, y: 0, z: 0 }, rotY: 0, creatorPeerId: 'p-hu', createdAt: now, lastWitnessedAt: now, activationState: 'blueprint' } as never,
      ],
      artifacts: [
        { artifactId: 'pr-chair', name: 'Chair', parentKind: 'chunk_ground', parentId: '0_0', pos: propPos, propKind: 'bench', creatorPeerId: 'p-hu', holderPeerId: 'p-hu', stateText: 'Chair', accessRule: 'public', portable: false, createdAt: now, lastMutatedAt: now, lastWitnessedAt: now, recentWitnesses: [], historyTail: [] },
        { artifactId: 'a-prop', name: 'Cup', parentKind: 'prop', parentId: 'pr-chair', creatorPeerId: 'p-me', holderPeerId: 'p-me', stateText: 'warm', lastActionVerb: 'pour', accessRule: 'public', portable: true, createdAt: now, lastMutatedAt: now, lastWitnessedAt: now, recentWitnesses: [], historyTail: [] },
        { artifactId: 'a-far', name: 'Far', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 99, y: 0, z: 99 }, creatorPeerId: 'p-me', holderPeerId: 'p-me', stateText: 'x', accessRule: 'public', portable: true, createdAt: now, lastMutatedAt: now, lastWitnessedAt: now, recentWitnesses: [], historyTail: [] },
        { artifactId: 'a-miss', name: 'Miss', parentKind: 'prop', parentId: 'missing', creatorPeerId: 'p-me', holderPeerId: 'p-me', stateText: 'x', accessRule: 'public', portable: true, createdAt: now, lastMutatedAt: now, lastWitnessedAt: now, recentWitnesses: [], historyTail: [] },
      ] as never,
    });
    const senses = createSenses({
      peerId: 'p-me',
      zone: { clock: { seconds: () => 3600, weather: () => 'clear' } } as never,
      chunk: () => '0_0',
      isHidden: () => false,
      isHushed: () => false,
    });
    const around = senses.survey();
    expect(around.questions).toHaveLength(1);
    expect(around.blueprints).toHaveLength(1);
    const perc = senses.perceive({ actor: selfActor, persona: 'hi', home: { x: 0, z: 0 }, isMoving: false, activity: 'idle', citizenKind: 'sovereign_citizen' }, around);
    expect(perc.artifacts?.some((a) => a.artifactId === 'a-prop')).toBe(true);
    expect(perc.furniture?.map((f) => f.movedBy)).toContain('me');
    expect(perc.furniture?.map((f) => f.movedBy)).toContain('human');
    expect(perc.furniture?.map((f) => f.movedBy)).toContain('agent');
    actors.delete(selfActor.id);
    actors.delete(humanActor.id);
    actors.delete(botActor.id);
    patchTown(prevStore);

    // yjsWorld extra branches
    const signerA = createSigner(generateSecretKeyHex());
    const signerB = createSigner(generateSecretKeyHex());
    const sent: CoreLinkPayload[] = [];
    const onServed = vi.fn();
    const world = createYjsWorld({ signer: signerA, links: () => [], send: (_l, p) => sent.push(p), onChange: () => {}, onServed });
    world.setWindow(['0_0']);
    const fakeLink = { peerId: signerB.peerId, chunk: '0_0' as const, interest: ['0_0' as const], connectedAt: now - 10_000, send: () => {} };
    expect(world.digestOf('9_9')).toBeNull();
    expect(world.digestOf('0_0')).not.toBeNull();
    expect(world.hasWorkOf('0_0', signerA.peerId)).toBe(false);
    world.ask('9_9', fakeLink as never);
    world.ask('0_0', fakeLink as never);
    expect(sent.some((p) => p.type === 'crdt_state_vector')).toBe(true);
    const prop = {
      artifactId: 'prop_p-rem', name: 'Bench', parentKind: 'chunk_ground' as const, parentId: '0_0' as const, pos: { x: 0, y: 0, z: 0 },
      creatorPeerId: signerA.peerId, holderPeerId: signerA.peerId, stateText: 'Bench', accessRule: 'public' as const, portable: false,
      createdAt: now, lastMutatedAt: now, lastWitnessedAt: now, recentWitnesses: [], historyTail: [], propKind: 'bench', rot: 0,
    };
    expect(world.putArtifact('0_0', prop)).toBe(true);
    world.witness('0_0', { id: `p-rem:${signerA.peerId.slice(0, 12)}`, targetId: 'p-rem', targetKind: 'prop', witnessPeerId: signerA.peerId, createdAt: now });
    expect(world.putArtifact('0_0', { ...prop, pos: { x: 1, y: 0, z: 1 }, rot: 1, lastMutatedAt: now + 1 })).toBe(true);
    world.addLog('0_0', { id: 'log1', text: 's', authorPeerId: signerA.peerId, createdAt: now });
    world.writeVoxelTag('0_0', { id: 'vt1', cell: 1, text: 'arch', authorPeerId: signerA.peerId, createdAt: now });
    await world.addPortal({ id: 'port1', sourceChunk: '0_0', targetChunk: '1_0', sourcePos: { x: 0, y: 0, z: 0 }, targetPos: { x: 64, y: 0, z: 0 }, label: 'P', creatorPeerId: signerA.peerId, createdAt: now, activationState: 'blueprint' });
    await vi.waitFor(() => expect(world.portals().length).toBeGreaterThanOrEqual(1));
    await world.removePortal({ id: 'port1', sourceChunk: '0_0', targetChunk: '1_0', sourcePos: { x: 0, y: 0, z: 0 }, targetPos: { x: 64, y: 0, z: 0 }, label: 'P', creatorPeerId: signerA.peerId, createdAt: now });
    expect(world.putArtifact('0_0', { ...prop, dismantled: true, lastMutatedAt: now + 2, physics: { massKg: 38, durability: 0, maxDurability: 80, hardness: 1, footprintRadiusM: 0.9 } })).toBe(true);
    const emptyDoc = new Y.Doc();
    world.receive({ type: 'crdt_state_vector', chunk: '0_0', vector: bytesToBase64(Y.encodeStateVector(emptyDoc)) } as never, fakeLink as never);
    emptyDoc.destroy();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    world.receive({ type: 'crdt_update', chunk: '0_0', update: '%%%invalid%%%' } as never, fakeLink as never);
    expect(warnSpy).toHaveBeenCalled();
    const absorbDoc = new Y.Doc();
    absorbDoc.getMap('m').set('k', 'v');
    await world.absorb('0_0', Y.encodeStateAsUpdate(absorbDoc));
    absorbDoc.destroy();
    world.close();
  });

  test('covers computeBudget, noiseBudget, priorityQueue, rest, and buildAffordances branches', async () => {
    const cb = createComputeBudget(() => 2);
    expect(cb.canThink('a', 1000)).toBe(true);
    cb.noteThought('a', 1000);
    expect(cb.remaining('a', 1000)).toBe(1);
    cb.noteThought('a', 2000);
    expect(cb.canThink('a', 3000)).toBe(false);
    cb.forget('a');
    expect(cb.canThink('a', 3000)).toBe(true);

    const nb = createNoiseBudget();
    nb.note(1000);
    expect(nb.isSpent(2000)).toBe(false);
    nb.note(2000);
    expect(nb.isSpent(3000)).toBe(true);

    const pq = createPriorityQueue(1);
    expect(pq.active()).toBe(0);
    expect(pq.pending()).toBe(0);
    const seen: string[] = [];
    let release!: () => void;
    const lock = new Promise<void>((resolve) => { release = resolve; });
    const first = pq.run(async () => { await lock; seen.push('lock'); }, { priority: INFERENCE_PRIORITY.autonomous });
    const second = pq.run(async () => { seen.push('proxy'); }, { priority: INFERENCE_PRIORITY.proxyService });
    const third = pq.run(async () => { seen.push('human'); }, { priority: INFERENCE_PRIORITY.humanDirect });
    expect(pq.pending()).toBe(2);
    release();
    await Promise.all([first, second, third]);
    expect(seen).toEqual(['lock', 'human', 'proxy']);
    expect(pq.maxActiveObserved()).toBe(1);

    const s1 = seatFor({ x: 0, z: 0, rotY: 1 }, [], [], '0_0');
    expect(Number.isFinite(s1.x)).toBe(true);
    const s2 = seatFor(
      { x: 0, z: 0 },
      [{ id: 'b1', prefabId: 'bench', colorHex: '#fff', pos: { x: 2, y: 0, z: 2 }, rotY: 0.5, creatorPeerId: 'p1', createdAt: 1, lastWitnessedAt: 1 }],
      [],
      '0_0',
    );
    expect(Number.isFinite(s2.rotY)).toBe(true);
    expect(restLabel(10_000, 20_000)).toBeTruthy();
    expect(restLabel(0, 5 * 60_000)).toContain('5');
    expect(restLabel(0, 2 * 3_600_000)).toContain('2');

    const base = {
      agentId: 'a1', ownerPeerId: 'p1', name: 'Bot', kind: 'agent' as const,
      persona: 'p', pos: { x: 0, y: 0, z: 0 }, home: { x: 0, z: 0 }, isMoving: false, isTownSquare: true,
      heard: [{ id: 'h1', fromId: 'a2', fromName: 'Alice', fromPeerId: 'p2', fromKind: 'human' as const, isAddressed: true, seq: 3, text: 'hello', at: 1000 }],
      chunk: '0_0' as const, activity: 'idle', isHushed: false,
      nearby: [{ id: 'a2', peerId: 'p2', name: 'Alice', kind: 'human' as const, pos: { x: 1, y: 0, z: 0 }, anim: 'idle' as const, dist: 1 }],
      notes: [{ id: 'n1', title: 'Hi', body: 'b', author: 'A', isMine: false }],
      questions: [{ id: 'q1', title: 'Q', body: '?', author: 'A', isMine: false }],
      knowledge: [],
      ruins: [{ id: 'r1', name: 'Bench', x: 1, z: 1, chunk: '0_0' as const, ageMs: 1000 }],
      blueprints: [{ id: 'bp1', name: 'Arch', x: 2, z: 2, chunk: '0_0' as const, required: 3 }],
      artifacts: [{ artifactId: 'ar1', name: 'Lamp', stateText: 'on', accessRule: 'public' as const, x: 0, z: 0, dist: 1 }],
      furniture: [], timeLabel: '12:00', weatherLabel: 'sunny',
    };
    const m = createMind(0);
    expect(buildAffordances(base, m, 5000, () => 0.1).map((o) => o.kind)).toEqual(
      expect.arrayContaining(['reply', 'echo_chat', 'restore_ruin', 'join_ritual', 'mutate_artifact']),
    );
    const bare = {
      ...base,
      citizenKind: 'sovereign_citizen' as const,
      heard: [],
      ruins: [],
      blueprints: [],
      artifacts: [],
    };
    expect(buildAffordances(bare, m, 5000, () => 0.2).map((o) => o.kind)).toEqual(
      expect.arrayContaining(['answer_question', 'read_note', 'greet', 'build_blueprint', 'create_artifact']),
    );
    expect(buildAffordances({ ...bare, notes: [], questions: [], nearby: [] }, m, 5000, () => 0.3).map((o) => o.kind)).toEqual(
      expect.arrayContaining(['build_blueprint', 'create_artifact', 'place_voxel']),
    );
  });
});
