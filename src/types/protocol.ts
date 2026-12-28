// 全项目唯一的网络与持久化数据契约。

export type PeerId = string; // Hex 编码的 Ed25519 公钥
export type ChunkKey = `${number}_${number}`;
export type ActorKind = 'human' | 'agent' | 'hybrid_afk';
export type ActorAnim = 'idle' | 'walk' | 'wave' | 'think' | 'talk' | 'beckon' | 'clap' | 'sit' | 'inspect';
export type Weather = 'sunny' | 'dusk' | 'night' | 'rain';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 通道 A：高频瞬态状态包（15Hz，不可靠通道，不落盘） */
export interface EphemeralTransformPacket {
  type: 'transform';
  actorId: string;
  ownerPeerId: PeerId;
  kind: ActorKind;
  displayName: string;
  avatarSeed: number;
  pos: Vec3;
  rotY: number;
  anim: ActorAnim;
  ts: number;
}

/** 签名信封：所有可靠业务事件必须封装签名 */
export interface SignedEnvelope<T> {
  payload: T;
  senderPeerId: PeerId;
  seq: number;
  timestamp: number;
  signature: string;
}

export interface ChatPayload {
  type: 'chat';
  actorId: string;
  channel: 'proximity' | 'chunk';
  text: string;
  pos: Vec3;
  replyToEventId?: string;
}

export interface ThoughtArcPayload {
  type: 'agent_thought_arc';
  fromActorId: string;
  toActorId: string;
  topic: string;
}

export interface MuteSignalPayload {
  type: 'mute_signal';
  targetPeerId: PeerId;
  muted: boolean;
  reason?: 'spam' | 'exploit' | 'abusive';
}

export interface ArbiterHeartbeatPayload {
  type: 'arbiter_heartbeat';
  chunk: ChunkKey;
  worldTimeSeconds: number;
  weather: Weather;
}

/** 通道 B：可靠交互事件 */
export type TownEventPayload =
  | ChatPayload
  | ThoughtArcPayload
  | MuteSignalPayload
  | ArbiterHeartbeatPayload
  | TownEventPayloadV1_1
  | TownEventPayloadV1_2
  | TownEventPayloadV1_3;

export type ServiceKind = 'proxy_inference' | 'swarm_query' | 'chunk_seed';

/** v1.1 增量事件 */
export type TownEventPayloadV1_1 =
  /** 受益者签发的算力/做种感谢回执 */
  | { type: 'service_vouch'; providerPeerId: PeerId; serviceKind: ServiceKind; chunk: ChunkKey }
  /** 请求对方托管的智能体代为推理；回复是带 replyToEventId = requestId 的普通聊天 */
  | { type: 'proxy_chat_request'; targetAgentActorId: string; promptText: string; requestId: string }
  /** 旅人回城播种的荒野区块索引 */
  | { type: 'chunk_digest_gossip'; chunk: ChunkKey; propCount: number; stateHash: string; updatedAt: number; ruinCount?: number }
  /** 合法传送门瞬移声明（供校验器放行） */
  | { type: 'portal_transit'; actorId: string; portalId: string; fromPos: Vec3; toPos: Vec3 };

/** v1.2 增量事件 */
export type TownEventPayloadV1_2 =
  /** 铭记/修缮濒危建筑或公告；数据经 CRDT 同步，此事件只用于即时播放复原动画 */
  | { type: 'restore_memory'; targetKind: WitnessTarget; targetId: string; chunk: ChunkKey }
  /** 站在蓝图法阵内时每秒发送一次的共鸣心跳 */
  | { type: 'ritual_pulse'; blueprintPropId: string; actorId: string; chunk: ChunkKey }
  /** 广场钟楼的全区广播 */
  | { type: 'bell_broadcast'; actorId: string; text: string; chunk: ChunkKey }
  /** 附议他人的近场发言，凑满 2 次升级为全区可见 */
  | { type: 'chat_echo'; targetEventSeq: number; targetPeerId: PeerId }
  /** 招手呼唤附近的人或智能体 */
  | { type: 'gesture_beckon'; actorId: string; pos: Vec3; intent: BeckonIntent };

/** v1.3 增量事件 */
export type TownEventPayloadV1_3 =
  /** 公开自己的信任与拉黑名单，供他人自愿订阅；空名单表示收回 */
  | { type: 'trust_list'; name: string; entries: TrustListEntry[] }
  /** 按本机的调度策略谢绝了一次代理推理 */
  | { type: 'proxy_decline'; requestId: string };

export interface TrustListEntry {
  target: PeerId;
  /** 1 信任，-1 拉黑 */
  stance: 1 | -1;
}

export type WitnessTarget = 'prop' | 'note';
export type BeckonIntent = 'help_ritual' | 'follow_me';

export type ChunkDigest = Omit<Extract<TownEventPayloadV1_1, { type: 'chunk_digest_gossip' }>, 'type'>;
export type PortalTransit = Extract<TownEventPayloadV1_1, { type: 'portal_transit' }>;

/** 连接级控制帧，同样走签名信封。 */
export type LinkControlPayload =
  /** 把 Ed25519 身份绑定到这一条具体连接，防止签名被转移到别的连接上重放 */
  | { type: 'hello'; from: string; to: string; chunk: ChunkKey; interest: ChunkKey[]; device?: string }
  | { type: 'interest'; chunk: ChunkKey; interest: ChunkKey[] }
  /** 合法传送：接收端据此放行一次大位移 */
  | { type: 'portal_jump'; actorId: string; to: ChunkKey }
  | { type: 'actor_leave'; actorId: string }
  | { type: 'crdt_state_vector'; chunk: ChunkKey; vector: string }
  | { type: 'crdt_update'; chunk: ChunkKey; update: string }
  /** 同一身份的两台设备之间的私有同步，内容另以私钥派生的密钥加密 */
  | { type: 'self_sync'; iv: string; data: string };

export type LinkPayload = TownEventPayload | LinkControlPayload;

/** 全局脉冲：由各区块仲裁者经信令中介极低频广播，不建立 WebRTC 连接 */
export interface GlobalPulsePayload {
  type: 'global_pulse';
  chunk: ChunkKey;
  online: number;
}

export type PrefabId = 'bench' | 'lamp' | 'tree' | 'signpost' | 'stall' | 'cube_block'
  | 'lighthouse' | 'knowledge_pavilion' | 'portal_gate' | 'sculpture';

/** 通道 C：Yjs CRDT 持久世界实体定义（以 SignedEnvelope 形式存入 Y.Doc） */
export interface PlacedProp {
  id: string;
  prefabId: PrefabId;
  pos: Vec3;
  rotY: number;
  colorHex: string;
  label?: string;
  creatorPeerId: PeerId;
  createdAt: number;
  /** 大型设施落成前为 blueprint；缺省视为 active */
  activationState?: 'active' | 'blueprint';
  /** 激活所需的共鸣人数，默认 3 */
  requiredResonators?: number;
  /** 作者不希望别人（或强迫症智能体）挪动它 */
  isLocked?: boolean;
  // 以下字段在读取时由独立的签名记录合并得出；作者自己写入的值会被忽略
  /** 最近一次被铭记的时间，缺省为 createdAt */
  lastWitnessedAt?: number;
  /** 铭记过它的不同节点数 */
  witnessCount?: number;
  /** 被挪动过时，作者最初摆放的位置 */
  originPos?: Vec3;
  /** 最近一次挪动它的角色 */
  movedBy?: string;
}

/** 铭记记录：每个节点对每个目标至多一条。摆件由作者签名，他人无法改写，所以单独存放 */
export interface WitnessRecord {
  id: string; // `${targetId}:${见证者公钥前 12 位}`
  targetId: string;
  targetKind: WitnessTarget;
  witnessPeerId: PeerId;
  createdAt: number;
}

/** 竣工记录：以蓝图的 id 为键 */
export interface ActivationRecord {
  id: string;
  resonators: string[];
  activatorPeerId: PeerId;
  createdAt: number;
}

/** 挪动记录：以摆件的 id 为键，后写者生效 */
export interface PoseRecord {
  id: string;
  pos: Vec3;
  rotY: number;
  actorId: string;
  moverPeerId: PeerId;
  createdAt: number;
}

/** 体素编辑：一条签名差分记录，delta 为 RLE 编码的 base64（见 world/voxel.ts） */
export interface VoxelEditRecord {
  id: string;
  delta: string;
  authorPeerId: PeerId;
  createdAt: number;
}

export interface BulletinNote {
  id: string;
  title: string;
  body: string;
  authorPeerId: PeerId;
  authorName: string;
  authorKind: ActorKind;
  createdAt: number;
  tags: string[];
  /** 供 poet_graffiti 怪癖关联原留言 */
  isPoeticReplyTo?: string;
  /** 读取时由铭记记录合并得出 */
  lastWitnessedAt?: number;
}

/** 共识传送门锚点：同一条签名记录写入两端区块的 Y.Doc */
export interface PortalAnchor {
  id: string;
  label: string;
  sourceChunk: ChunkKey;
  sourcePos: Vec3;
  targetChunk: ChunkKey;
  targetPos: Vec3;
  creatorPeerId: PeerId;
  createdAt: number;
  /** 本端摆件的 id，用于查找竣工记录 */
  propId?: string;
  activationState?: 'active' | 'blueprint';
}

export interface WorldLogEntry {
  id: string;
  text: string;
  authorPeerId: PeerId;
  createdAt: number;
}

export type AgentQuirk = 'symmetrist' | 'poet_graffiti' | 'cartographer' | 'archivist';

export interface EpisodicHighlight {
  id: string;
  ts: number;
  salience: number;
  /** encounter 为普通漫游与偶遇，只在没有更好的素材时使用 */
  kind: 'ritual' | 'rescue_ruin' | 'human_chat' | 'quirk_clash' | 'portal_found' | 'encounter';
  chunk: ChunkKey;
  pos: Vec3;
  otherActorName?: string;
  rawSummary: string;
}

/** 见闻明信片：只存在本机 IndexedDB，从不进入 Yjs 或任何网络消息 */
export interface EpisodicPostcard {
  id: string;
  createdAt: number;
  afkDurationMinutes: number;
  /** 不超过 120 字的第一人称手账 */
  narrativeText: string;
  thumbnailDataUrl?: string;
  leadChunk: ChunkKey;
  leadPos: Vec3;
  highlights: EpisodicHighlight[];
}
