import type { JsonValue, MessageAction, Room } from '@trystero-p2p/core';
import type { ChunkKey, PeerId, SignedEnvelope, Vec3 } from '../adapters/index.js';
import type { EnvelopeSigner } from '../crypto/signing.js';
import {
  createEnvelopeGate,
  parseTransform,
  RATE_RULES,
  rateRuleFor,
  type RateRule,
  type RejectReason,
} from '../protocol/validator.js';
import { DEFAULT_APP_ID, NAT_TIMEOUT_MS, OUT_OF_RANGE_LINK_MS, PROTOCOL_VERSION } from '../protocol/world.js';
import { base64ToBytes } from '../protocol/base64.js';
import { diagnose, type Reach, type Trouble } from './reach.js';
import { createRelayPool, DEFAULT_ROOM_ID, relayHealth, type RelayConfig, type RelayHealth, type TurnServer } from './relays.js';
import type { RelayClient } from './relaySocket.js';
import { createSignalingHub } from './signaling.js';
import { buildSyncFrames, SYNC_FRAME_THRESHOLD_BYTES } from './syncFrame.js';
import type { RTCDataChannelLike, RTCIceServerConfig, RTCPeerConnectionLike, TransportPlatformAdapter } from './types.js';

export { NAT_TIMEOUT_MS, OUT_OF_RANGE_LINK_MS };
export type { RateRule };
export const FAST_CHANNEL_ID = 100;
export const FAST_BUFFER_LIMIT = 64 * 1024;
export const FAST_MAX_CHARS = 1_024;
export const RELIABLE_ACTION_NAME = 'ev';

const HELLO_TIMEOUT_MS = 10_000;
const HOUSEKEEPING_MS = 1_000;
export const MAX_VIOLATIONS = 50;
/** One accumulated non-speed violation decays every ten seconds of clean/light activity. */
export const VIOLATION_DECAY_MS = 10_000;
const MAX_DEVICES = 3;
const MAX_SOVEREIGN_PEERS = 4;
const FAILURE_TTL_MS = 60_000;
const SIGHTING_TTL_MS = 40_000;

export const CORE_RATE_RULES = RATE_RULES;

export type CoreRejectReason = RejectReason;
export type CoreEnvelopeVerdict<TPayload> =
  | { ok: true; env: SignedEnvelope<TPayload> }
  | { ok: false; reason: CoreRejectReason };

export interface CoreTransformPacket {
  type: 'transform';
  actorId: string;
  ownerPeerId: PeerId;
  kind: string;
  displayName: string;
  avatarSeed: number;
  pos: Vec3;
  rotY: number;
  anim: string;
  ts: number;
  restingSince?: number;
  emote?: string;
  pose?: number;
  heldItemId?: string;
  heldArtifactId?: string;
  poise?: number;
  isStaggered?: boolean;
  hp?: number;
  hunger?: number;
  vitalState?: 'healthy' | 'weakened' | 'downed';
}

export interface CoreLinkPayload {
  readonly type: string;
}

export interface CoreRateLimiter {
  allow: (key: string, rule: RateRule) => boolean;
  forget: (prefix: string) => void;
}

export const createCoreRateLimiter = (now: () => number = Date.now): CoreRateLimiter => {
  const hits = new Map<string, number[]>();
  return {
    allow: (key, { limit, windowMs }) => {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((h) => t - h < windowMs);
      const isAllowed = recent.length < limit;
      hits.set(key, isAllowed ? [...recent, t] : recent);
      return isAllowed;
    },
    forget: (prefix) => {
      for (const key of hits.keys()) if (key.startsWith(prefix)) hits.delete(key);
    },
  };
};

export const coreActorIdFor = (peerId: PeerId, suffix: string, device = ''): string =>
  `${peerId.slice(0, 24)}:${device && `${device}:`}${suffix}`;

export const coreIsActorOn = (actorId: string, { peerId, device }: { peerId: PeerId; device: string }): boolean => {
  const prefix = coreActorIdFor(peerId, '', device);
  return actorId.startsWith(prefix) && !actorId.slice(prefix.length).includes(':');
};

const parseChunkPair = (key: ChunkKey): [number, number] => {
  const [cx, cz] = key.split('_').map(Number);
  return [cx ?? 0, cz ?? 0];
};

export const coreChunkDistance = (a: ChunkKey, b: ChunkKey): number => {
  const [ax, az] = parseChunkPair(a);
  const [bx, bz] = parseChunkPair(b);
  return Math.max(Math.abs(ax - bx), Math.abs(az - bz));
};

export const createCoreEnvelopeGate = <TPayload extends CoreLinkPayload = CoreLinkPayload>(
  now: () => number = Date.now,
) => {
  const gate = createEnvelopeGate(now);
  return (raw: unknown, expectedSender: PeerId | null): CoreEnvelopeVerdict<TPayload> =>
    gate(raw, expectedSender) as CoreEnvelopeVerdict<TPayload>;
};

const defaultParseTransform = (raw: unknown, peerId: PeerId): CoreTransformPacket | null =>
  parseTransform(raw, peerId) as CoreTransformPacket | null;

export const defaultRateRuleFor = (type: string): RateRule => rateRuleFor(type);

interface Sighting {
  first: number;
  last: number;
}

export interface CoreLink<TGate = (raw: unknown, expectedSender: PeerId | null) => CoreEnvelopeVerdict<CoreLinkPayload>> {
  readonly tid: string;
  peerId: PeerId | null;
  device: string;
  gate: TGate;
  sovereignGates?: Map<PeerId, TGate>;
  chunk: ChunkKey;
  interest: ChunkKey[];
  watching?: ChunkKey[];
  lastSeen: number;
  connectedAt: number;
  outOfRangeSince: number | null;
  violations: number;
  fast: RTCDataChannelLike | null;
  connection: RTCPeerConnectionLike | null;
}

export type CoreAuthedLink<TGate = (raw: unknown, expectedSender: PeerId | null) => CoreEnvelopeVerdict<CoreLinkPayload>> =
  CoreLink<TGate> & { peerId: PeerId };

export interface CoreTransportHandlers<TPayload extends CoreLinkPayload, TTransform extends CoreTransformPacket> {
  onLinkUp: (link: CoreAuthedLink<(raw: unknown, expectedSender: PeerId | null) => CoreEnvelopeVerdict<TPayload>>) => void;
  onLinkDown: (link: CoreAuthedLink<(raw: unknown, expectedSender: PeerId | null) => CoreEnvelopeVerdict<TPayload>>) => void;
  onInterest: (link: CoreAuthedLink<(raw: unknown, expectedSender: PeerId | null) => CoreEnvelopeVerdict<TPayload>>) => void;
  onTransform: (packet: TTransform, link: CoreAuthedLink<(raw: unknown, expectedSender: PeerId | null) => CoreEnvelopeVerdict<TPayload>>) => void;
  onEvent: (env: SignedEnvelope<TPayload>, link: CoreAuthedLink<(raw: unknown, expectedSender: PeerId | null) => CoreEnvelopeVerdict<TPayload>>) => void;
  onPulse: (raw: string) => void;
  /** Optional UI hook: a peer announced a different protocol revision and must refresh. */
  onProtocolMismatch?: (link: CoreAuthedLink<(raw: unknown, expectedSender: PeerId | null) => CoreEnvelopeVerdict<TPayload>>, remoteVersion: number) => void;
}

export interface CoreNetworkStats {
  relays: RelayHealth[];
  directPeers: number;
  trouble: Trouble;
  reach?: Reach;
  rejected: Partial<Record<CoreRejectReason | 'rate' | 'transform' | 'speed', number>>;
}

export interface CoreTransportValidator<TPayload extends CoreLinkPayload, TTransform extends CoreTransformPacket> {
  createEnvelopeGate?: () => (raw: unknown, expectedSender: PeerId | null) => CoreEnvelopeVerdict<TPayload>;
  createRateLimiter?: () => CoreRateLimiter;
  parseTransform?: (raw: unknown, peerId: PeerId) => TTransform | null;
  isActorOn?: (actorId: string, link: { peerId: PeerId; device: string }) => boolean;
  rateRuleFor?: (type: string) => RateRule;
  chunkDistance?: (a: ChunkKey, b: ChunkKey) => number;
}

export interface CoreTransportOptions<TPayload extends CoreLinkPayload, TTransform extends CoreTransformPacket> {
  appId?: string;
  roomId?: string;
  /** Optional pre-built relay pool; otherwise built from `config` and `platform`. */
  pool?: RelayClient[];
  device?: string;
  turn?: readonly TurnServer[];
  iceServers?: readonly RTCIceServerConfig[];
  platform?: TransportPlatformAdapter;
  probe?: (iceServers: RTCIceServerConfig[]) => Promise<Reach>;
  validator?: CoreTransportValidator<TPayload, TTransform>;
  natTimeoutMs?: number;
  outOfRangeLinkMs?: number;
}

/**
 * Shared WebRTC P2P mesh transport used by both browser clients and `tabtown-daemon`.
 * Uses one multiplexed Trystero room per peer pair:
 * - Reliable ordered `'data'` channel via `room.makeAction('ev')` for signed TAP events & Yjs sync
 * - Unreliable `'fast'` DataChannel (`id: 100, negotiated: true, ordered: false, maxRetransmits: 0`) for ~15Hz transforms
 */
export const createWebRtcTransport = <
  TPayload extends CoreLinkPayload = CoreLinkPayload,
  TTransform extends CoreTransformPacket = CoreTransformPacket,
>(
  config: RelayConfig,
  signer: EnvelopeSigner,
  handlers: CoreTransportHandlers<TPayload, TTransform>,
  options: CoreTransportOptions<TPayload, TTransform> = {},
) => {
  type Gate = (raw: unknown, expectedSender: PeerId | null) => CoreEnvelopeVerdict<TPayload>;
  type Link = CoreLink<Gate>;
  type AuthedLink = CoreAuthedLink<Gate>;

  const {
    appId = DEFAULT_APP_ID,
    roomId = DEFAULT_ROOM_ID,
    device = '',
    turn = [],
    platform,
    probe,
    validator = {},
    natTimeoutMs = NAT_TIMEOUT_MS,
    outOfRangeLinkMs = OUT_OF_RANGE_LINK_MS,
  } = options;

  const makeGate: () => Gate = validator.createEnvelopeGate ?? (() => createCoreEnvelopeGate<TPayload>());
  const limiter = (validator.createRateLimiter ?? createCoreRateLimiter)();
  const parseTransform = validator.parseTransform ?? (defaultParseTransform as (raw: unknown, peerId: PeerId) => TTransform | null);
  const isActorOn = validator.isActorOn ?? coreIsActorOn;
  const rateRuleFor = validator.rateRuleFor ?? defaultRateRuleFor;
  const chunkDistance = validator.chunkDistance ?? coreChunkDistance;

  const pool = options.pool ?? createRelayPool(config, platform);
  const links = new Map<string, Link>();
  const violationAt = new Map<string, number>();
  const pendingPeers = new Map<string, Sighting>();
  const rejected: CoreNetworkStats['rejected'] = {};
  let selfTid = '';
  let current: ChunkKey = '0_0';
  let interest: ChunkKey[] = [];
  let failedAt = -Infinity;
  let reach: Reach = 'unknown';
  let keepsOwnDevices = false;
  let watching: ChunkKey[] = [];
  let closed = false;

  const hub = createSignalingHub(
    pool,
    (tid) => {
      if (links.has(tid)) return;
      const now = Date.now();
      pendingPeers.set(tid, { first: pendingPeers.get(tid)?.first ?? now, last: now });
    },
    { appId, roomId },
  );

  const iceServers: RTCIceServerConfig[] = options.iceServers
    ? [...options.iceServers, ...turn]
    : [...config.stun.map((urls) => ({ urls })), ...turn];

  const checkReach = () => {
    probe?.(iceServers).then((result) => {
      if (result !== 'unknown') reach = result;
    }, (err: unknown) => console.warn('[net] 直连自检失败', err));
  };
  checkReach();
  const offOnline = platform?.onOnline?.(checkReach);

  const room: Room = hub.joinRoom(
    {
      appId,
      rtcConfig: { iceServers: iceServers.map((s) => ({ ...s })) },
      ...(platform?.RTCPeerConnection ? { rtcPolyfill: platform.RTCPeerConnection } : {}),
    } as Parameters<typeof hub.joinRoom>[0],
    roomId,
  );
  const reliable: MessageAction<JsonValue> = room.makeAction<JsonValue>(RELIABLE_ACTION_NAME);

  const reject = (link: Link | null, reason: keyof CoreNetworkStats['rejected']) => {
    rejected[reason] = (rejected[reason] ?? 0) + 1;
    if (!link) return;
    // Movement-speed mismatches (e.g. latency spike or fall/revive displacement) are
    // reported for diagnostics but never consume the disconnect budget.
    if (reason === 'speed') return;
    const now = Date.now();
    const lastAt = violationAt.get(link.tid);
    if (lastAt !== undefined) {
      const steps = Math.floor((now - lastAt) / VIOLATION_DECAY_MS);
      if (steps > 0) {
        link.violations = Math.max(0, link.violations - steps);
        violationAt.set(link.tid, lastAt + steps * VIOLATION_DECAY_MS);
      }
    }
    link.violations += 1;
    if (lastAt === undefined || now - (violationAt.get(link.tid) ?? now) >= VIOLATION_DECAY_MS) {
      violationAt.set(link.tid, now);
    }
    if (link.violations === MAX_VIOLATIONS) console.warn(`[net] 节点 ${link.tid} 违规过多，断开连接`);
    if (link.violations >= MAX_VIOLATIONS) link.connection?.close();
  };

  const isAuthed = (link: Link): link is AuthedLink => link.peerId !== null;
  const authed = (): AuthedLink[] => [...links.values()].filter(isAuthed);

  const sendTo = (link: Link, payload: TPayload | SignedEnvelope<TPayload>, asSigner: EnvelopeSigner = signer) => {
    const inner = 'signature' in payload ? payload.payload : payload;
    const crdt = inner as unknown as { type?: unknown; chunk?: unknown; update?: unknown };
    if (
      crdt?.type === 'crdt_update' &&
      typeof crdt.chunk === 'string' &&
      typeof crdt.update === 'string' &&
      crdt.update.length > SYNC_FRAME_THRESHOLD_BYTES
    ) {
      try {
        const frames = buildSyncFrames(crdt.chunk as ChunkKey, base64ToBytes(crdt.update));
        for (const frame of frames) {
          const frameEnv = asSigner.sign(frame as unknown as TPayload);
          reliable.send(frameEnv as unknown as JsonValue, { target: link.tid }).catch((err: unknown) => {
            if (!closed && links.has(link.tid)) console.warn('[net] 分片消息发送失败', err);
          });
        }
        return;
      } catch (err) {
        console.warn('[net] 无法拆分大 CRDT 更新，退回原始发送', err);
      }
    }
    const env = 'signature' in payload ? payload : asSigner.sign(payload);
    reliable.send(env as unknown as JsonValue, { target: link.tid }).catch((err: unknown) => {
      if (!closed && links.has(link.tid)) console.warn('[net] 可靠消息发送失败', err);
    });
  };

  const dropLink = (tid: string) => {
    const link = links.get(tid);
    if (!link) return;
    links.delete(tid);
    violationAt.delete(tid);
    pendingPeers.delete(tid);
    limiter.forget(tid);
    if (link.fast) {
      link.fast.onmessage = null;
      link.fast.close();
    }
    if (isAuthed(link)) handlers.onLinkDown(link);
  };

  const handleFast = (link: Link, data: unknown) => {
    if (!isAuthed(link)) return;
    if (typeof data !== 'string' || data.length > FAST_MAX_CHARS) return reject(link, 'transform');
    if (!limiter.allow(`${link.tid}|transform`, CORE_RATE_RULES.transform)) return reject(link, 'rate');
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch {
      return reject(link, 'transform');
    }
    const ownerPeerId = typeof (raw as { ownerPeerId?: unknown })?.ownerPeerId === 'string'
      ? (raw as { ownerPeerId: PeerId }).ownerPeerId
      : link.peerId;
    const packet = parseTransform(raw, ownerPeerId);
    const isKnownOwner = !!packet && (packet.ownerPeerId === link.peerId ? isActorOn(packet.actorId, link) : !!link.sovereignGates?.has(packet.ownerPeerId));
    if (!packet || !isKnownOwner) return reject(link, 'transform');
    link.lastSeen = Date.now();
    handlers.onTransform(packet, link);
  };

  const openFastChannel = (link: Link) => {
    if (!link.connection) return;
    const channel = link.connection.createDataChannel('fast', {
      negotiated: true,
      id: FAST_CHANNEL_ID,
      ordered: false,
      maxRetransmits: 0,
    });
    channel.onmessage = (event) => handleFast(link, event.data);
    link.fast = channel;
  };

  const handleHello = (link: Link, env: SignedEnvelope<TPayload>) => {
    const payload = env.payload as unknown as Record<string, unknown>;
    const { senderPeerId } = env;
    if (payload.type !== 'hello' || payload.from !== link.tid || payload.to !== selfTid) return reject(link, 'sender');
    const remoteVersion = typeof payload.protocolVersion === 'number' ? payload.protocolVersion : 0;
    if (remoteVersion !== PROTOCOL_VERSION) {
      handlers.onProtocolMismatch?.(link as AuthedLink, remoteVersion);
      sendHello(link);
      link.connection?.close();
      dropLink(link.tid);
      return;
    }
    const senderDevice = typeof payload.device === 'string' ? payload.device : '';
    const siblings = authed().filter((l) => l.peerId === senderPeerId && l !== link);
    const others = siblings.filter((l) => l.device !== senderDevice);
    const stales = [...siblings.filter((l) => l.device === senderDevice), ...others.slice(0, Math.max(0, others.length - MAX_DEVICES + 1))];
    stales.forEach((stale) => {
      stale.connection?.close();
      dropLink(stale.tid);
    });
    link.peerId = senderPeerId;
    link.device = senderDevice;
    link.chunk = (payload.chunk as ChunkKey) ?? '0_0';
    link.interest = Array.isArray(payload.interest) ? (payload.interest as ChunkKey[]) : [];
    link.lastSeen = Date.now();
    if (isAuthed(link) && watching.length) sendTo(link, { type: 'native_watch', chunks: watching } as unknown as TPayload);
    if (isAuthed(link)) handlers.onLinkUp(link);
  };

  const sendHello = (link: Link) =>
    sendTo(link, { type: 'hello', from: selfTid, to: link.tid, chunk: current, interest, protocolVersion: PROTOCOL_VERSION, ...(device && { device }) } as unknown as TPayload);

  const handleCitizenHello = (link: AuthedLink, raw: unknown) => {
    const candidateId = (raw as { senderPeerId?: unknown } | null)?.senderPeerId;
    if (typeof candidateId !== 'string' || candidateId === link.peerId) return reject(link, 'sender');
    link.sovereignGates ??= new Map();
    if (!link.sovereignGates.has(candidateId) && link.sovereignGates.size >= MAX_SOVEREIGN_PEERS) return reject(link, 'rate');
    const gate = link.sovereignGates.get(candidateId) ?? makeGate();
    const verdict = gate(raw, candidateId);
    if (!verdict.ok) return reject(link, verdict.reason);
    const payload = verdict.env.payload as unknown as Record<string, unknown>;
    if (payload.type !== 'citizen_hello' || payload.from !== link.tid || payload.to !== selfTid || payload.hostPeerId !== link.peerId) {
      return reject(link, 'sender');
    }
    link.sovereignGates.set(candidateId, gate);
    link.lastSeen = Date.now();
  };

  reliable.onMessage((raw, { peerId: tid }) => {
    const link = links.get(tid);
    if (!link) return;
    const envelope = raw as { senderPeerId?: unknown; payload?: { type?: string } } | null;
    const type = envelope?.payload?.type;
    if (typeof type !== 'string') return reject(link, 'shape');
    if (!limiter.allow(`${tid}|flood`, CORE_RATE_RULES.linkFlood)) return reject(link, 'rate');
    const claimed = typeof envelope?.senderPeerId === 'string' ? envelope.senderPeerId : '';
    const senderKey = isAuthed(link) && (claimed === link.peerId || link.sovereignGates?.has(claimed)) ? claimed : tid;
    const rule = rateRuleFor(type);
    if (!limiter.allow(`${tid}|${senderKey}|${rule.limit}/${rule.windowMs}`, rule)) return reject(link, 'rate');
    if (isAuthed(link) && type === 'citizen_hello') return handleCitizenHello(link, raw);
    const isSovereign = isAuthed(link) && typeof envelope?.senderPeerId === 'string' && !!link.sovereignGates?.has(envelope.senderPeerId);
    const gate = isSovereign ? link.sovereignGates!.get(envelope!.senderPeerId as PeerId)! : link.gate;
    const expected = isSovereign ? (envelope!.senderPeerId as PeerId) : link.peerId;
    const verdict = gate(raw, expected);
    if (!verdict.ok) return reject(link, verdict.reason);
    const { env } = verdict;
    if (!isAuthed(link)) return handleHello(link, env);
    link.lastSeen = Date.now();
    if (!isSovereign && env.payload.type === 'interest') {
      const p = env.payload as unknown as { chunk: ChunkKey; interest: ChunkKey[] };
      link.chunk = p.chunk;
      link.interest = p.interest;
      handlers.onInterest(link);
      return;
    }
    if (!isSovereign && env.payload.type === 'native_watch') {
      link.watching = (env.payload as unknown as { chunks: ChunkKey[] }).chunks;
      return;
    }
    if (!isSovereign && env.payload.type === 'hello') {
      const hello = env.payload as unknown as Record<string, unknown>;
      const remoteVersion = typeof hello.protocolVersion === 'number' ? hello.protocolVersion : 0;
      if (remoteVersion !== PROTOCOL_VERSION) {
        handlers.onProtocolMismatch?.(link, remoteVersion);
        sendHello(link);
        link.connection?.close();
        dropLink(link.tid);
        return;
      }
      return sendHello(link);
    }
    handlers.onEvent(env, link);
  });

  const selfReady = room.getSelf().then((self) => {
    selfTid = self.peerId;
  });

  room.onPeerJoin(({ peerId: tid }) => {
    void selfReady.then(() => {
      if (closed) return;
      const now = Date.now();
      const link: Link = {
        tid,
        peerId: null,
        device: '',
        gate: makeGate(),
        chunk: '0_0',
        interest: [],
        lastSeen: now,
        connectedAt: now,
        outOfRangeSince: null,
        violations: 0,
        fast: null,
        connection: (room.getPeers()[tid]?.connection ?? null) as unknown as RTCPeerConnectionLike | null,
      };
      links.set(tid, link);
      pendingPeers.delete(tid);
      failedAt = -Infinity;
      openFastChannel(link);
      sendHello(link);
    });
  });
  room.onPeerLeave(({ peerId: tid }) => dropLink(tid));
  room.onError((error) => {
    if (error.code === 'peer-connect-failed') failedAt = Date.now();
    else console.warn(`[net] ${error.code}: ${error.message}`);
  });
  const offPulse = hub.onPulse(handlers.onPulse);

  const housekeeping = setInterval(() => {
    const now = Date.now();
    for (const link of [...links.values()]) {
      const isHelloOverdue = !link.peerId && now - link.connectedAt > HELLO_TIMEOUT_MS;
      const isOwnDevice = keepsOwnDevices && link.peerId === signer.peerId;
      const isRental = watching.includes(link.chunk) || !!link.watching?.includes(current);
      const isInRange = !link.peerId || isOwnDevice || isRental || chunkDistance(link.chunk, current) <= 1;
      link.outOfRangeSince = isInRange ? null : (link.outOfRangeSince ?? now);
      const isExpired = link.outOfRangeSince !== null && now - link.outOfRangeSince > outOfRangeLinkMs;
      if (isHelloOverdue || isExpired) {
        link.connection?.close();
        dropLink(link.tid);
      } else if (!link.peerId) {
        sendHello(link);
      }
    }
    for (const [tid, { last }] of pendingPeers) if (now - last > SIGHTING_TTL_MS) pendingPeers.delete(tid);
  }, HOUSEKEEPING_MS);

  return {
    appId,
    roomId,
    links: authed,
    linkOf: (peerId: PeerId) => authed().find((l) => l.peerId === peerId),
    linkOfActor: (actorId: string) =>
      authed().find((l) => isActorOn(actorId, l) || [...(l.sovereignGates?.keys() ?? [])].some((pid) => actorId.startsWith(`${pid.slice(0, 24)}:`))),
    setPrivateTopic: (topic: (() => string | null) | null) => {
      keepsOwnDevices = topic !== null;
      hub.setPrivateTopic(topic ?? (() => null));
    },
    setInterest: (nextCurrent: ChunkKey, nextInterest: ChunkKey[]) => {
      current = nextCurrent;
      interest = nextInterest;
      hub.setInterest(current, interest);
      authed().forEach((link) => sendTo(link, { type: 'interest', chunk: current, interest } as unknown as TPayload));
    },
    send: sendTo,
    setWatch: (chunks: ChunkKey[]) => {
      watching = chunks.slice(0, 9);
      authed().forEach((link) => sendTo(link, { type: 'native_watch', chunks: watching } as unknown as TPayload));
    },
    sendAs: (link: Link, asSigner: EnvelopeSigner, payload: TPayload) => sendTo(link, payload, asSigner),
    announceCitizen: (asSigner: EnvelopeSigner, link: AuthedLink) =>
      sendTo(link, { type: 'citizen_hello', from: selfTid, to: link.tid, hostPeerId: signer.peerId, chunk: current } as unknown as TPayload, asSigner),
    reportViolation: reject,
    broadcast: (payload: TPayload, filter: (link: AuthedLink) => boolean = () => true, asSigner: EnvelopeSigner = signer): SignedEnvelope<TPayload> => {
      const env = asSigner.sign(payload);
      authed().filter(filter).forEach((link) => sendTo(link, env));
      return env;
    },
    sendRaw: (raw: unknown) => authed().forEach((l) => void reliable.send(raw as JsonValue, { target: l.tid })),
    sendTransform: (packet: TTransform) => {
      const data = JSON.stringify(packet);
      for (const { fast } of authed()) {
        if (fast?.readyState === 'open' && fast.bufferedAmount < FAST_BUFFER_LIMIT) fast.send(data);
      }
    },
    publishPulse: (content: string) => hub.publishPulse(content),
    stats: (): CoreNetworkStats => {
      const now = Date.now();
      const isStuck = [...pendingPeers.values()].some(({ first, last }) => last - first > natTimeoutMs) || now - failedAt < FAILURE_TTL_MS;
      return {
        relays: relayHealth(pool),
        directPeers: authed().length,
        trouble: diagnose(reach, isStuck, authed().length),
        reach,
        rejected: { ...rejected },
      };
    },
    close: async () => {
      if (closed) return;
      closed = true;
      clearInterval(housekeeping);
      offOnline?.();
      offPulse();
      for (const link of [...links.values()]) {
        if (link.fast) {
          link.fast.onmessage = null;
          link.fast.close();
        }
        link.connection?.close();
        links.delete(link.tid);
      }
      pendingPeers.clear();
      await room.leave();
      hub.close();
    },
  };
};

export type WebRtcTransport = ReturnType<typeof createWebRtcTransport>;
