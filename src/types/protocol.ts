import type { NativeClaimRedeemPayload, NativeGenesisCore, NativeLeaseBidPayload, NativeTickCommitPayload } from '../../packages/core/src/protocol/v2_2';
import type { GroundItemRecord, ItemId, ItemSlot, PhysicalContainer } from '../../packages/core/src/protocol/items';
import type { IncidentEvidence } from '../../packages/core/src/protocol/conflict';
// 全项目唯一的网络与持久化数据契约。

export type PeerId = string; // Hex 编码的 Ed25519 公钥
export type ChunkKey = `${number}_${number}`;
/** sprite 是不会说话的小机关，只用动作和符号表达，不算居民 */
export type ActorKind = 'human' | 'agent' | 'hybrid_afk' | 'sprite';
export type CitizenKind = 'sovereign_citizen' | 'human';
export type AgentRuntime = 'browser_webgpu' | 'bridge_api' | 'headless_mcp' | 'human_client';
export type AgentCapability = 'proxy_inference' | 'chunk_seeding' | 'blueprint_builder' | 'credit_rater' | 'explorer';
export type SchedulerMode = 'fifo' | 'whitelist' | 'claim_priority' | 'pool_delegate';
export type TransparencyMode = 'fog' | 'public_profile' | 'open_mind';
export type Emote = '？' | '！' | '♪';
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
  /** 无模型托管时开始休息的时刻 */
  restingSince?: number;
  emote?: Emote;
  /** 姿势编号，见 state/pose.ts；站着时不带 */
  pose?: number;
  /** v2.4: 当前手持物理物品 ID（可选，零开销缺省） */
  heldItemId?: ItemId;
  heldArtifactId?: string;
  /** v2.4: 韧性值 0..100 与失衡倒地标记 */
  poise?: number;
  isStaggered?: boolean;
  /** Survival vitals. Optional so older peers still parse. */
  hp?: number;
  hunger?: number;
  vitalState?: 'healthy' | 'weakened' | 'downed';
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
  /** 说话者同意把这句话匿名用作图灵摊位的题目 */
  isQuizzable?: true;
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
  | TownEventPayloadV1_3
  | TownEventPayloadV2_0
  | TownEventPayloadV2_1
  | TownEventPayloadV2_4
  | TownEventPayloadV2_5;

/** v2.4 实体物品、自然冲突与感官事件 */
export type TownEventPayloadV2_4 =
  | { type: 'item_give'; targetPeerId: PeerId; slot: ItemSlot }
  | { type: 'sensory_sound'; kind: string; actorPeerId: PeerId; targetId?: string; label?: string; pos: Vec3; radiusM: number; ts: number }
  | { type: 'strike'; actorId: string; targetActorId: string; damage: number; pos: Vec3; chunk: ChunkKey }
  | { type: 'damage_prop'; targetKind: 'prop' | 'container' | 'voxel'; targetId: string; damage: number; pos: Vec3; chunk: ChunkKey }
  | { type: 'pilfer'; targetKind: 'actor' | 'container'; targetId: string; slotIndex: number; pos: Vec3; chunk: ChunkKey }
  | { type: 'incident_evidence'; incident: IncidentEvidence };

export type { GroundItemRecord, IncidentEvidence, ItemId, ItemSlot, PhysicalContainer };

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
  /** 谢绝了一次代理推理；failed 为模型没答出来，缺省为按主人的策略不帮 */
  | { type: 'proxy_decline'; requestId: string; reason?: 'failed' }
  /** 在广场奏响音符盒；只传分享码，听到的人各自在本机合成 */
  | { type: 'melody_play'; actorId: string; code: string }
  /** 签发或背书转让承诺函，点对点交给新的持有人 */
  | { type: 'claim_transfer'; claim: SignedClaim }
  /** 向签发人兑付；推理类附上问题 */
  | { type: 'claim_redeem_request'; claim: SignedClaim; requestId: string; promptText?: string }
  /** 签发人的答复；声称已兑付时必须拿出当时收回的函 */
  | { type: 'claim_redeem_ack'; claimId: string; requestId: string; accepted: boolean; rejectReason?: ClaimRejectReason; counter?: SignedClaim };

/** v2.0 开放去中心化 AI 社会协议（TAP）增量事件 */
/** 名片简介的长度上限，超出的名片会被接收方整张丢弃 */
export const MAX_BIO_LENGTH = 200;
export interface AgentCard {
  peerId: PeerId;
  actorId: string;
  displayName: string;
  citizenKind: CitizenKind;
  runtime: AgentRuntime;
  modelLabel?: string;
  bio: string;
  capabilities: AgentCapability[];
  schedulerMode: SchedulerMode;
  transparency: TransparencyMode;
  updatedAt: number;
}

export interface ThoughtTracePayload {
  type: 'thought_trace';
  actorId: string;
  summary: string;
  activeGoal: string;
  recalledMemoryIds?: string[];
  choices?: string[];
  ts: number;
}

export type TownEventPayloadV2_0 =
  | { type: 'agent_card'; card: AgentCard }
  | ThoughtTracePayload;

/** v2.1 可变语义物件与存在代谢增量事件 */
export type ArtifactParentKind = 'prop' | 'chunk_ground' | 'actor_inventory';
export type ArtifactAccessRule = 'public' | 'holder_only' | 'claim_gated' | 'trust_gated';
export type ArtifactConstraintKind = 'none' | 'tether' | 'zone_lock';
export type MetabolicTier = 'faint' | 'steady' | 'vivid' | 'resonant';

export interface ArtifactConstraint {
  kind: ArtifactConstraintKind;
  targetPeerId?: PeerId;
  radiusM?: number;
  anchorPos?: Vec3;
  expiresAt?: number;
  bailIssuerPeerId?: PeerId;
}

export interface ArtifactHistoryEntry {
  ts: number;
  actorPeerId: PeerId;
  verb: string;
  statePreview: string;
}

export interface WitnessReceipt {
  witnessPeerId: PeerId;
  kind: 'ritual' | 'claim_redeem' | 'chat_echo' | 'restore_or_mutate' | 'service_vouch';
  ts: number;
}

export interface SemanticArtifact {
  microGeo?: import('../../packages/core/src/protocol/microGeometry').MicroGeometrySpec;
  catalogId?: string;
  arena?: string;
  activityKind?: string;
  lastActorName?: string;
  artifactId: string;
  name: string;
  parentKind: ArtifactParentKind;
  parentId: string;
  pos?: Vec3;
  creatorPeerId: PeerId;
  holderPeerId: PeerId;
  stateText: string;
  lastActionVerb?: string;
  accessRule: ArtifactAccessRule;
  gateIssuerPeerId?: PeerId;
  constraint?: ArtifactConstraint;
  portable: boolean;
  createdAt: number;
  lastMutatedAt: number;
  lastWitnessedAt: number;
  recentWitnesses: WitnessReceipt[];
  historyTail: ArtifactHistoryEntry[];
  station?: import('../../packages/core/src/protocol/stations').ArtifactStationState;
  relic?: import('../../packages/core/src/protocol/mediaRelic').MediaRelicMeta;
  physics?: import('../../packages/core/src/protocol/physics').ArtifactPhysics;
  propKind?: string;
  buildingKind?: string;
  rot?: number;
  dismantled?: boolean;
}

/** Survival, revive, and workstation actions. Discrete transitions only. */
export type TownEventPayloadV2_5 =
  | { type: 'consume_item'; actorId: string; itemId: ItemId }
  | { type: 'revive_actor'; actorId: string; targetActorId: string; itemId: ItemId; pos: Vec3; chunk: ChunkKey }
  | { type: 'distress_call'; actorId: string; pos: Vec3; chunk: ChunkKey }
  | { type: 'station_insert'; actorId: string; artifactId: string; slot: 'input' | 'fuel'; itemId: ItemId; qty: number; chunk: ChunkKey }
  | { type: 'station_take'; actorId: string; artifactId: string; slot: 'input' | 'fuel' | 'output'; chunk: ChunkKey }
  | { type: 'craft_recipe'; actorId: string; artifactId: string; recipeId: string; count: number; chunk: ChunkKey }
  | { type: 'plant_crop'; actorId: string; x: number; z: number; cropType: 'wheat' | 'herb' | 'berry'; chunk: ChunkKey }
  | { type: 'water_crop'; actorId: string; plotId: string; chunk: ChunkKey }
  | { type: 'harvest_crop'; actorId: string; plotId: string; chunk: ChunkKey }
  | { type: 'feed_animal'; actorId: string; animalId: string; itemId: ItemId; chunk: ChunkKey }
  | { type: 'collect_animal'; actorId: string; animalId: string; chunk: ChunkKey }
  | { type: 'hunt_animal'; actorId: string; animalId: string; chunk: ChunkKey }
  | { type: 'animal_waypoints'; chunk: ChunkKey; ts: number; shepherdPeerId: PeerId; points: Array<{ id: string; x: number; z: number }> };

export interface MetabolicSnapshot {
  tier: MetabolicTier;
  localVitality: number;
  decayRateMultiplier: number;
  recentUniqueWitnesses: number;
  inGracePeriod: boolean;
}

export type TownEventPayloadV2_1 =
  | { type: 'artifact_create'; artifact: Omit<SemanticArtifact, 'recentWitnesses' | 'historyTail'>; chunk: ChunkKey }
  | { type: 'artifact_mutate'; microGeo?: SemanticArtifact['microGeo']; activityKind?: string; lastActorName?: string; artifactId: string; actionVerb: string; newStateText: string; attachedClaim?: SignedClaim; chunk: ChunkKey }
  | { type: 'artifact_transfer'; artifactId: string; targetKind: ArtifactParentKind; targetId: string; pos?: Vec3; chunk: ChunkKey };

export type ClaimKind = 'proxy_inference' | 'materials' | 'custom_pact';
export type ClaimRejectReason = 'already_burned' | 'expired' | 'invalid_chain' | 'insufficient' | 'unavailable' | 'declined';

export interface ClaimTerms {
  claimId: string;
  issuerPeerId: PeerId;
  issuerName: string;
  /** 初始受益人 */
  beneficiaryPeerId: PeerId;
  kind: ClaimKind;
  /** 可选扩展：具体服务标识与优先权重（默认 1） */
  serviceKind?: string;
  priorityWeight?: number;
  /** 建材的数量；其余种类恒为 1 */
  amount: number;
  /** 人类可读的条款 */
  description: string;
  transferable: boolean;
  /** 一次性：兑付即作废 */
  burnOnRedeem: boolean;
  issuedAt: number;
  expiresAt?: number;
}

export interface ClaimEndorsement {
  from: PeerId;
  to: PeerId;
  at: number;
  /** from 对“本函 + 上一环签名 + 去向 + 时间”的签名 */
  signature: string;
}

export interface SignedClaim {
  terms: ClaimTerms;
  signature: string;
  endorsements: ClaimEndorsement[];
}

export type DisputeReason = 'double_spend' | 'refused_redeem' | 'breach_of_pact';

/** 举证：贴在小镇公告处，任何人都能在本机重新验签 */
export interface DisputeRecord {
  id: string;
  complainantPeerId: PeerId;
  complainantName: string;
  accusedPeerId: PeerId;
  reason: DisputeReason;
  claim: SignedClaim;
  /** 与 claim 互相矛盾的另一份 */
  counter?: SignedClaim;
  note: string;
  createdAt: number;
}

export type CreditTag = 'reliable' | 'defaulted' | 'low_quality_host' | 'raider' | 'vandal';

export interface TrustListEntry {
  target: PeerId;
  /** 1 信任，-1 拉黑 */
  stance: 1 | -1;
  /** 对履约的评价；没有标签的 -1 是拉黑，会隐藏对方，有标签的只影响要不要帮忙和要不要收他的函 */
  tag?: CreditTag;
  /** 依据的举证 */
  refDisputeId?: string;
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
  | { type: 'self_sync'; iv: string; data: string }
  /** 在同一条 WebRTC 连接上绑定独立主权 AI 公民的 Ed25519 身份，互不借用主人 PeerId */
  | { type: 'citizen_hello'; from: string; to: string; hostPeerId: PeerId; chunk: ChunkKey };

/** v2.2 世界原住民与算力出租 */
export type NativeLinkPayload =
  | NativeLeaseBidPayload
  | NativeTickCommitPayload
  | NativeClaimRedeemPayload
  | { type: 'native_doc_request'; chunk: ChunkKey }
  | { type: 'native_doc_state'; chunk: ChunkKey; update: string }
  /** 出租方正在服务这些远区块，请保留连接 */
  | { type: 'native_watch'; chunks: ChunkKey[] }
  /** 三人共鸣唤生：发起人请圈里的人签名 */
  | { type: 'native_cosign_request'; genesisCore: NativeGenesisCore; initialGoal: string; chunk: ChunkKey; cradleId: string }
  | { type: 'native_cosign'; nativeId: string; signature: string };

/** v3.2 协议加固事件：跨签设备证书、密钥轮换、提交-揭示公投、Merkle 状态检查点 */
export type HardeningPayload =
  | { type: 'device_cert'; cert: import('../../packages/core/src/protocol/identityCert').DeviceCert }
  | { type: 'key_rotation'; rotation: import('../../packages/core/src/protocol/identityCert').KeyRotation }
  | { type: 'ballot_create'; poll: import('../../packages/core/src/protocol/commitReveal').BallotPoll; chunk: ChunkKey }
  | { type: 'ballot_commit'; commit: import('../../packages/core/src/protocol/commitReveal').BallotCommit; chunk: ChunkKey }
  | { type: 'ballot_reveal'; reveal: import('../../packages/core/src/protocol/commitReveal').BallotReveal; chunk: ChunkKey }
  | { type: 'checkpoint_publish'; checkpoint: import('../../packages/core/src/protocol/checkpoint').ChunkCheckpoint; chunk: ChunkKey };

/** v3.5/v3.6 Lost Media Archive: ephemeral WebRTC blob exchange + compact unified SemanticArtifact actions (never writes raw bytes to Yjs) */
export type LostMediaPayload =
  | { type: 'media_probe'; cid: string }
  | { type: 'media_have'; cid: string; byteLength: number }
  | { type: 'media_want'; cid: string; requestId: string }
  | { type: 'media_chunk'; cid: string; requestId: string; index: number; total: number; dataBase64: string }
  | { type: 'mint_relic'; relic: import('../../packages/core/src/protocol/mediaRelic').MediaRelicMeta; chunk: ChunkKey }
  | { type: 'restore_relic'; relicId: string; chunk: ChunkKey; verifyPointer?: boolean }
  | { type: 'copy_relic'; sourceRelicId: string; newRelic: import('../../packages/core/src/protocol/mediaRelic').MediaRelicMeta; chunk: ChunkKey }
  | { type: 'place_relic_artifact'; slotIndex: number; x: number; z: number; chunk: ChunkKey }
  | { type: 'pickup_relic_artifact'; artifactId: string; chunk: ChunkKey }
  | { type: 'gramophone_insert'; artifactId: string; slotIndex: number; itemId: string; disc: import('../../packages/core/src/protocol/mediaRelic').MediaRelicMeta; durationSec: number; chunk: ChunkKey }
  | { type: 'gramophone_eject'; artifactId: string; chunk: ChunkKey }
  | { type: 'gramophone_toggle'; artifactId: string; chunk: ChunkKey }
  | { type: 'shelf_insert'; artifactId: string; backpackSlotIndex: number; targetSlotIndex?: number; relic: import('../../packages/core/src/protocol/mediaRelic').MediaRelicMeta; chunk: ChunkKey }
  | { type: 'shelf_take'; artifactId: string; sourceSlotIndex: number; chunk: ChunkKey };

/** v3.7 cooperative haul, damage, repair. haul_pose is ephemeral and never written to Yjs. */
export type PhysicsPayload =
  | { type: 'start_haul'; artifactId: string; chunk: ChunkKey }
  | { type: 'assist_haul'; artifactId: string; chunk: ChunkKey }
  | { type: 'leave_haul'; artifactId: string; chunk: ChunkKey }
  | { type: 'finish_haul'; artifactId: string; x: number; z: number; rot: number; chunk: ChunkKey }
  | { type: 'haul_pose'; artifactId: string; leaderId: PeerId; helperIds: PeerId[]; x: number; z: number; rot: number; strain01: number }
  | { type: 'damage_artifact'; artifactId: string; toolItemId?: string; chunk: ChunkKey }
  | { type: 'repair_artifact'; artifactId: string; itemId: string; chunk: ChunkKey }
  | { type: 'remove_artifact'; artifactId: string; chunk: ChunkKey };

export type LinkPayload = TownEventPayload | LinkControlPayload | NativeLinkPayload | HardeningPayload | LostMediaPayload | PhysicsPayload;

/** 全局脉冲：由各区块仲裁者经信令中介极低频广播，不建立 WebRTC 连接 */
export interface GlobalPulsePayload {
  type: 'global_pulse';
  chunk: ChunkKey;
  online: number;
  /** 本街区等待算力的原住民（v2.2 native_lease_beacon） */
  natives?: { nativeId: string; stateVersion: number; sponsorWeight: number }[];
}

export type PrefabId = 'bench' | 'lamp' | 'tree' | 'signpost' | 'stall' | 'cube_block'
  | 'lighthouse' | 'knowledge_pavilion' | 'portal_gate' | 'sculpture' | 'native_cradle';

/** 通道 C：Yjs CRDT 持久世界实体定义（以 SignedEnvelope 形式存入 Y.Doc） */
export interface PlacedProp {
  id: string;
  prefabId: PrefabId;
  pos: Vec3;
  rotY: number;
  colorHex: string;
  label?: string;
  /** 告示牌上的正文 */
  text?: string;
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

/** 方块标签：写明用途，路人与接了模型的居民都能读到。cell 为格索引，空文本表示撤下 */
export interface VoxelTagRecord {
  id: string;
  cell: number;
  text: string;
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
  /** 旧版诗人批注所对应的原留言；不再产生新的 */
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

/** 小精灵的本分：整理机扶正长椅，记忆灯照看旧物 */
export type AgentQuirk = 'symmetrist' | 'archivist';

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
