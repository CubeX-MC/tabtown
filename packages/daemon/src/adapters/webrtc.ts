import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  createSigner,
  createWebRtcTransport,
  DEFAULT_APP_ID,
  DEFAULT_RELAYS,
  DEFAULT_ROOM_ID,
  isValidRelayUrl,
  isValidStunUrl,
  isTurnServer,
  MAX_PER_KIND,
  MAX_TURN_SERVERS,
  normalizeBinaryPayload,
  normalizeRoomId,
  sanitizeRelayConfig,
  toTightUint8Array,
  type ChunkKey,
  type CoreLinkPayload,
  type CoreNetworkStats,
  type CoreTransformPacket,
  type EnvelopeSigner,
  type PeerId,
  type RelayConfig,
  type RTCIceServerConfig,
  type RTCPeerConnectionConstructor,
  type SignedEnvelope,
  type TransportAdapter,
  type TransportPlatformAdapter,
} from 'tabtown-core';

import { resolveNodeWebSocket } from './wsFallback.js';

const CLOSE_DRAIN_MS = 80;

interface CloseableChannel {
  send: (data: unknown) => unknown;
  close: () => void;
  readyState?: string;
  onmessage?: ((event: { data: unknown }) => void) | null;
  addEventListener?: (type: string, listener: (...args: unknown[]) => void, options?: unknown) => void;
  removeEventListener?: (type: string, listener: (...args: unknown[]) => void, options?: unknown) => void;
}

interface CloseablePeerConnection {
  readonly localDescription: { type?: string; sdp?: string } | null;
  readonly currentLocalDescription: { type?: string; sdp?: string } | null;
  readonly pendingLocalDescription: { type?: string; sdp?: string } | null;
  readonly remoteDescription: { type?: string; sdp?: string } | null;
  readonly currentRemoteDescription: { type?: string; sdp?: string } | null;
  readonly pendingRemoteDescription: { type?: string; sdp?: string } | null;
  readonly signalingState: string;
  readonly connectionState?: string;
  createOffer(): Promise<{ type?: string; sdp?: string }>;
  createAnswer(): Promise<{ type?: string; sdp?: string }>;
  setLocalDescription(desc?: { type?: string; sdp?: string }): Promise<void>;
  setRemoteDescription(desc: { type?: string; sdp?: string }): Promise<void>;
  createDataChannel(label: string, opts?: Record<string, unknown>): CloseableChannel;
  ondatachannel?: ((event: { channel: CloseableChannel }) => void) | null;
  addEventListener?(type: string, listener: (...args: unknown[]) => void, options?: unknown): void;
  close(): void;
}

const wrapMessageEvent = (event: { data: unknown }): { data: unknown } => {
  const normalized = normalizeBinaryPayload(event.data);
  if (normalized === null || normalized === event.data) return event;
  return { ...event, data: normalized };
};

const findPropertyDescriptor = (obj: object, prop: string): PropertyDescriptor | undefined => {
  let cursor: object | null = obj;
  while (cursor) {
    const desc = Object.getOwnPropertyDescriptor(cursor, prop);
    if (desc) return desc;
    cursor = Object.getPrototypeOf(cursor);
  }
  return undefined;
};

/**
 * Normalizes incoming and outgoing DataChannel binary payloads strictly to `Uint8Array`
 * (avoiding Node `Buffer` pooling offsets or raw `ArrayBuffer` mismatches across browser <-> Node).
 */
export const normalizeDataChannel = <T extends CloseableChannel>(channel: T): T => {
  const marker = Symbol.for('tabtown.normalizedDataChannel');
  const tagged = channel as unknown as Record<symbol, boolean>;
  if (tagged[marker]) return channel;
  tagged[marker] = true;

  const origSend = channel.send.bind(channel);
  channel.send = (data: unknown) => {
    if (typeof data === 'string') return origSend(data);
    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
      return origSend(toTightUint8Array(data));
    }
    return origSend(data);
  };

  let currentHandler: ((event: { data: unknown }) => void) | null = null;
  const origDesc = findPropertyDescriptor(channel, 'onmessage');
  if (origDesc?.configurable !== false) {
    const wrappedFor = (fn: ((event: { data: unknown }) => void) | null) =>
      fn ? (event: { data: unknown }) => fn(wrapMessageEvent(event)) : null;
    Object.defineProperty(channel, 'onmessage', {
      configurable: true,
      enumerable: true,
      get: () => (origDesc?.get ? currentHandler : wrappedFor(currentHandler)),
      set: (fn: ((event: { data: unknown }) => void) | null) => {
        currentHandler = fn;
        if (origDesc?.set) origDesc.set.call(channel, wrappedFor(fn));
      },
    });
  }

  if (typeof channel.addEventListener === 'function') {
    const origAdd = channel.addEventListener.bind(channel);
    const origRemove = channel.removeEventListener?.bind(channel);
    const wrappedListeners = new WeakMap<Function, (...args: unknown[]) => void>();
    channel.addEventListener = (type: string, listener: (...args: unknown[]) => void, options?: unknown) => {
      if (type !== 'message' || typeof listener !== 'function') return origAdd(type, listener, options);
      const wrapped = (event: unknown) => listener(wrapMessageEvent(event as { data: unknown }));
      wrappedListeners.set(listener, wrapped);
      return origAdd(type, wrapped, options);
    };
    if (origRemove) {
      channel.removeEventListener = (type: string, listener: (...args: unknown[]) => void, options?: unknown) => {
        const mapped = wrappedListeners.get(listener) ?? listener;
        return origRemove(type, mapped, options);
      };
    }
  }

  return channel;
};

/**
 * Wraps `node-datachannel/polyfill`'s `RTCPeerConnection` to align SDP lifecycle semantics
 * with W3C / `@trystero-p2p/core` and guarantee binary normalization + deterministic teardown.
 *
 * Known `node-datachannel/polyfill` v0.33.x differences fixed here:
 *  - `localDescription` is populated immediately after `createDataChannel()`, before `setLocalDescription()`.
 *  - `signalingState` flips to `'have-local-offer'` immediately after `createDataChannel()`.
 *  - parameterless `setLocalDescription()` is ignored unless explicitly resolved to offer/answer.
 *  - `_checkConfiguration()` mutates `iceServers[i].urls` in place.
 */
export const wrapNodePeerConnection = (
  BasePC: new (config?: Record<string, unknown>) => CloseablePeerConnection,
  openPcs: Set<{ close: () => void }>,
): RTCPeerConnectionConstructor => {
  class NodeRTCPeerConnection extends BasePC {
    #hasLocal = false;
    #remoteType: string | null = null;
    #localCache: { type?: string; sdp?: string } | null = null;
    #channels = new Set<CloseableChannel>();
    #isClosed = false;

    constructor(config?: Record<string, unknown>) {
      const cloned = config
        ? {
            ...config,
            ...(Array.isArray(config.iceServers)
              ? {
                  iceServers: config.iceServers.map((s) => {
                    const server = s as RTCIceServerConfig;
                    return { ...server, ...(Array.isArray(server.urls) ? { urls: [...server.urls] } : {}) };
                  }),
                }
              : {}),
          }
        : undefined;
      super(cloned);
      openPcs.add(this);
      this.addEventListener?.('connectionstatechange', () => {
        if (this.connectionState === 'closed') {
          this.#pruneClosed();
        }
      });

      let dcHandler: ((event: { channel: CloseableChannel }) => void) | null = null;
      const origDcDesc = findPropertyDescriptor(BasePC.prototype, 'ondatachannel')
        ?? findPropertyDescriptor(this, 'ondatachannel');
      if (origDcDesc?.configurable !== false) {
        const wrapDcEvent = (fn: ((event: { channel: CloseableChannel }) => void) | null) =>
          fn
            ? (event: { channel: CloseableChannel }) => {
                if (event?.channel) {
                  this.#trackChannel(event.channel);
                  normalizeDataChannel(event.channel);
                }
                fn(event);
              }
            : null;
        Object.defineProperty(this, 'ondatachannel', {
          configurable: true,
          enumerable: true,
          get: () => (origDcDesc?.get ? dcHandler : wrapDcEvent(dcHandler)),
          set: (fn: ((event: { channel: CloseableChannel }) => void) | null) => {
            dcHandler = fn;
            if (origDcDesc?.set) origDcDesc.set.call(this, wrapDcEvent(fn));
          },
        });
      }
    }

    #trackChannel(dc: CloseableChannel) {
      this.#channels.add(dc);
      dc.addEventListener?.('close', () => {
        this.#channels.delete(dc);
      });
    }

    #pruneClosed() {
      this.#channels.clear();
      openPcs.delete(this);
    }

    override get localDescription() {
      if (!this.#hasLocal) return null;
      const desc = this.#localCache ?? super.localDescription;
      return desc?.type && desc?.sdp ? desc : null;
    }

    override get currentLocalDescription() {
      return this.localDescription;
    }

    override get pendingLocalDescription() {
      return this.localDescription;
    }

    override get remoteDescription() {
      if (!this.#remoteType) return null;
      const desc = super.remoteDescription;
      return desc?.type && desc?.sdp ? desc : null;
    }

    override get currentRemoteDescription() {
      return this.remoteDescription;
    }

    override get pendingRemoteDescription() {
      return this.remoteDescription;
    }

    override get signalingState() {
      const raw = super.signalingState;
      if (!this.#hasLocal && !this.#remoteType) return 'stable';
      if (!this.#hasLocal && this.#remoteType === 'offer') return 'have-remote-offer';
      return raw;
    }

    override createDataChannel(label: string, opts?: Record<string, unknown>) {
      const dc = normalizeDataChannel(super.createDataChannel(label, opts));
      this.#trackChannel(dc);
      return dc;
    }

    override async setLocalDescription(desc?: { type?: string; sdp?: string }) {
      if (this.#isClosed) return;
      if (desc?.type === 'rollback') {
        this.#hasLocal = false;
        this.#localCache = null;
        return;
      }
      if (!desc) {
        if (this.#remoteType === 'offer') {
          const answer = await super.createAnswer();
          if (this.#isClosed) return;
          this.#localCache = answer;
          this.#hasLocal = true;
          return;
        }
        await super.setLocalDescription({ type: 'offer' });
        if (this.#isClosed) return;
        const offer = await super.createOffer();
        if (this.#isClosed) return;
        this.#localCache = offer;
        this.#hasLocal = true;
        return;
      }
      await super.setLocalDescription(desc);
      if (this.#isClosed) return;
      this.#localCache = desc.sdp ? desc : null;
      this.#hasLocal = true;
    }

    override async setRemoteDescription(desc: { type?: string; sdp?: string }) {
      if (this.#isClosed) return;
      this.#remoteType = desc?.type ?? null;
      await super.setRemoteDescription(desc);
    }

    override close() {
      if (this.#isClosed) return;
      this.#isClosed = true;
      for (const dc of this.#channels) {
        try {
          dc.onmessage = null;
          dc.close();
        } catch { /* ignore close race */ }
      }
      this.#channels.clear();
      openPcs.delete(this);
      try {
        super.close();
      } catch { /* ignore already closed */ }
    }
  }

  return NodeRTCPeerConnection as unknown as RTCPeerConnectionConstructor;
};

export interface LoadedNodeWebRtc {
  platform: TransportPlatformAdapter;
  cleanup: () => Promise<void>;
  openPeerConnectionCount: () => number;
}

export interface LoadNodeWebRtcOptions {
  /** Optional WebSocket constructor override (defaults to native globalThis.WebSocket or `ws` fallback). */
  WebSocket?: TransportPlatformAdapter['WebSocket'];
}

export const loadNodeWebRtcPlatform = async (opts: LoadNodeWebRtcOptions = {}): Promise<LoadedNodeWebRtc> => {
  let polyfill: {
    RTCPeerConnection: new (config?: Record<string, unknown>) => CloseablePeerConnection;
    RTCSessionDescription?: TransportPlatformAdapter['RTCSessionDescription'];
    RTCIceCandidate?: TransportPlatformAdapter['RTCIceCandidate'];
  };
  let ndcCleanup: (() => void) | undefined;
  try {
    const [ndcMod, polyfillMod] = await Promise.all([
      import('node-datachannel'),
      import('node-datachannel/polyfill'),
    ]);
    polyfill = polyfillMod as unknown as typeof polyfill;
    const maybeCleanup = (ndcMod as { cleanup?: unknown; default?: { cleanup?: unknown } }).cleanup
      ?? (ndcMod as { default?: { cleanup?: unknown } }).default?.cleanup;
    if (typeof maybeCleanup === 'function') ndcCleanup = maybeCleanup as () => void;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to load native WebRTC backend (node-datachannel): ${detail}. ` +
      'On unsupported platforms or installs run with --ignore-scripts, retry with --transport relay --relay <ws-url> (or --nostr <wss-url>).',
    );
  }

  const openPcs = new Set<{ close: () => void }>();
  const WrappedPC = wrapNodePeerConnection(polyfill.RTCPeerConnection, openPcs);
  const { ctor: wsCtor } = await resolveNodeWebSocket(opts.WebSocket);
  let didCleanup = false;

  return {
    platform: {
      RTCPeerConnection: WrappedPC,
      RTCSessionDescription: polyfill.RTCSessionDescription,
      RTCIceCandidate: polyfill.RTCIceCandidate,
      WebSocket: wsCtor,
    },
    openPeerConnectionCount: () => openPcs.size,
    cleanup: async () => {
      for (const pc of [...openPcs]) {
        try { pc.close(); } catch { /* ignore */ }
      }
      openPcs.clear();
      if (didCleanup) return;
      didCleanup = true;
      await new Promise((r) => setTimeout(r, CLOSE_DRAIN_MS));
      if (ndcCleanup) {
        try {
          ndcCleanup();
        } catch (err) {
          console.warn('[tabtown-daemon] node-datachannel cleanup warning:', err instanceof Error ? err.message : err);
        }
      }
    },
  };
};

const isValidIceEntry = (entry: unknown): entry is RTCIceServerConfig => {
  if (!entry || typeof entry !== 'object') return false;
  const s = entry as Partial<RTCIceServerConfig>;
  const urls = Array.isArray(s.urls) ? s.urls : typeof s.urls === 'string' ? [s.urls] : [];
  if (!urls.length) return false;
  return urls.every((u) => {
    if (typeof u !== 'string') return false;
    if (isValidStunUrl(u)) return true;
    return isTurnServer({ urls: u, username: s.username, credential: s.credential });
  });
};

/**
 * Parses `--ice-servers` input: comma-separated STUN URLs, inline JSON array (`[{urls,username?,credential?}]`),
 * or a path to a JSON file containing either an array or `{ iceServers: [...] }`.
 */
export const parseIceServers = async (raw?: string): Promise<RTCIceServerConfig[]> => {
  if (!raw?.trim()) return DEFAULT_RELAYS.stun.map((urls) => ({ urls }));
  const trimmed = raw.trim();
  let parsed: unknown;
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    parsed = JSON.parse(trimmed);
  } else if (/\.json$/i.test(trimmed)) {
    parsed = JSON.parse(await readFile(resolve(trimmed), 'utf8'));
  } else {
    const urls = trimmed.split(',').map((u) => u.trim()).filter(Boolean);
    if (!urls.every(isValidStunUrl)) {
      throw new Error('Invalid --ice-servers URL list; pass stun:... URLs or JSON array/file for TURN servers with credentials.');
    }
    return urls.slice(0, MAX_PER_KIND).map((u) => ({ urls: u }));
  }
  const list = Array.isArray(parsed)
    ? parsed
    : (parsed as { iceServers?: unknown } | null)?.iceServers;
  if (!Array.isArray(list) || !list.every(isValidIceEntry)) {
    throw new Error('Invalid --ice-servers JSON; expected an array of { urls, username?, credential? } or { iceServers: [...] }.');
  }
  let turnCount = 0;
  let stunCount = 0;
  const out: RTCIceServerConfig[] = [];
  for (const s of list) {
    const urls = Array.isArray(s.urls) ? [...s.urls] : [s.urls];
    const isTurn = urls.some((u) => /^turns?:/i.test(u));
    if (isTurn) {
      if (turnCount >= MAX_TURN_SERVERS) continue;
      turnCount += 1;
    } else {
      if (stunCount >= MAX_PER_KIND) continue;
      stunCount += 1;
    }
    out.push({
      urls: Array.isArray(s.urls) ? urls : s.urls,
      ...(s.username ? { username: s.username } : {}),
      ...(s.credential ? { credential: s.credential } : {}),
    });
  }
  return out;
};

export interface RelayOverrideOptions {
  nostr?: string[];
  mqtt?: string[];
  torrent?: string[];
}

export const buildRelayConfig = (overrides: RelayOverrideOptions = {}): RelayConfig => {
  const hasAnyOverride =
    overrides.nostr !== undefined || overrides.mqtt !== undefined || overrides.torrent !== undefined;
  if (!hasAnyOverride) return { ...DEFAULT_RELAYS };
  const resolveKind = (override: string[] | undefined, fallback: string[]) => {
    if (override === undefined) return fallback;
    const cleaned = override.map((u) => u.trim()).filter(isValidRelayUrl);
    if (override.length > 0 && cleaned.length === 0) {
      throw new Error('Relay override flags (--nostr/--mqtt/--torrent) must include at least one valid wss:// (or loopback ws://) URL.');
    }
    return cleaned.slice(0, MAX_PER_KIND);
  };
  const cfg = {
    nostr: resolveKind(overrides.nostr, DEFAULT_RELAYS.nostr),
    mqtt: resolveKind(overrides.mqtt, DEFAULT_RELAYS.mqtt),
    torrent: resolveKind(overrides.torrent, DEFAULT_RELAYS.torrent),
    stun: DEFAULT_RELAYS.stun,
    turn: [],
    turnEndpoint: '',
  };
  if (cfg.nostr.length + cfg.mqtt.length + cfg.torrent.length === 0) {
    throw new Error('Relay override flags (--nostr/--mqtt/--torrent) must include at least one valid wss:// (or loopback ws://) URL.');
  }
  return sanitizeRelayConfig(cfg);
};

export interface WebRtcDaemonTransportOptions {
  secretKeyHex: string;
  signer?: EnvelopeSigner;
  appId?: string;
  roomId?: string;
  device?: string;
  relays?: RelayConfig;
  iceServers?: readonly RTCIceServerConfig[];
  platform?: TransportPlatformAdapter;
  onCleanup?: () => Promise<void>;
  /** Optional custom factory for unit testing without spawning native WebRTC. */
  transportFactory?: typeof createWebRtcTransport<CoreLinkPayload, CoreTransformPacket>;
}

export interface PeerLinkMeta {
  chunk: ChunkKey;
  interest: ChunkKey[];
  device: string;
}

export interface ExtendedTransportAdapter extends TransportAdapter {
  readonly roomId: string;
  readonly appId: string;
  sendTransform?: (packet: CoreTransformPacket) => void;
  onTransform?: (handler: (packet: CoreTransformPacket, fromPeerId: PeerId) => void) => () => void;
  onLinkUp?: (handler: (peerId: PeerId, meta: PeerLinkMeta) => void) => () => void;
  onLinkDown?: (handler: (peerId: PeerId) => void) => () => void;
  onInterest?: (handler: (peerId: PeerId, meta: Omit<PeerLinkMeta, 'device'>) => void) => () => void;
  peerMeta?: (peerId: PeerId) => PeerLinkMeta | undefined;
  setWatch?: (chunks: ChunkKey[]) => void;
  stats?: () => CoreNetworkStats;
}

export const createWebRtcTransportAdapter = (opts: WebRtcDaemonTransportOptions): ExtendedTransportAdapter => {
  const signer = opts.signer ?? createSigner(opts.secretKeyHex);
  const appId = opts.appId ?? DEFAULT_APP_ID;
  const roomId = normalizeRoomId(opts.roomId ?? DEFAULT_ROOM_ID);
  const relays = opts.relays ?? DEFAULT_RELAYS;
  const factory = opts.transportFactory ?? createWebRtcTransport<CoreLinkPayload, CoreTransformPacket>;

  const msgHandlers = new Set<(envelope: SignedEnvelope<unknown>, fromPeerId: PeerId) => void>();
  const transformHandlers = new Set<(packet: CoreTransformPacket, fromPeerId: PeerId) => void>();
  const linkUpHandlers = new Set<(peerId: PeerId, meta: PeerLinkMeta) => void>();
  const linkDownHandlers = new Set<(peerId: PeerId) => void>();
  const interestHandlers = new Set<(peerId: PeerId, meta: Omit<PeerLinkMeta, 'device'>) => void>();

  let inner: ReturnType<typeof createWebRtcTransport<CoreLinkPayload, CoreTransformPacket>> | null = null;
  let cleanupFn: (() => Promise<void>) | undefined = opts.onCleanup;
  let stopped = false;

  const ensureStarted = async () => {
    if (inner) return;
    stopped = false;
    let platform = opts.platform;
    if (!platform) {
      const loaded = await loadNodeWebRtcPlatform();
      platform = loaded.platform;
      cleanupFn = async () => {
        await opts.onCleanup?.();
        await loaded.cleanup();
      };
    }
    const iceServers = opts.iceServers ?? relays.stun.map((urls) => ({ urls }));
    inner = factory(
      relays,
      signer,
      {
        onLinkUp: (link) => {
          const meta: PeerLinkMeta = { chunk: link.chunk, interest: [...link.interest], device: link.device };
          for (const h of linkUpHandlers) h(link.peerId, meta);
        },
        onLinkDown: (link) => {
          for (const h of linkDownHandlers) h(link.peerId);
        },
        onInterest: (link) => {
          const meta = { chunk: link.chunk, interest: [...link.interest] };
          for (const h of interestHandlers) h(link.peerId, meta);
        },
        onTransform: (packet, link) => {
          for (const h of transformHandlers) h(packet, link.peerId);
        },
        onEvent: (env, link) => {
          for (const h of msgHandlers) h(env, link.peerId);
        },
        onPulse: () => { /* daemon consumes chunk documents directly over P2P */ },
      },
      {
        appId,
        roomId,
        device: opts.device ?? '',
        iceServers,
        platform,
      },
    );
  };

  return {
    kind: 'node-datachannel',
    appId,
    roomId,
    start: ensureStarted,
    stop: async () => {
      if (stopped) return;
      stopped = true;
      const active = inner;
      inner = null;
      await active?.close();
      await cleanupFn?.();
    },
    setChunks: (current, interest) => {
      inner?.setInterest(current, [...interest]);
    },
    setWatch: (chunks) => {
      inner?.setWatch([...chunks]);
    },
    send: (toPeerId, envelope) => {
      const link = inner?.linkOf(toPeerId);
      if (!link) return;
      inner!.send(link, envelope as SignedEnvelope<CoreLinkPayload>);
    },
    broadcast: (envelope) => {
      if (!inner) return;
      for (const link of inner.links()) inner.send(link, envelope as SignedEnvelope<CoreLinkPayload>);
    },
    onMessage: (handler) => {
      msgHandlers.add(handler);
      return () => void msgHandlers.delete(handler);
    },
    peers: () => inner?.links().map((l) => l.peerId) ?? [],
    sendTransform: (packet) => inner?.sendTransform(packet),
    onTransform: (handler) => {
      transformHandlers.add(handler);
      return () => void transformHandlers.delete(handler);
    },
    onLinkUp: (handler) => {
      linkUpHandlers.add(handler);
      return () => void linkUpHandlers.delete(handler);
    },
    onLinkDown: (handler) => {
      linkDownHandlers.add(handler);
      return () => void linkDownHandlers.delete(handler);
    },
    onInterest: (handler) => {
      interestHandlers.add(handler);
      return () => void interestHandlers.delete(handler);
    },
    peerMeta: (peerId) => {
      const link = inner?.linkOf(peerId);
      return link ? { chunk: link.chunk, interest: [...link.interest], device: link.device } : undefined;
    },
    stats: () => inner?.stats() ?? { relays: [], directPeers: 0, trouble: 'none', rejected: {} },
  };
};
