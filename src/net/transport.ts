import type { JsonValue, MessageAction, Room } from '@trystero-p2p/core';
import type { EnvelopeSigner } from '../crypto/signing';
import type { ChunkKey, EphemeralTransformPacket, LinkPayload, PeerId, SignedEnvelope } from '../types/protocol';
import { APP_ID, chunkDistance, NAT_TIMEOUT_MS, OUT_OF_RANGE_LINK_MS } from '../types/world';
import { diagnose, type Reach, type Trouble } from './reach';
import type { TurnServer } from './turn';
import { createRelayPool, relayHealth, type RelayConfig, type RelayHealth } from './relays';
import { createSignalingHub } from './signaling';
import { createEnvelopeGate, createRateLimiter, isActorOn, parseTransform, RATE_RULES, type RejectReason } from './validator';

const FAST_CHANNEL_ID = 100;
const FAST_BUFFER_LIMIT = 64 * 1024;
const FAST_MAX_CHARS = 1_024;
const HELLO_TIMEOUT_MS = 10_000;
const HOUSEKEEPING_MS = 1_000;
const MAX_VIOLATIONS = 50;
const ROOM_ID = 'town';
/** 同一身份最多几台设备同时在场 */
const MAX_DEVICES = 3;
/** 单条连接上额外挂载的独立主权 AI 公民上限 */
const MAX_SOVEREIGN_PEERS = 4;
/** 打洞失败的提示保留多久；对方可能早已离开 */
const FAILURE_TTL_MS = 60_000;
/** 多久没再听到宣告，就当对方已经离开（正常每 25 秒宣告一次） */
const SIGHTING_TTL_MS = 40_000;

interface Sighting {
  first: number;
  last: number;
}

export interface Link {
  readonly tid: string; // Trystero 会话 ID
  peerId: PeerId | null; // 通过 hello 验签后才有值
  /** 同一身份的不同设备由它区分；旧版客户端为空字符串 */
  device: string;
  /** 每条连接各自防重放：同一身份的两台设备时钟不同步，序号不能混在一起比较 */
  gate: ReturnType<typeof createEnvelopeGate>;
  /** 在同一连接上已通过 citizen_hello 验签的独立主权 AI PeerId → 各自独立的防重放闸门 */
  sovereignGates?: Map<PeerId, ReturnType<typeof createEnvelopeGate>>;
  chunk: ChunkKey;
  interest: ChunkKey[];
  /** 对方出租算力时正在服务的远区块 */
  watching?: ChunkKey[];
  lastSeen: number;
  connectedAt: number;
  outOfRangeSince: number | null;
  violations: number;
  fast: RTCDataChannel | null;
  connection: RTCPeerConnection | null;
}

export type AuthedLink = Link & { peerId: PeerId };

export interface TransportHandlers {
  onLinkUp: (link: AuthedLink) => void;
  onLinkDown: (link: AuthedLink) => void;
  onInterest: (link: AuthedLink) => void;
  onTransform: (packet: EphemeralTransformPacket, link: AuthedLink) => void;
  onEvent: (env: SignedEnvelope<LinkPayload>, link: AuthedLink) => void;
  onPulse: (raw: string) => void;
}

export interface NetworkStats {
  relays: RelayHealth[];
  directPeers: number;
  /** 连不上别人的原因 */
  trouble: Trouble;
  rejected: Partial<Record<RejectReason | 'rate' | 'transform' | 'speed', number>>;
}

export interface TransportOptions {
  device?: string;
  turn?: readonly TurnServer[];
  /** 检查本机是否具备直连条件 */
  probe?: (iceServers: RTCIceServer[]) => Promise<Reach>;
}

const rateRuleFor = (type: LinkPayload['type']) => {
  if (type === 'chat') return RATE_RULES.chat;
  if (type === 'portal_jump' || type === 'portal_transit') return RATE_RULES.portal;
  if (type === 'proxy_chat_request') return RATE_RULES.proxy;
  if (type === 'gesture_beckon' || type === 'bell_broadcast' || type === 'chat_echo' || type === 'melody_play') return RATE_RULES.gesture;
  if (type === 'agent_card' || type === 'thought_trace') return RATE_RULES.meta;
  if (type.startsWith('claim_')) return RATE_RULES.claim;
  return type.startsWith('crdt_') || type === 'self_sync' ? RATE_RULES.crdt : RATE_RULES.control;
};

/**
 * P2P 传输：Trystero 负责撮合与可靠有序通道；
 * 另在同一条 RTCPeerConnection 上协商一条 `ordered:false, maxRetransmits:0` 的低延迟通道。
 */
export const createTransport = (config: RelayConfig, signer: EnvelopeSigner, handlers: TransportHandlers, { device = '', turn = [], probe }: TransportOptions = {}) => {
  const pool = createRelayPool(config);
  const links = new Map<string, Link>();
  const limiter = createRateLimiter();
  const pendingPeers = new Map<string, Sighting>(); // 已在信令层看到但尚未直连
  const rejected: NetworkStats['rejected'] = {};
  let selfTid = '';
  let current: ChunkKey = '0_0';
  let interest: ChunkKey[] = [];
  let failedAt = -Infinity;
  let reach: Reach = 'unknown';
  let keepsOwnDevices = false;

  const hub = createSignalingHub(pool, (tid) => {
    if (links.has(tid)) return;
    const now = Date.now();
    pendingPeers.set(tid, { first: pendingPeers.get(tid)?.first ?? now, last: now });
  });
  const iceServers: RTCIceServer[] = [...config.stun.map((urls) => ({ urls })), ...turn];
  const checkReach = () => {
    probe?.(iceServers).then((result) => {
      if (result !== 'unknown') reach = result;
    }, (err: unknown) => console.warn('[net] 直连自检失败', err));
  };
  checkReach();
  // 换了网络（切换 Wi-Fi、开关 VPN）后重新判断
  globalThis.addEventListener?.('online', checkReach);

  const room: Room = hub.joinRoom(
    { appId: APP_ID, rtcConfig: { iceServers } },
    ROOM_ID,
  );
  const reliable: MessageAction<JsonValue> = room.makeAction<JsonValue>('ev');
  let watching: ChunkKey[] = [];

  const reject = (link: Link | null, reason: keyof NetworkStats['rejected']) => {
    rejected[reason] = (rejected[reason] ?? 0) + 1;
    if (!link) return;
    link.violations += 1;
    if (link.violations === MAX_VIOLATIONS) console.warn(`[net] 节点 ${link.tid} 违规过多，断开连接`);
    if (link.violations >= MAX_VIOLATIONS) link.connection?.close();
  };

  const isAuthed = (link: Link): link is AuthedLink => link.peerId !== null;
  const authed = (): AuthedLink[] => [...links.values()].filter(isAuthed);

  const sendTo = (link: Link, payload: LinkPayload | SignedEnvelope<LinkPayload>, asSigner: EnvelopeSigner = signer) => {
    const env = 'signature' in payload ? payload : asSigner.sign(payload);
    reliable.send(env as unknown as JsonValue, { target: link.tid }).catch((err: unknown) => {
      if (links.has(link.tid)) console.warn('[net] 可靠消息发送失败', err);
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
    if (!limiter.allow(`${link.tid}|transform`, RATE_RULES.transform)) return reject(link, 'rate');
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch {
      return reject(link, 'transform');
    }
    const packet = parseTransform(raw, typeof (raw as { ownerPeerId?: unknown })?.ownerPeerId === 'string' ? (raw as { ownerPeerId: PeerId }).ownerPeerId : link.peerId);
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

  const handleHello = (link: Link, env: SignedEnvelope<LinkPayload>) => {
    const { payload, senderPeerId } = env;
    if (payload.type !== 'hello' || payload.from !== link.tid || payload.to !== selfTid) return reject(link, 'sender');
    const senderDevice = payload.device ?? '';
    const siblings = authed().filter((l) => l.peerId === senderPeerId && l !== link);
    const others = siblings.filter((l) => l.device !== senderDevice);
    // 同一设备的旧连接（例如刷新页面后残留）由新连接取代；另一台设备则并存，超出上限时让位给新来的
    const stales = [...siblings.filter((l) => l.device === senderDevice), ...others.slice(0, Math.max(0, others.length - MAX_DEVICES + 1))];
    stales.forEach((stale) => {
      stale.connection?.close();
      dropLink(stale.tid);
    });
    link.peerId = senderPeerId;
    link.device = senderDevice;
    link.chunk = payload.chunk;
    link.interest = payload.interest;
    link.lastSeen = Date.now();
    if (isAuthed(link) && watching.length) sendTo(link, { type: 'native_watch', chunks: watching });
    if (isAuthed(link)) handlers.onLinkUp(link);
  };

  const sendHello = (link: Link) =>
    sendTo(link, { type: 'hello', from: selfTid, to: link.tid, chunk: current, interest, ...(device && { device }) });

  const handleCitizenHello = (link: AuthedLink, raw: unknown) => {
    const candidateId = (raw as { senderPeerId?: unknown } | null)?.senderPeerId;
    if (typeof candidateId !== 'string' || candidateId === link.peerId) return reject(link, 'sender');
    link.sovereignGates ??= new Map();
    if (!link.sovereignGates.has(candidateId) && link.sovereignGates.size >= MAX_SOVEREIGN_PEERS) return reject(link, 'rate');
    const gate = link.sovereignGates.get(candidateId) ?? createEnvelopeGate();
    const verdict = gate(raw, candidateId);
    if (!verdict.ok) return reject(link, verdict.reason);
    const { payload } = verdict.env;
    if (payload.type !== 'citizen_hello' || payload.from !== link.tid || payload.to !== selfTid || payload.hostPeerId !== link.peerId) {
      return reject(link, 'sender');
    }
    link.sovereignGates.set(candidateId, gate);
    link.lastSeen = Date.now();
  };

  reliable.onMessage((raw, { peerId: tid }) => {
    const link = links.get(tid);
    if (!link) return;
    // 连接级粗粒度防洪 + 按发送者独立限频，避免主权 AI 与主机互相挤占配额
    const envelope = raw as { senderPeerId?: unknown; payload?: { type?: LinkPayload['type'] } } | null;
    const type = envelope?.payload?.type;
    if (typeof type !== 'string') return reject(link, 'shape');
    if (!limiter.allow(`${tid}|flood`, RATE_RULES.linkFlood)) return reject(link, 'rate');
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
      link.chunk = env.payload.chunk;
      link.interest = env.payload.interest;
      handlers.onInterest(link);
      return;
    }
    if (!isSovereign && env.payload.type === 'native_watch') {
      link.watching = env.payload.chunks;
      return;
    }
    // 对方仍在重发 hello，说明它漏收了我方的，补发一次
    if (!isSovereign && env.payload.type === 'hello') return sendHello(link);
    handlers.onEvent(env, link);
  });

  const selfReady = room.getSelf().then((self) => {
    selfTid = self.peerId;
  });

  room.onPeerJoin(({ peerId: tid }) => {
    void selfReady.then(() => {
      const now = Date.now();
      const link: Link = {
        tid,
        peerId: null,
        device: '',
        gate: createEnvelopeGate(),
        chunk: '0_0',
        interest: [],
        lastSeen: now,
        connectedAt: now,
        outOfRangeSince: null,
        violations: 0,
        fast: null,
        connection: room.getPeers()[tid]?.connection ?? null,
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
  hub.onPulse(handlers.onPulse);

  const housekeeping = setInterval(() => {
    const now = Date.now();
    for (const link of [...links.values()]) {
      const isHelloOverdue = !link.peerId && now - link.connectedAt > HELLO_TIMEOUT_MS;
      const isOwnDevice = keepsOwnDevices && link.peerId === signer.peerId;
      const isRental = watching.includes(link.chunk) || !!link.watching?.includes(current);
      const isInRange = !link.peerId || isOwnDevice || isRental || chunkDistance(link.chunk, current) <= 1;
      link.outOfRangeSince = isInRange ? null : (link.outOfRangeSince ?? now);
      const isExpired = link.outOfRangeSince !== null && now - link.outOfRangeSince > OUT_OF_RANGE_LINK_MS;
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
    links: authed,
    linkOf: (peerId: PeerId) => authed().find((l) => l.peerId === peerId),
    /** 托管着这个角色的那条连接（包含挂载的主权 AI 公民） */
    linkOfActor: (actorId: string) =>
      authed().find((l) => isActorOn(actorId, l) || [...(l.sovereignGates?.keys() ?? [])].some((pid) => actorId.startsWith(`${pid.slice(0, 24)}:`))),
    /** 开启后，自己的设备之间不受距离限制，始终保持连接 */
    setPrivateTopic: (topic: (() => string | null) | null) => {
      keepsOwnDevices = topic !== null;
      hub.setPrivateTopic(topic ?? (() => null));
    },
    setInterest: (nextCurrent: ChunkKey, nextInterest: ChunkKey[]) => {
      current = nextCurrent;
      interest = nextInterest;
      hub.setInterest(current, interest);
      authed().forEach((link) => sendTo(link, { type: 'interest', chunk: current, interest }));
    },
    send: sendTo,
    /** 出租算力时声明正在服务的远区块，两端据此保留连接 */
    setWatch: (chunks: ChunkKey[]) => {
      watching = chunks.slice(0, 9);
      authed().forEach((link) => sendTo(link, { type: 'native_watch', chunks: watching }));
    },
    sendAs: (link: Link, asSigner: EnvelopeSigner, payload: LinkPayload) => sendTo(link, payload, asSigner),
    announceCitizen: (asSigner: EnvelopeSigner, link: AuthedLink) =>
      sendTo(link, { type: 'citizen_hello', from: selfTid, to: link.tid, hostPeerId: signer.peerId, chunk: current }, asSigner),
    reportViolation: reject,
    /** 只签名一次再群发 */
    broadcast: (payload: LinkPayload, filter: (link: AuthedLink) => boolean = () => true, asSigner: EnvelopeSigner = signer): SignedEnvelope<LinkPayload> => {
      const env = asSigner.sign(payload);
      authed().filter(filter).forEach((link) => sendTo(link, env));
      return env;
    },
    /** 允许发送未签名/篡改的原始数据，仅供调试面板与验收测试验证接收端防护 */
    sendRaw: (raw: unknown) => authed().forEach((l) => void reliable.send(raw as JsonValue, { target: l.tid })),
    sendTransform: (packet: EphemeralTransformPacket) => {
      const data = JSON.stringify(packet);
      for (const { fast } of authed()) {
        if (fast?.readyState === 'open' && fast.bufferedAmount < FAST_BUFFER_LIMIT) fast.send(data);
      }
    },
    publishPulse: (content: string) => hub.publishPulse(content),
    stats: (): NetworkStats => {
      const now = Date.now();
      // 隔了一段时间仍在宣告，说明人还在却连不上；只听到过一次的多半已经离开
      const isStuck = [...pendingPeers.values()].some(({ first, last }) => last - first > NAT_TIMEOUT_MS) || now - failedAt < FAILURE_TTL_MS;
      return {
        relays: relayHealth(pool),
        directPeers: authed().length,
        trouble: diagnose(reach, isStuck, authed().length),
        rejected: { ...rejected },
      };
    },
    close: async () => {
      clearInterval(housekeeping);
      globalThis.removeEventListener?.('online', checkReach);
      await room.leave();
      hub.close();
    },
  };
};

export type Transport = ReturnType<typeof createTransport>;
