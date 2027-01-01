import type { ChunkKey, PeerId, SignedEnvelope, Vec3 } from '../adapters/index.js';
import type { AgentCapability, AgentCard, AgentRuntime, CitizenKind, SchedulerMode, ThoughtTracePayload, TransparencyMode } from './agentCard.js';
import type { ChunkCheckpoint } from './checkpoint.js';
import type { BallotCommit, BallotPoll, BallotReveal } from './commitReveal.js';
import type { IncidentEvidence } from './conflict.js';
import type { DeviceCert, KeyRotation } from './identityCert.js';
import type { GroundItemRecord, ItemId, ItemSlot, PhysicalContainer } from './items.js';
import type { MediaRelicMeta } from './mediaRelic.js';
import type {
  ArtifactAccessRule,
  ArtifactConstraint,
  ArtifactConstraintKind,
  ArtifactHistoryEntry,
  ArtifactParentKind,
  MetabolicSnapshot,
  MetabolicTier,
  SemanticArtifact,
  WitnessReceipt,
} from './v2_1.js';
import type { NativeClaimRedeemPayload, NativeGenesisCore, NativeLeaseBidPayload, NativeTickCommitPayload } from './v2_2.js';

export type { ChunkKey, PeerId, SignedEnvelope, Vec3 };
export type { AgentCapability, AgentCard, AgentRuntime, CitizenKind, SchedulerMode, ThoughtTracePayload, TransparencyMode };
export type { GroundItemRecord, IncidentEvidence, ItemId, ItemSlot, PhysicalContainer };
export type {
  ArtifactAccessRule,
  ArtifactConstraint,
  ArtifactConstraintKind,
  ArtifactHistoryEntry,
  ArtifactParentKind,
  MetabolicSnapshot,
  MetabolicTier,
  SemanticArtifact,
  WitnessReceipt,
};
export { MAX_BIO_LENGTH } from './agentCard.js';

/** Canonical wire and CRDT data contracts shared across browser and headless daemon. Zero DOM. */
export type ActorKind = 'human' | 'agent' | 'hybrid_afk' | 'sprite';
export type Emote = '？' | '！' | '♪';
export type ActorAnim = 'idle' | 'walk' | 'wave' | 'think' | 'talk' | 'beckon' | 'clap' | 'sit' | 'inspect';
export type Weather = 'sunny' | 'dusk' | 'night' | 'rain';

/** Channel A: high-frequency ephemeral transform packet (~15Hz, unreliable, never persisted). */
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
  restingSince?: number;
  emote?: Emote;
  pose?: number;
  heldItemId?: ItemId;
  heldArtifactId?: string;
  poise?: number;
  isStaggered?: boolean;
  hp?: number;
  hunger?: number;
  vitalState?: 'healthy' | 'weakened' | 'downed';
}

export interface ChatPayload {
  type: 'chat';
  actorId: string;
  channel: 'proximity' | 'chunk';
  text: string;
  pos: Vec3;
  targetActorId?: string;
  targetName?: string;
  replyToEventId?: string;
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

export type TownEventPayloadV2_4 =
  | { type: 'item_give'; targetPeerId: PeerId; slot: ItemSlot }
  | { type: 'sensory_sound'; kind: string; actorPeerId: PeerId; targetId?: string; label?: string; pos: Vec3; radiusM: number; ts: number }
  | { type: 'strike'; actorId: string; targetActorId: string; damage: number; pos: Vec3; chunk: ChunkKey }
  | { type: 'damage_prop'; targetKind: 'prop' | 'container'; targetId: string; damage: number; pos: Vec3; chunk: ChunkKey }
  | { type: 'pilfer'; targetKind: 'actor' | 'container'; targetId: string; slotIndex: number; pos: Vec3; chunk: ChunkKey }
  | { type: 'incident_evidence'; incident: IncidentEvidence };

export type ServiceKind = 'proxy_inference' | 'swarm_query' | 'chunk_seed';

export type TownEventPayloadV1_1 =
  | { type: 'service_vouch'; providerPeerId: PeerId; serviceKind: ServiceKind; chunk: ChunkKey }
  | { type: 'proxy_chat_request'; targetAgentActorId: string; promptText: string; requestId: string }
  | { type: 'chunk_digest_gossip'; chunk: ChunkKey; propCount: number; stateHash: string; updatedAt: number; ruinCount?: number }
  | { type: 'portal_transit'; actorId: string; portalId: string; fromPos: Vec3; toPos: Vec3 };

export type TownEventPayloadV1_2 =
  | { type: 'restore_memory'; targetKind: WitnessTarget; targetId: string; chunk: ChunkKey }
  | { type: 'ritual_pulse'; blueprintPropId: string; actorId: string; chunk: ChunkKey }
  | { type: 'bell_broadcast'; actorId: string; text: string; chunk: ChunkKey }
  | { type: 'chat_echo'; targetEventSeq: number; targetPeerId: PeerId }
  | { type: 'gesture_beckon'; actorId: string; pos: Vec3; intent: BeckonIntent };

export type TownEventPayloadV1_3 =
  | { type: 'trust_list'; name: string; entries: TrustListEntry[] }
  | { type: 'proxy_decline'; requestId: string; reason?: ProxyDeclineReason }
  /** P1-16: ack that a summon/proxy request was accepted (so the asker stops waiting for a timeout). */
  | { type: 'proxy_ack'; requestId: string }
  | { type: 'melody_play'; actorId: string; code: string }
  | { type: 'claim_transfer'; claim: SignedClaim }
  | { type: 'claim_redeem_request'; claim: SignedClaim; requestId: string; promptText?: string }
  | { type: 'claim_redeem_ack'; claimId: string; requestId: string; accepted: boolean; rejectReason?: ClaimRejectReason; counter?: SignedClaim; responseText?: string };

/** P1-16: concrete reasons a proxy/summon request was refused. */
export type ProxyDeclineReason = 'failed' | 'busy' | 'not_hosted' | 'untrusted';

export type TownEventPayloadV2_0 =
  | { type: 'agent_card'; card: AgentCard }
  | ThoughtTracePayload;

export type ConversationSignal = 'invite' | 'accept' | 'busy' | 'bye';
export interface ConvSignalPayload {
  type: 'conv_signal';
  signal: ConversationSignal;
  sessionId: string;
  fromActorId: string;
  toActorId: string;
  reason?: string;
}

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
  | { type: 'animal_waypoints'; chunk: ChunkKey; ts: number; shepherdPeerId: PeerId; points: Array<{ id: string; x: number; z: number }> }
  | ConvSignalPayload;

export type TownEventPayloadV2_1 =
  | { type: 'artifact_create'; artifact: Omit<SemanticArtifact, 'recentWitnesses' | 'historyTail'>; chunk: ChunkKey }
  | { type: 'artifact_mutate'; microGeo?: SemanticArtifact['microGeo']; activityKind?: string; lastActorName?: string; artifactId: string; actionVerb: string; newStateText: string; attachedClaim?: SignedClaim; traits?: SemanticArtifact['traits']; interactionRadius?: SemanticArtifact['interactionRadius']; production?: SemanticArtifact['production']; station?: SemanticArtifact['station']; chunk: ChunkKey }
  | { type: 'artifact_transfer'; artifactId: string; targetKind: ArtifactParentKind; targetId: string; pos?: Vec3; chunk: ChunkKey };

export type ClaimKind = 'proxy_inference' | 'materials' | 'custom_pact';
export type ClaimRejectReason = 'already_burned' | 'expired' | 'invalid_chain' | 'insufficient' | 'unavailable' | 'declined';

/** Single canonical claim terms contract shared across browser, core, and daemon. */
export interface ClaimTerms {
  claimId: string;
  issuerPeerId: PeerId;
  issuerName: string;
  beneficiaryPeerId: PeerId;
  kind: ClaimKind;
  serviceKind?: string;
  priorityWeight?: number;
  amount: number;
  description: string;
  transferable: boolean;
  burnOnRedeem: boolean;
  issuedAt: number;
  expiresAt?: number;
}

export interface ClaimEndorsement {
  from: PeerId;
  to: PeerId;
  at: number;
  signature: string;
}

export interface SignedClaim {
  terms: ClaimTerms;
  signature: string;
  endorsements: ClaimEndorsement[];
}

export type DisputeReason = 'double_spend' | 'refused_redeem' | 'breach_of_pact';

export interface DisputeRecord {
  id: string;
  complainantPeerId: PeerId;
  complainantName: string;
  accusedPeerId: PeerId;
  reason: DisputeReason;
  claim: SignedClaim;
  counter?: SignedClaim;
  note: string;
  createdAt: number;
}

export type CreditTag = 'reliable' | 'defaulted' | 'low_quality_host' | 'raider' | 'vandal';

export interface TrustListEntry {
  target: PeerId;
  stance: 1 | -1;
  tag?: CreditTag;
  refDisputeId?: string;
}

export type WitnessTarget = 'prop' | 'note';
export type BeckonIntent = 'help_ritual' | 'follow_me';

export type ChunkDigest = Omit<Extract<TownEventPayloadV1_1, { type: 'chunk_digest_gossip' }>, 'type'>;
export type PortalTransit = Extract<TownEventPayloadV1_1, { type: 'portal_transit' }>;

export type LinkControlPayload =
  | { type: 'hello'; from: string; to: string; chunk: ChunkKey; interest: ChunkKey[]; device?: string; protocolVersion?: number }
  | { type: 'interest'; chunk: ChunkKey; interest: ChunkKey[] }
  | { type: 'portal_jump'; actorId: string; to: ChunkKey }
  | { type: 'actor_leave'; actorId: string }
  | { type: 'crdt_state_vector'; chunk: ChunkKey; vector: string }
  | { type: 'crdt_update'; chunk: ChunkKey; update: string }
  | SyncFramePayload
  | { type: 'self_sync'; iv: string; data: string }
  | { type: 'citizen_hello'; from: string; to: string; hostPeerId: PeerId; chunk: ChunkKey };

export interface SyncFramePayload {
  type: 'sync_frame';
  transferId: string;
  seq: number;
  total: number;
  chunkB64: string;
  sha256: string;
  chunkKey: ChunkKey;
}

export type NativeLinkPayload =
  | NativeLeaseBidPayload
  | NativeTickCommitPayload
  | NativeClaimRedeemPayload
  | { type: 'native_doc_request'; chunk: ChunkKey }
  | { type: 'native_doc_state'; chunk: ChunkKey; update: string }
  | { type: 'native_watch'; chunks: ChunkKey[] }
  | { type: 'native_cosign_request'; genesisCore: NativeGenesisCore; initialGoal: string; chunk: ChunkKey; cradleId: string }
  | { type: 'native_cosign'; nativeId: string; signature: string };

export type HardeningPayload =
  | { type: 'device_cert'; cert: DeviceCert }
  | { type: 'key_rotation'; rotation: KeyRotation }
  | { type: 'ballot_create'; poll: BallotPoll; chunk: ChunkKey }
  | { type: 'ballot_commit'; commit: BallotCommit; chunk: ChunkKey }
  | { type: 'ballot_reveal'; reveal: BallotReveal; chunk: ChunkKey }
  | { type: 'checkpoint_publish'; checkpoint: ChunkCheckpoint; chunk: ChunkKey };

export type LostMediaPayload =
  | { type: 'media_probe'; cid: string }
  | { type: 'media_have'; cid: string; byteLength: number }
  | { type: 'media_want'; cid: string; requestId: string }
  | { type: 'media_chunk'; cid: string; requestId: string; index: number; total: number; dataBase64: string }
  | { type: 'mint_relic'; relic: MediaRelicMeta; chunk: ChunkKey }
  | { type: 'restore_relic'; relicId: string; chunk: ChunkKey; verifyPointer?: boolean }
  | { type: 'copy_relic'; sourceRelicId: string; newRelic: MediaRelicMeta; chunk: ChunkKey }
  | { type: 'place_relic_artifact'; slotIndex: number; x: number; z: number; chunk: ChunkKey }
  | { type: 'pickup_relic_artifact'; artifactId: string; chunk: ChunkKey }
  | { type: 'gramophone_insert'; artifactId: string; slotIndex: number; itemId: string; disc: MediaRelicMeta; durationSec: number; chunk: ChunkKey }
  | { type: 'gramophone_eject'; artifactId: string; chunk: ChunkKey }
  | { type: 'gramophone_toggle'; artifactId: string; chunk: ChunkKey }
  | { type: 'shelf_insert'; artifactId: string; backpackSlotIndex: number; targetSlotIndex?: number; relic: MediaRelicMeta; chunk: ChunkKey }
  | { type: 'shelf_take'; artifactId: string; sourceSlotIndex: number; chunk: ChunkKey };

/** Short-lived leader lease for a cooperative haul session (Phase P1.3). */
export interface HaulLease {
  sessionId: string;
  leaderId: PeerId;
  expiresAt: number;
}

export type PhysicsPayload =
  | { type: 'start_haul'; artifactId: string; chunk: ChunkKey; haulLease: HaulLease }
  | { type: 'assist_haul'; artifactId: string; chunk: ChunkKey; haulLease: HaulLease }
  | { type: 'leave_haul'; artifactId: string; chunk: ChunkKey; haulLease: HaulLease }
  | { type: 'finish_haul'; artifactId: string; x: number; z: number; rot: number; chunk: ChunkKey; haulLease: HaulLease }
  | { type: 'haul_pose'; artifactId: string; leaderId: PeerId; helperIds: PeerId[]; x: number; z: number; rot: number; strain01: number; haulLease: HaulLease }
  | { type: 'damage_artifact'; artifactId: string; toolItemId?: string; chunk: ChunkKey }
  | { type: 'repair_artifact'; artifactId: string; itemId: string; chunk: ChunkKey }
  | { type: 'remove_artifact'; artifactId: string; chunk: ChunkKey };

export type LinkPayload =
  | TownEventPayload
  | LinkControlPayload
  | NativeLinkPayload
  | HardeningPayload
  | LostMediaPayload
  | PhysicsPayload;

export interface GlobalPulsePayload {
  type: 'global_pulse';
  chunk: ChunkKey;
  online: number;
  natives?: { nativeId: string; stateVersion: number; sponsorWeight: number }[];
}

export type PrefabId =
  | 'bench'
  | 'lamp'
  | 'tree'
  | 'signpost'
  | 'stall'
  | 'cube_block'
  | 'lighthouse'
  | 'knowledge_pavilion'
  | 'portal_gate'
  | 'sculpture'
  | 'native_cradle';

export interface PlacedProp {
  id: string;
  prefabId: PrefabId;
  pos: Vec3;
  rotY: number;
  colorHex: string;
  label?: string;
  text?: string;
  creatorPeerId: PeerId;
  createdAt: number;
  activationState?: 'active' | 'blueprint';
  requiredResonators?: number;
  isLocked?: boolean;
  lastWitnessedAt?: number;
  witnessCount?: number;
  originPos?: Vec3;
  movedBy?: string;
  /** Live artifact toggle state (e.g. lamp `lit` / `off`) preserved by the derived view. */
  activityKind?: string;
  /** Derived-view flag: timeless virtual seed props (baseline town furniture) never weather into ruins. */
  immortal?: boolean;
}

export interface WitnessRecord {
  id: string;
  targetId: string;
  targetKind: WitnessTarget;
  witnessPeerId: PeerId;
  createdAt: number;
}

export interface ActivationRecord {
  id: string;
  resonators: string[];
  activatorPeerId: PeerId;
  createdAt: number;
}

export interface PoseRecord {
  id: string;
  pos: Vec3;
  rotY: number;
  actorId: string;
  moverPeerId: PeerId;
  createdAt: number;
}

export interface VoxelEditRecord {
  id: string;
  delta: string;
  authorPeerId: PeerId;
  createdAt: number;
}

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
  isPoeticReplyTo?: string;
  lastWitnessedAt?: number;
}

export interface PortalAnchor {
  id: string;
  label: string;
  sourceChunk: ChunkKey;
  sourcePos: Vec3;
  targetChunk: ChunkKey;
  targetPos: Vec3;
  creatorPeerId: PeerId;
  createdAt: number;
  propId?: string;
  activationState?: 'active' | 'blueprint';
}

export interface WorldLogEntry {
  id: string;
  text: string;
  authorPeerId: PeerId;
  createdAt: number;
}

export type AgentQuirk = 'symmetrist' | 'archivist';

export interface EpisodicHighlight {
  id: string;
  ts: number;
  salience: number;
  kind: 'ritual' | 'rescue_ruin' | 'human_chat' | 'quirk_clash' | 'portal_found' | 'encounter';
  chunk: ChunkKey;
  pos: Vec3;
  otherActorName?: string;
  rawSummary: string;
}

export interface EpisodicPostcard {
  id: string;
  createdAt: number;
  afkDurationMinutes: number;
  narrativeText: string;
  thumbnailDataUrl?: string;
  leadChunk: ChunkKey;
  leadPos: Vec3;
  highlights: EpisodicHighlight[];
}
