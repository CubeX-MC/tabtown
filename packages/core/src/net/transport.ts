import type { JsonValue, MessageAction, Room } from '@trystero-p2p/core';
import type { ChunkKey, PeerId, SignedEnvelope, Vec3 } from '../adapters/index.js';
import type { EnvelopeSigner } from '../index.js';
import { verifyEnvelope } from '../index.js';
import { isPeerId } from '../protocol/agentCard.js';
import { diagnose, type Reach, type Trouble } from './reach.js';
import { createRelayPool, DEFAULT_APP_ID, DEFAULT_ROOM_ID, relayHealth, type RelayConfig, type RelayHealth, type TurnServer } from './relays.js';
import type { RelayClient } from './relaySocket.js';
import { createSignalingHub } from './signaling.js';
import type { RTCDataChannelLike, RTCIceServerConfig, RTCPeerConnectionLike, TransportPlatformAdapter } from './types.js';

export const FAST_CHANNEL_ID = 100;
export const FAST_BUFFER_LIMIT = 64 * 1024;
export const FAST_MAX_CHARS = 1_024;
export const RELIABLE_ACTION_NAME = 'ev';
export const NAT_TIMEOUT_MS = 10_000;
export const OUT_OF_RANGE_LINK_MS = 15_000;

const HELLO_TIMEOUT_MS = 10_000;
const HOUSEKEEPING_MS = 1_000;
const MAX_VIOLATIONS = 50;
const MAX_DEVICES = 3;
const MAX_SOVEREIGN_PEERS = 4;
const FAILURE_TTL_MS = 60_000;
const SIGHTING_TTL_MS = 40_000;
const MAX_CLOCK_SKEW_MS = 10 * 60_000;
const REPLAY_WINDOW = 1024;
const SIGNATURE_RE = /^[0-9a-f]{128}$/;

export interface RateRule {
  limit: number;
  windowMs: number;
}

export const CORE_RATE_RULES = {
  chat: { limit: 5, windowMs: 10_000 },
  crdt: { limit: 150, windowMs: 10_000 },
  control: { limit: 120, windowMs: 10_000 },
  transform: { limit: 600, windowMs: 5_000 },
  portal: { limit: 3, windowMs: 15_000 },
  proxy: { limit: 8, windowMs: 30_000 },
  gesture: { limit: 12, windowMs: 10_000 },
  claim: { limit: 12, windowMs: 30_000 },
  meta: { limit: 20, windowMs: 10_000 },
  linkFlood: { limit: 400, windowMs: 10_000 },
} as const satisfies Record<string, RateRule>;

export type CoreRejectReason = 'shape' | 'sender' | 'clock' | 'replay' | 'signature' | 'payload';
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

const defaultIsEnvelopeShape = (value: unknown): value is SignedEnvelope<CoreLinkPayload> => {
  if (!value || typeof value !== 'object') return false;
  const env = value as Partial<SignedEnvelope<unknown>>;
  return (
    isPeerId(env.senderPeerId) &&
    Number.isSafeInteger(env.seq) &&
    Number.isSafeInteger(env.timestamp) &&
    typeof env.signature === 'string' &&
    SIGNATURE_RE.test(env.signature) &&
    typeof env.payload === 'object' &&
    env.payload !== null
  );
};

export const createCoreEnvelopeGate = <TPayload extends CoreLinkPayload = CoreLinkPayload>(
  now: () => number = Date.now,
) => {
  const seen = new Map<PeerId, number[]>();
  return (raw: unknown, expectedSender: PeerId | null): CoreEnvelopeVerdict<TPayload> => {
    if (!defaultIsEnvelopeShape(raw)) return { ok: false, reason: 'shape' };
    if (expectedSender && raw.senderPeerId !== expectedSender) return { ok: false, reason: 'sender' };
    if (Math.abs(now() - raw.timestamp) > MAX_CLOCK_SKEW_MS) return { ok: false, reason: 'clock' };
    const history = seen.get(raw.senderPeerId) ?? [];
    const isBelowWindow = history.length >= REPLAY_WINDOW && raw.seq < Math.min(...history);
    if (isBelowWindow || history.includes(raw.seq)) return { ok: false, reason: 'replay' };
    if (typeof (raw.payload as { type?: unknown }).type !== 'string') return { ok: false, reason: 'payload' };
    if (!verifyEnvelope(raw)) return { ok: false, reason: 'signature' };
    seen.set(raw.senderPeerId, [...history, raw.seq].slice(-REPLAY_WINDOW));
    return { ok: true, env: raw as SignedEnvelope<TPayload> };
  };
};

const defaultParseTransform = (raw: unknown, peerId: PeerId): CoreTransformPacket | null => {
  const p = raw as Partial<CoreTransformPacket> | null;
  if (
    !p || p.type !== 'transform' || p.ownerPeerId !== peerId ||
    typeof p.actorId !== 'string' || !p.actorId.startsWith(`${peerId.slice(0, 24)}:`) ||
    (p.heldArtifactId !== undefined && (typeof p.heldArtifactId !== 'string' || p.heldArtifactId.length > 64)) ||
    typeof p.kind !== 'string' || typeof p.anim !== 'string' ||
    typeof p.displayName !== 'string' || p.displayName.length < 1 || p.displayName.length > 20 ||
    !Number.isSafeInteger(p.avatarSeed) ||
    !p.pos || typeof p.pos.x !== 'number' || !Number.isFinite(p.pos.x) ||
    typeof p.pos.y !== 'number' || !Number.isFinite(p.pos.y) ||
    typeof p.pos.z !== 'number' || !Number.isFinite(p.pos.z) ||
    typeof p.rotY !== 'number' || !Number.isFinite(p.rotY) ||
    typeof p.ts !== 'number' || !Number.isFinite(p.ts)
  ) {
    return null;
  }
  return p as CoreTransformPacket;
};

export const defaultRateRuleFor = (type: string): RateRule => {
  if (type === 'chat') return CORE_RATE_RULES.chat;
  if (type === 'portal_jump' || type === 'portal_transit') return CORE_RATE_RULES.portal;
  if (type === 'proxy_chat_request') return CORE_RATE_RULES.proxy;
  if (type === 'gesture_beckon' || type === 'bell_broadcast' || type === 'chat_echo' || type === 'melody_play') return CORE_RATE_RULES.gesture;
  if (type === 'agent_card' || type === 'thought_trace') return CORE_RATE_RULES.meta;
  if (type.startsWith('claim_')) return CORE_RATE_RULES.claim;
  return type.startsWith('crdt_') || type === 'self_sync' ? CORE_RATE_RULES.crdt : CORE_RATE_RULES.control;
};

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
    link.violations += 1;
    if (link.violations === MAX_VIOLATIONS) console.warn(`[net] 节点 ${link.tid} 违规过多，断开连接`);
    if (link.violations >= MAX_VIOLATIONS) link.connection?.close();
  };

  const isAuthed = (link: Link): link is AuthedLink => link.peerId !== null;
  const authed = (): AuthedLink[] => [...links.values()].filter(isAuthed);

  const sendTo = (link: Link, payload: TPayload | SignedEnvelope<TPayload>, asSigner: EnvelopeSigner = signer) => {
    const env = 'signature' in payload ? payload : asSigner.sign(payload);
    reliable.send(env as unknown as JsonValue, { target: link.tid }).catch((err: unknown) => {
      if (!closed && links.has(link.tid)) console.warn('[net] 可靠消息发送失败', err);
    });
  };

  const dropLink = (tid: string) => {
    const link = links.get(tid);
    if (!link) return;
    links.delete(tid);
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
    sendTo(link, { type: 'hello', from: selfTid, to: link.tid, chunk: current, interest, ...(device && { device }) } as unknown as TPayload);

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
    if (!isSovereign && env.payload.type === 'hello') return sendHello(link);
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
