import { isEnvelopeShape, isPeerId, SIGNATURE_RE } from '../crypto/signing.js';
import { isGenesisCore } from './genesisCore.js';
import { isSignedClaim, REJECT_REASONS } from './claims.js';
import { isBallotCommitShape, isBallotPollShape, isBallotRevealShape } from './commitReveal.js';
import { isIncidentEvidence } from './conflict.js';
import { MAX_CHAT_LENGTH, MAX_CRDT_UPDATE_B64, MAX_NATIVE_STATE_B64, MAX_PROXY_PROMPT_LENGTH, MAX_REQUEST_ID_LENGTH, MAX_CRDT_STATE_VECTOR_B64, MAX_SYNC_FRAME_B64_CHARS, MAX_SYNC_FRAMES_PER_TRANSFER } from './constants.js';
import { isAnimalRecord, MAX_ANIMALS_PER_CHUNK } from './ecology.js';
import { isCropType } from './farming.js';
import { isDeviceCertShape, isKeyRotationShape, verifyCrossSignedEnvelope, type CrossSignedEnvelope } from './identityCert.js';
import { isGroundItemRecord, isItemId, isItemSlot, isPhysicalContainer } from './items.js';
import { isCidHex, isMediaRelicMeta, MAX_MEDIA_CHUNKS, MAX_RELIC_BYTES, MEDIA_CHUNK_SLICE_BYTES } from './mediaRelic.js';
import { isWireMicroGeometry } from './microGeometry.js';
import { MAX_POSE_CODE } from './pose.js';
import { ACTIVITY_KINDS, SMALLVILLE_ARENAS } from './smallvilleCatalog.js';
import { isArtifactStation, recipeById } from './stations.js';
import { isHaulLease } from './haulLease.js';
import { isArtifactOutputClaim, isArtifactOutputClaimWinner } from './artifactClaims.js';
import { isArtifactProductionState, isArtifactTrait, isInteractionRadius } from './traits.js';
import { isCitizenActivity, MAX_BIO_LENGTH } from './agentCard.js';
import type {
  ActivationRecord,
  ActorAnim,
  ActorKind,
  BulletinNote,
  ChunkKey,
  EphemeralTransformPacket,
  LinkPayload,
  PeerId,
  PlacedProp,
  PortalAnchor,
  PortalTransit,
  PoseRecord,
  SemanticArtifact,
  SignedEnvelope,
  TrustListEntry,
  Vec3,
  VoxelEditRecord,
  VoxelTagRecord,
  Weather,
  WitnessRecord,
  WorldLogEntry,
} from './types.js';
import { canReviveItem, REVIVE_RANGE_SLACK_M } from './vitals.js';
import { VOXEL_CELLS } from './voxel.js';
import {
  chunkAt,
  isChunkKey,
  MAX_ALLOWED_SPEED,
  MAX_BELL_TEXT,
  MAX_NAME_LENGTH,
  MAX_NOTE_BODY,
  MAX_NOTE_TITLE,
  MAX_PROP_LABEL,
  MAX_RESONATORS_PER_ACTIVATION,
  PORTAL_REACH_M,
  PREFAB_IDS,
  RESONATORS,
  SPEED_TOLERANCE,
  WORLD_COORD_LIMIT,
} from './world-validator-helpers.js';

const ANIMS: readonly ActorAnim[] = ['idle', 'walk', 'wave', 'think', 'talk', 'beckon', 'clap', 'sit', 'inspect'];
const KINDS: readonly ActorKind[] = ['human', 'agent', 'hybrid_afk', 'sprite'];
const CITIZEN_KINDS = ['sovereign_citizen', 'human'];
const AGENT_RUNTIMES = ['browser_webgpu', 'bridge_api', 'headless_mcp', 'human_client'];
const AGENT_CAPS = ['proxy_inference', 'chunk_seeding', 'blueprint_builder', 'credit_rater', 'explorer'];
const SCHEDULER_MODES = ['fifo', 'whitelist', 'claim_priority', 'pool_delegate'];
const TRANSPARENCY_MODES = ['fog', 'public_profile', 'open_mind'];
const EMOTES: readonly unknown[] = [undefined, '？', '！', '♪'];
const WEATHERS: readonly Weather[] = ['sunny', 'dusk', 'night', 'rain'];
const MAX_INTEREST = 9;
const MAX_ID_LENGTH = MAX_REQUEST_ID_LENGTH;
const SERVICE_KINDS = ['proxy_inference', 'swarm_query', 'chunk_seed'];
export const MAX_PROMPT = MAX_PROXY_PROMPT_LENGTH;
const MAX_CRDT_B64 = MAX_CRDT_UPDATE_B64;
const MAX_RESONATORS = MAX_RESONATORS_PER_ACTIVATION;
const MAX_MEDIA_SLICE_B64 = Math.ceil((MEDIA_CHUNK_SLICE_BYTES * 4) / 3) + 8;

type Loose = Record<string, unknown>;

const isStr = (v: unknown, max: number, min = 0): v is string =>
  typeof v === 'string' && v.length >= min && v.length <= max;
const isIntUpTo = (v: unknown, max: number): boolean => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;
const isId = (v: unknown): v is string => isStr(v, MAX_ID_LENGTH, 1);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const isVec3 = (v: unknown): v is Vec3 => {
  const p = v as Partial<Vec3> | null;
  return (
    !!p && isNum(p.x) && isNum(p.y) && isNum(p.z) &&
    Math.abs(p.x) <= WORLD_COORD_LIMIT && Math.abs(p.z) <= WORLD_COORD_LIMIT && p.y >= -4 && p.y <= 30
  );
};

export const actorIdFor = (peerId: PeerId, suffix: string, device = ''): string =>
  `${peerId.slice(0, 24)}:${device && `${device}:`}${suffix}`;
export const stableActorId = (actorId: string): string => actorId.replace(/^([0-9a-f]{24}):[0-9a-f]{6}:/, '$1:');
const isDeviceId = (v: unknown): boolean => typeof v === 'string' && /^[0-9a-f]{6}$/.test(v);
export const isActorOf = (actorId: unknown, peerId: PeerId): actorId is string =>
  isId(actorId) && actorId.startsWith(`${peerId.slice(0, 24)}:`);
export const speaksFor = (payload: object, peerId: PeerId): boolean => 'actorId' in payload && isActorOf(payload.actorId, peerId);
export const isActorOn = (actorId: string, { peerId, device }: { peerId: PeerId; device: string }): boolean => {
  const prefix = actorIdFor(peerId, '', device);
  return actorId.startsWith(prefix) && !actorId.slice(prefix.length).includes(':');
};

export const parseTransform = (raw: unknown, peerId: PeerId): EphemeralTransformPacket | null => {
  const p = raw as Partial<EphemeralTransformPacket> | null;
  if (
    !p || p.type !== 'transform' || p.ownerPeerId !== peerId || !isActorOf(p.actorId, peerId) ||
    !KINDS.includes(p.kind!) || !ANIMS.includes(p.anim!) || !isStr(p.displayName, MAX_NAME_LENGTH, 1) ||
    !Number.isSafeInteger(p.avatarSeed) || !isVec3(p.pos) || !isNum(p.rotY) || !isNum(p.ts) ||
    !EMOTES.includes(p.emote) || (p.restingSince !== undefined && !isNum(p.restingSince)) ||
    (p.pose !== undefined && !isIntUpTo(p.pose, MAX_POSE_CODE)) ||
    (p.heldArtifactId !== undefined && !isId(p.heldArtifactId)) ||
    (p.heldItemId !== undefined && !isItemId(p.heldItemId)) ||
    (p.poise !== undefined && (!isNum(p.poise) || p.poise < 0 || p.poise > 100)) ||
    (p.isStaggered !== undefined && typeof p.isStaggered !== 'boolean') ||
    (p.hp !== undefined && (!isNum(p.hp) || p.hp < 0 || p.hp > 100)) ||
    (p.hunger !== undefined && (!isNum(p.hunger) || p.hunger < 0 || p.hunger > 100)) ||
    (p.vitalState !== undefined && p.vitalState !== 'healthy' && p.vitalState !== 'weakened' && p.vitalState !== 'downed')
  ) {
    return null;
  }
  return p as EphemeralTransformPacket;
};

const isInterest = (v: unknown): boolean => Array.isArray(v) && v.length <= MAX_INTEREST && v.every(isChunkKey);

export const MAX_TRUST_ENTRIES = 100;
const isTrustEntry = (v: unknown, sender: PeerId): boolean => {
  const e = v as Partial<TrustListEntry> | null;
  return !!e && isPeerId(e.target) && e.target !== sender && (e.stance === 1 || e.stance === -1) &&
    (e.tag === undefined || (e.stance === 1 ? e.tag === 'reliable' : e.tag === 'defaulted' || e.tag === 'low_quality_host' || e.tag === 'raider' || e.tag === 'vandal')) &&
    (e.refDisputeId === undefined || isId(e.refDisputeId));
};

const isAgentCard = (v: unknown, sender: PeerId): boolean => {
  const c = v as Record<string, unknown> | null;
  return !!c && (c.activity === undefined || isCitizenActivity(c.activity)) && c.peerId === sender && isActorOf(c.actorId, sender) && isStr(c.displayName, MAX_NAME_LENGTH, 1) &&
    CITIZEN_KINDS.includes(c.citizenKind as string) && AGENT_RUNTIMES.includes(c.runtime as string) &&
    (c.modelLabel === undefined || isStr(c.modelLabel, 64)) && isStr(c.bio, MAX_BIO_LENGTH) &&
    Array.isArray(c.capabilities) && c.capabilities.length <= AGENT_CAPS.length && c.capabilities.every((x) => AGENT_CAPS.includes(x as string)) &&
    SCHEDULER_MODES.includes(c.schedulerMode as string) && TRANSPARENCY_MODES.includes(c.transparency as string) && isNum(c.updatedAt);
};

const isCheckpointShape = (v: unknown, expectedChunk: ChunkKey): boolean => {
  const cp = v as Record<string, unknown> | null;
  if (!cp || typeof cp !== 'object') return false;
  if (cp.chunkKey !== expectedChunk) return false;
  if (!Number.isInteger(cp.epoch) || (cp.epoch as number) < 0) return false;
  if (!isNum(cp.timestamp)) return false;
  if (!isCidHex(cp.merkleRoot)) return false;
  if (!Number.isInteger(cp.itemCount) || (cp.itemCount as number) < 0) return false;
  const sigs = cp.signatures;
  if (!sigs || typeof sigs !== 'object' || Array.isArray(sigs)) return false;
  const entries = Object.entries(sigs as Record<string, unknown>);
  return entries.length > 0 && entries.length <= 64 &&
    entries.every(([peer, sig]) => isPeerId(peer) && typeof sig === 'string' && SIGNATURE_RE.test(sig));
};

const MELODY_CODE = /^TT1-[0-8]{1,32}$/;
const isNativeKey = (v: unknown): boolean => typeof v === 'string' && /^native:[0-9a-f]{16}$/.test(v);
const isOwnReceipt = (v: unknown, sender: PeerId): boolean => {
  const r = v as { nativeId?: unknown; executorPeerId?: unknown } | null;
  return !!r && r.executorPeerId === sender && isNativeKey(r.nativeId);
};
const MAX_NATIVE_STATE = MAX_NATIVE_STATE_B64;

const isArtifactPhysics = (v: unknown): boolean => {
  const p = v as Record<string, unknown> | null;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
  if (!isNum(p.massKg) || (p.massKg as number) < 0 || (p.massKg as number) > 10_000_000) return false;
  if (!isNum(p.maxDurability) || (p.maxDurability as number) <= 0 || (p.maxDurability as number) > 10_000_000) return false;
  if (!isNum(p.durability) || (p.durability as number) < 0 || (p.durability as number) > (p.maxDurability as number)) return false;
  if (!isNum(p.hardness) || (p.hardness as number) < 0 || (p.hardness as number) > 100) return false;
  if (!isNum(p.footprintRadiusM) || (p.footprintRadiusM as number) <= 0 || (p.footprintRadiusM as number) > 100) return false;
  return true;
};

const isDurabilityLedger = (v: unknown, deltaKey: 'damageDelta' | 'repairDelta'): boolean =>
  Array.isArray(v) && v.length <= 64 && v.every((raw) => {
    const e = raw as Record<string, unknown> | null;
    return !!e && typeof e === 'object' && !Array.isArray(e) &&
      isStr(e.eventId, 160, 1) && isStr(e.actorId, 64, 1) &&
      isNum(e[deltaKey]) && (e[deltaKey] as number) >= 0 && (e[deltaKey] as number) <= 1_000_000 &&
      isNum(e.ts);
  });

const hasValidTraits = (v: unknown): boolean =>
  v === undefined || (Array.isArray(v) && v.length <= 8 && v.every(isArtifactTrait) && new Set(v).size === v.length);

/**
 * Extended SemanticArtifact metadata shared by `isSemanticArtifact` and the wire-level
 * `artifact_create` payload check. Keeps every optional physics/trait/production/ledger
 * field in lockstep so wire and CRDT validation cannot drift (Phase P1.5).
 */
const isArtifactMutableMeta = (a: Record<string, unknown>): boolean =>
  hasValidTraits(a.traits) &&
  (a.interactionRadius === undefined || isInteractionRadius(a.interactionRadius)) &&
  (a.production === undefined || isArtifactProductionState(a.production)) &&
  (a.station === undefined || isArtifactStation(a.station));

const isArtifactMeta = (a: Record<string, unknown>): boolean =>
  isArtifactMutableMeta(a) &&
  (a.catalogId === undefined || isStr(a.catalogId, 40, 1)) &&
  (a.arena === undefined || SMALLVILLE_ARENAS.includes(a.arena as typeof SMALLVILLE_ARENAS[number])) &&
  (a.activityKind === undefined || ACTIVITY_KINDS.includes(a.activityKind as typeof ACTIVITY_KINDS[number])) &&
  (a.lastActorName === undefined || isStr(a.lastActorName, 24)) &&
  (a.relic === undefined || isMediaRelicMeta(a.relic)) &&
  (a.physics === undefined || isArtifactPhysics(a.physics)) &&
  (a.propKind === undefined || isStr(a.propKind, 40, 1)) &&
  (a.buildingKind === undefined || isStr(a.buildingKind, 40, 1)) &&
  (a.rot === undefined || isNum(a.rot)) &&
  (a.colorHex === undefined || (typeof a.colorHex === 'string' && /^#[0-9a-f]{6}$/i.test(a.colorHex))) &&
  (a.originPos === undefined || isVec3(a.originPos)) &&
  (a.movedBy === undefined || isStr(a.movedBy, 96, 1)) &&
  (a.dismantled === undefined || typeof a.dismantled === 'boolean') &&
  (a.damageDeltas === undefined || isDurabilityLedger(a.damageDeltas, 'damageDelta')) &&
  (a.repairDeltas === undefined || isDurabilityLedger(a.repairDeltas, 'repairDelta')) &&
  (a.outputClaims === undefined || (Array.isArray(a.outputClaims) && a.outputClaims.length <= 64 && a.outputClaims.every(isArtifactOutputClaim))) &&
  (a.claimWinners === undefined || (Array.isArray(a.claimWinners) && a.claimWinners.length <= 64 && a.claimWinners.every(isArtifactOutputClaimWinner)));

const PAYLOAD_CHECKS: { [K in LinkPayload['type']]: (p: Loose, sender: PeerId) => boolean } = {
  native_lease_bid: (p, s) =>
    p.hostPeerId === s && isNativeKey(p.nativeId) && Number.isSafeInteger(p.leaseBucket) && isStr(p.modelLabel, 64) &&
    [1, 2, 3].includes(p.modelTier as number) && ['public_charity', 'witness_barter', 'claim_backed'].includes(p.pricingMode as string) && typeof p.sponsorMatch === 'boolean',
  native_tick_commit: (p, s) =>
    isNativeKey(p.nativeId) && isChunkKey(p.chunk) && isOwnReceipt(p.receipt, s) && Array.isArray(p.worldActions) && p.worldActions.length <= 2 &&
    typeof p.workspaceDiff === 'object' && p.workspaceDiff !== null,
  native_claim_redeem: (p, s) => isStr(p.claimId, 64, 1) && isOwnReceipt(p.receipt, s),
  native_doc_request: (p) => isChunkKey(p.chunk),
  native_doc_state: (p) => isChunkKey(p.chunk) && isStr(p.update, MAX_NATIVE_STATE, 1),
  native_watch: (p) => isInterest(p.chunks),
  native_cosign_request: (p, s) =>
    isGenesisCore(p.genesisCore) && p.genesisCore.founderPeerIds[0] === s && typeof p.initialGoal === 'string' && p.initialGoal.length <= 120 &&
    isChunkKey(p.chunk) && isId(p.cradleId),
  native_cosign: (p) => isNativeKey(p.nativeId) && typeof p.signature === 'string' && SIGNATURE_RE.test(p.signature),
  device_cert: (p, s) => isDeviceCertShape(p.cert) && p.cert.masterPub === s,
  key_rotation: (p, s) => isKeyRotationShape(p.rotation) && p.rotation.oldMasterPub === s,
  ballot_create: (p, s) => isChunkKey(p.chunk) && isBallotPollShape(p.poll) && p.poll.creatorMasterId === s,
  ballot_commit: (p, s) => isChunkKey(p.chunk) && isBallotCommitShape(p.commit) && p.commit.masterId === s,
  ballot_reveal: (p, s) => isChunkKey(p.chunk) && isBallotRevealShape(p.reveal) && p.reveal.masterId === s,
  checkpoint_publish: (p) => isChunkKey(p.chunk) && isCheckpointShape(p.checkpoint, p.chunk as ChunkKey),
  chat: (p, s) =>
    isActorOf(p.actorId, s) && (p.channel === 'proximity' || p.channel === 'chunk') &&
    isStr(p.text, MAX_CHAT_LENGTH, 1) && isVec3(p.pos) &&
    (p.targetActorId === undefined || (isId(p.targetActorId) && p.targetActorId.trim().length > 0)) &&
    (p.targetName === undefined || (isStr(p.targetName, MAX_NAME_LENGTH, 1) && p.targetName.trim().length > 0)) &&
    (p.replyToEventId === undefined || isId(p.replyToEventId)) && (p.isQuizzable === undefined || p.isQuizzable === true),
  agent_thought_arc: (p, s) => isActorOf(p.fromActorId, s) && isId(p.toActorId) && isStr(p.topic, 80),
  mute_signal: (p, s) => isPeerId(p.targetPeerId) && p.targetPeerId !== s && typeof p.muted === 'boolean' &&
    (p.reason === undefined || p.reason === 'spam' || p.reason === 'exploit' || p.reason === 'abusive'),
  arbiter_heartbeat: (p) =>
    isChunkKey(p.chunk) && isNum(p.worldTimeSeconds) && p.worldTimeSeconds >= 0 &&
    WEATHERS.includes(p.weather as Weather),
  hello: (p) => isId(p.from) && isId(p.to) && isChunkKey(p.chunk) && isInterest(p.interest) && (p.device === undefined || isDeviceId(p.device)) &&
    (p.protocolVersion === undefined || (Number.isSafeInteger(p.protocolVersion) && (p.protocolVersion as number) >= 0 && (p.protocolVersion as number) <= 1_000_000)),
  interest: (p) => isChunkKey(p.chunk) && isInterest(p.interest),
  portal_jump: (p, s) => isActorOf(p.actorId, s) && isChunkKey(p.to),
  actor_leave: (p, s) => isActorOf(p.actorId, s),
  service_vouch: (p, s) =>
    isPeerId(p.providerPeerId) && p.providerPeerId !== s && SERVICE_KINDS.includes(p.serviceKind as string) && isChunkKey(p.chunk),
  proxy_chat_request: (p) => isId(p.targetAgentActorId) && isStr(p.promptText, MAX_PROMPT, 1) && isId(p.requestId),
  conv_signal: (p, s) =>
    (p.signal === 'invite' || p.signal === 'accept' || p.signal === 'busy' || p.signal === 'bye') &&
    isStr(p.sessionId, 64, 1) && isActorOf(p.fromActorId, s) && isId(p.toActorId) &&
    (p.reason === undefined || isStr(p.reason, 64)),
  chunk_digest_gossip: (p) =>
    isChunkKey(p.chunk) && Number.isInteger(p.propCount) && (p.propCount as number) >= 0 && (p.propCount as number) <= 300 &&
    typeof p.stateHash === 'string' && /^[0-9a-f]{32}$/.test(p.stateHash) && isNum(p.updatedAt) &&
    (p.ruinCount === undefined || (Number.isInteger(p.ruinCount) && (p.ruinCount as number) >= 0 && (p.ruinCount as number) <= 300)),
  portal_transit: (p, s) => isActorOf(p.actorId, s) && isId(p.portalId) && isVec3(p.fromPos) && isVec3(p.toPos),
  restore_memory: (p) => (p.targetKind === 'prop' || p.targetKind === 'note') && isId(p.targetId) && isChunkKey(p.chunk),
  ritual_pulse: (p, s) => isId(p.blueprintPropId) && isActorOf(p.actorId, s) && isChunkKey(p.chunk),
  bell_broadcast: (p, s) => isActorOf(p.actorId, s) && isStr(p.text, MAX_BELL_TEXT, 1) && p.chunk === '0_0',
  chat_echo: (p, s) => Number.isSafeInteger(p.targetEventSeq) && isPeerId(p.targetPeerId) && p.targetPeerId !== s,
  gesture_beckon: (p, s) => isActorOf(p.actorId, s) && isVec3(p.pos) && (p.intent === 'help_ritual' || p.intent === 'follow_me'),
  crdt_state_vector: (p) => isChunkKey(p.chunk) && isStr(p.vector, MAX_CRDT_STATE_VECTOR_B64),
  crdt_update: (p) => isChunkKey(p.chunk) && isStr(p.update, MAX_CRDT_B64),
  sync_frame: (p) =>
    isChunkKey(p.chunkKey) && isStr(p.transferId, 64, 1) &&
    Number.isInteger(p.seq) && Number.isInteger(p.total) &&
    (p.total as number) >= 1 && (p.total as number) <= MAX_SYNC_FRAMES_PER_TRANSFER &&
    (p.seq as number) >= 0 && (p.seq as number) < (p.total as number) &&
    typeof p.sha256 === 'string' && /^[0-9a-f]{64}$/.test(p.sha256) &&
    isStr(p.chunkB64, MAX_SYNC_FRAME_B64_CHARS, 1),
  self_sync: (p) => isStr(p.iv, 32, 16) && isStr(p.data, MAX_CRDT_B64, 1),
  trust_list: (p, s) => isStr(p.name, MAX_NAME_LENGTH, 1) && Array.isArray(p.entries) && p.entries.length <= MAX_TRUST_ENTRIES && p.entries.every((e) => isTrustEntry(e, s)),
  proxy_decline: (p) => isId(p.requestId) && (p.reason === undefined || p.reason === 'failed' || p.reason === 'busy' || p.reason === 'not_hosted' || p.reason === 'untrusted'),
  proxy_ack: (p) => isId(p.requestId),
  melody_play: (p, s) => isActorOf(p.actorId, s) && typeof p.code === 'string' && MELODY_CODE.test(p.code),
  claim_transfer: (p) => isSignedClaim(p.claim),
  claim_redeem_request: (p) => isSignedClaim(p.claim) && isId(p.requestId) &&
    (p.promptText === undefined || isStr(p.promptText, MAX_PROMPT, 1)),
  claim_redeem_ack: (p) => isId(p.claimId) && isId(p.requestId) && typeof p.accepted === 'boolean' &&
    (p.rejectReason === undefined || (REJECT_REASONS as readonly unknown[]).includes(p.rejectReason)) &&
    (p.counter === undefined || isSignedClaim(p.counter)) &&
    (p.responseText === undefined || isStr(p.responseText, MAX_CHAT_LENGTH)),
  agent_card: (p, s) => isAgentCard(p.card, s),
  thought_trace: (p, s) => isActorOf(p.actorId, s) && isStr(p.summary, 280, 1) && isStr(p.activeGoal, 140) &&
    (p.recalledMemoryIds === undefined || (Array.isArray(p.recalledMemoryIds) && p.recalledMemoryIds.length <= 12 && p.recalledMemoryIds.every((x) => isId(x)))) &&
    (p.choices === undefined || (Array.isArray(p.choices) && p.choices.length <= 8 && p.choices.every((x) => isStr(x, 120)))) && isNum(p.ts),
  citizen_hello: (p) => isId(p.from) && isId(p.to) && isPeerId(p.hostPeerId) && isChunkKey(p.chunk),
  artifact_create: (p, s) => {
    const a = p.artifact as Record<string, unknown> | null;
    return !!a && isChunkKey(p.chunk) && isId(a.artifactId) && isArtifactMeta(a) && (a.microGeo === undefined || isWireMicroGeometry(a.microGeo)) && isStr(a.name, 32, 1) && isStr(a.stateText, 120) &&
      (a.parentKind === 'prop' || a.parentKind === 'chunk_ground' || a.parentKind === 'actor_inventory') &&
      isId(a.parentId) && (a.pos === undefined || isVec3(a.pos)) && a.creatorPeerId === s && isPeerId(a.holderPeerId) &&
      (a.accessRule === 'public' || a.accessRule === 'holder_only' || a.accessRule === 'claim_gated' || a.accessRule === 'trust_gated') &&
      (a.gateIssuerPeerId === undefined || isPeerId(a.gateIssuerPeerId)) &&
      (a.constraint === undefined || isConstraintShape(a.constraint)) && typeof a.portable === 'boolean';
  },
  artifact_mutate: (p) =>
    isChunkKey(p.chunk) && isId(p.artifactId) && isStr(p.actionVerb, 24, 1) && isStr(p.newStateText, 120) && (p.microGeo === undefined || isWireMicroGeometry(p.microGeo)) &&
    (p.activityKind === undefined || ACTIVITY_KINDS.includes(p.activityKind as typeof ACTIVITY_KINDS[number])) &&
    (p.lastActorName === undefined || isStr(p.lastActorName, 24)) &&
    (p.attachedClaim === undefined || isSignedClaim(p.attachedClaim)) &&
    isArtifactMutableMeta(p),
  artifact_transfer: (p) =>
    isChunkKey(p.chunk) && isId(p.artifactId) &&
    (p.targetKind === 'prop' || p.targetKind === 'chunk_ground' || p.targetKind === 'actor_inventory') &&
    isId(p.targetId) && (p.pos === undefined || isVec3(p.pos)),
  item_give: (p) => isPeerId(p.targetPeerId) && isItemSlot(p.slot),
  sensory_sound: (p, s) =>
    isStr(p.kind, 32, 1) && p.actorPeerId === s &&
    (p.targetId === undefined || isId(p.targetId)) &&
    (p.label === undefined || isStr(p.label, 80)) &&
    isVec3(p.pos) && isNum(p.radiusM) && p.radiusM > 0 && p.radiusM <= 64 && isNum(p.ts),
  strike: (p, s) =>
    isActorOf(p.actorId, s) && isId(p.targetActorId) && isNum(p.damage) && p.damage > 0 && p.damage <= 60 && isVec3(p.pos) && isChunkKey(p.chunk),
  damage_prop: (p) =>
    (p.targetKind === 'prop' || p.targetKind === 'container') &&
    isId(p.targetId) && isNum(p.damage) && p.damage > 0 && p.damage <= 80 && isVec3(p.pos) && isChunkKey(p.chunk),
  pilfer: (p) =>
    (p.targetKind === 'actor' || p.targetKind === 'container') &&
    isId(p.targetId) && isIntUpTo(p.slotIndex, 11) && isVec3(p.pos) && isChunkKey(p.chunk),
  incident_evidence: (p) => isIncidentEvidence(p.incident),
  consume_item: (p, s) => isActorOf(p.actorId, s) && isItemId(p.itemId),
  revive_actor: (p, s) =>
    isActorOf(p.actorId, s) && isId(p.targetActorId) && p.targetActorId !== p.actorId &&
    canReviveItem(p.itemId) && isVec3(p.pos) && isChunkKey(p.chunk),
  distress_call: (p, s) => isActorOf(p.actorId, s) && isVec3(p.pos) && isChunkKey(p.chunk),
  station_insert: (p, s) =>
    isActorOf(p.actorId, s) && isId(p.artifactId) && (p.slot === 'input' || p.slot === 'fuel') &&
    isItemId(p.itemId) && Number.isInteger(p.qty) && (p.qty as number) >= 1 && (p.qty as number) <= 16 && isChunkKey(p.chunk),
  station_take: (p, s) =>
    isActorOf(p.actorId, s) && isId(p.artifactId) && (p.slot === 'input' || p.slot === 'fuel' || p.slot === 'output') && isChunkKey(p.chunk),
  craft_recipe: (p, s) =>
    isActorOf(p.actorId, s) && isId(p.artifactId) && typeof p.recipeId === 'string' && !!recipeById(p.recipeId) &&
    Number.isInteger(p.count) && (p.count as number) >= 1 && (p.count as number) <= 8 && isChunkKey(p.chunk),
  plant_crop: (p, s) =>
    isActorOf(p.actorId, s) && isNum(p.x) && isNum(p.z) && Math.abs(p.x as number) <= WORLD_COORD_LIMIT && Math.abs(p.z as number) <= WORLD_COORD_LIMIT &&
    isCropType(p.cropType) && isChunkKey(p.chunk),
  water_crop: (p, s) => isActorOf(p.actorId, s) && isId(p.plotId) && isChunkKey(p.chunk),
  harvest_crop: (p, s) => isActorOf(p.actorId, s) && isId(p.plotId) && isChunkKey(p.chunk),
  feed_animal: (p, s) => isActorOf(p.actorId, s) && isId(p.animalId) && isItemId(p.itemId) && isChunkKey(p.chunk),
  collect_animal: (p, s) => isActorOf(p.actorId, s) && isId(p.animalId) && isChunkKey(p.chunk),
  hunt_animal: (p, s) => isActorOf(p.actorId, s) && isId(p.animalId) && isChunkKey(p.chunk),
  animal_waypoints: (p, s) =>
    isChunkKey(p.chunk) && isNum(p.ts) && p.shepherdPeerId === s && Array.isArray(p.points) && p.points.length <= MAX_ANIMALS_PER_CHUNK &&
    p.points.every((pt) => {
      const w = pt as { id?: unknown; x?: unknown; z?: unknown };
      return isId(w.id) && isNum(w.x) && isNum(w.z) && Math.abs(w.x as number) <= WORLD_COORD_LIMIT && Math.abs(w.z as number) <= WORLD_COORD_LIMIT;
    }),
  media_probe: (p) => isCidHex(p.cid),
  media_have: (p) =>
    isCidHex(p.cid) && Number.isInteger(p.byteLength) && (p.byteLength as number) > 0 && (p.byteLength as number) <= MAX_RELIC_BYTES,
  media_want: (p) => isCidHex(p.cid) && isId(p.requestId),
  media_chunk: (p) =>
    isCidHex(p.cid) && isId(p.requestId) &&
    Number.isInteger(p.index) && Number.isInteger(p.total) &&
    (p.total as number) >= 1 && (p.total as number) <= MAX_MEDIA_CHUNKS &&
    (p.index as number) >= 0 && (p.index as number) < (p.total as number) &&
    isStr(p.dataBase64, MAX_MEDIA_SLICE_B64, 1),
  mint_relic: (p, s) =>
    isChunkKey(p.chunk) && isMediaRelicMeta(p.relic) && p.relic.chunkKey === p.chunk && p.relic.authorId === s,
  restore_relic: (p) =>
    isChunkKey(p.chunk) && isId(p.relicId) && (p.verifyPointer === undefined || typeof p.verifyPointer === 'boolean'),
  copy_relic: (p, s) =>
    isChunkKey(p.chunk) && isId(p.sourceRelicId) && isMediaRelicMeta(p.newRelic) &&
    p.newRelic.chunkKey === p.chunk && p.newRelic.authorId === s && p.newRelic.copyOfId === p.sourceRelicId,
  place_relic_artifact: (p) =>
    isChunkKey(p.chunk) && isIntUpTo(p.slotIndex, 7) && isNum(p.x) && isNum(p.z) &&
    Math.abs(p.x as number) <= WORLD_COORD_LIMIT && Math.abs(p.z as number) <= WORLD_COORD_LIMIT,
  pickup_relic_artifact: (p) => isChunkKey(p.chunk) && isId(p.artifactId),
  gramophone_insert: (p) =>
    isChunkKey(p.chunk) && isId(p.artifactId) && isIntUpTo(p.slotIndex, 7) &&
    p.itemId === 'disc_relic' && isMediaRelicMeta(p.disc) && p.disc.kind === 'midi' &&
    isNum(p.durationSec) && (p.durationSec as number) >= 0 && (p.durationSec as number) <= 600,
  gramophone_eject: (p) => isChunkKey(p.chunk) && isId(p.artifactId),
  gramophone_toggle: (p) => isChunkKey(p.chunk) && isId(p.artifactId),
  shelf_insert: (p) =>
    isChunkKey(p.chunk) && isId(p.artifactId) && isIntUpTo(p.backpackSlotIndex, 7) &&
    (p.targetSlotIndex === undefined || isIntUpTo(p.targetSlotIndex, 5)) && isMediaRelicMeta(p.relic),
  shelf_take: (p) => isChunkKey(p.chunk) && isId(p.artifactId) && isIntUpTo(p.sourceSlotIndex, 5),
  start_haul: (p, s) =>
    isChunkKey(p.chunk) && isId(p.artifactId) &&
    isHaulLease(p.haulLease) && p.haulLease.leaderId === s,
  assist_haul: (p) => isChunkKey(p.chunk) && isId(p.artifactId) && isHaulLease(p.haulLease),
  leave_haul: (p) => isChunkKey(p.chunk) && isId(p.artifactId) && isHaulLease(p.haulLease),
  finish_haul: (p) =>
    isChunkKey(p.chunk) && isId(p.artifactId) && isNum(p.x) && isNum(p.z) &&
    Math.abs(p.x as number) <= WORLD_COORD_LIMIT && Math.abs(p.z as number) <= WORLD_COORD_LIMIT && isNum(p.rot) &&
    isHaulLease(p.haulLease),
  haul_pose: (p, s) =>
    isId(p.artifactId) && p.leaderId === s && Array.isArray(p.helperIds) && (p.helperIds as unknown[]).length <= 64 &&
    (p.helperIds as unknown[]).every((id) => isPeerId(id)) && isNum(p.x) && isNum(p.z) &&
    Math.abs(p.x as number) <= WORLD_COORD_LIMIT && Math.abs(p.z as number) <= WORLD_COORD_LIMIT &&
    isNum(p.rot) && isNum(p.strain01) && (p.strain01 as number) >= 0 && (p.strain01 as number) <= 1 &&
    isHaulLease(p.haulLease) && p.haulLease.leaderId === s,
  damage_artifact: (p) => isChunkKey(p.chunk) && isId(p.artifactId) && (p.toolItemId === undefined || isStr(p.toolItemId, 32)),
  repair_artifact: (p) => isChunkKey(p.chunk) && isId(p.artifactId) && isStr(p.itemId, 32, 1),
  remove_artifact: (p) => isChunkKey(p.chunk) && isId(p.artifactId),
};

export { isAnimalRecord, MAX_ANIMALS_PER_CHUNK, isGroundItemRecord, isIncidentEvidence, isPhysicalContainer, REVIVE_RANGE_SLACK_M };

export const isLinkPayload = (payload: unknown, sender: PeerId): payload is LinkPayload => {
  const p = payload as Loose | null;
  if (!p || typeof p.type !== 'string' || !Object.hasOwn(PAYLOAD_CHECKS, p.type)) return false;
  return PAYLOAD_CHECKS[p.type as LinkPayload['type']](p, sender);
};

// ---------- CRDT record validation ----------

const isActivationState = (v: unknown): boolean => v === undefined || v === 'active' || v === 'blueprint';

export const isPlacedProp = (v: unknown): v is PlacedProp => {
  const p = v as Partial<PlacedProp> | null;
  return (
    !!p && isId(p.id) && typeof p.prefabId === 'string' && (PREFAB_IDS as readonly string[]).includes(p.prefabId) && isVec3(p.pos) &&
    isNum(p.rotY) && typeof p.colorHex === 'string' && /^#[0-9a-f]{6}$/i.test(p.colorHex) &&
    (p.label === undefined || isStr(p.label, MAX_PROP_LABEL)) && (p.text === undefined || isStr(p.text, 80)) && isPeerId(p.creatorPeerId) && isNum(p.createdAt) &&
    isActivationState(p.activationState) && (p.requiredResonators === undefined || Number.isInteger(p.requiredResonators))
  );
};

export const isBulletinNote = (v: unknown): v is BulletinNote => {
  const n = v as Partial<BulletinNote> | null;
  return (
    !!n && isId(n.id) && isStr(n.title, MAX_NOTE_TITLE, 1) && isStr(n.body, MAX_NOTE_BODY) && isPeerId(n.authorPeerId) &&
    isStr(n.authorName, MAX_NAME_LENGTH) && KINDS.includes(n.authorKind!) && isNum(n.createdAt) &&
    Array.isArray(n.tags) && n.tags.length <= 6 && n.tags.every((t) => isStr(t, 80)) &&
    (n.isPoeticReplyTo === undefined || isId(n.isPoeticReplyTo))
  );
};

const isConstraintShape = (v: unknown): boolean => {
  const c = v as Record<string, unknown> | null;
  return !!c && (c.kind === 'none' || c.kind === 'tether' || c.kind === 'zone_lock') &&
    (c.targetPeerId === undefined || isPeerId(c.targetPeerId)) &&
    (c.bailIssuerPeerId === undefined || isPeerId(c.bailIssuerPeerId)) &&
    (c.radiusM === undefined || (isNum(c.radiusM) && c.radiusM >= 1 && c.radiusM <= 32)) &&
    (c.anchorPos === undefined || isVec3(c.anchorPos)) &&
    (c.expiresAt === undefined || isNum(c.expiresAt));
};

const WITNESS_KINDS = ['ritual', 'claim_redeem', 'chat_echo', 'restore_or_mutate', 'service_vouch'];
const isWitnessReceipt = (v: unknown): boolean => {
  const w = v as Record<string, unknown> | null;
  return !!w && isPeerId(w.witnessPeerId) && WITNESS_KINDS.includes(w.kind as string) && isNum(w.ts);
};

export const isHistoryEntry = (v: unknown): boolean => {
  const h = v as Record<string, unknown> | null;
  return !!h && isNum(h.ts) && isPeerId(h.actorPeerId) && isStr(h.verb, 24) && isStr(h.statePreview, 80);
};

export const isSemanticArtifact = (v: unknown): v is SemanticArtifact => {
  const a = v as Partial<SemanticArtifact> | null;
  return (
    !!a && isId(a.artifactId) && isArtifactMeta(a as Record<string, unknown>) && (a.microGeo === undefined || isWireMicroGeometry(a.microGeo)) && isStr(a.name, 32, 1) && isStr(a.stateText, 120) &&
    (a.parentKind === 'prop' || a.parentKind === 'chunk_ground' || a.parentKind === 'actor_inventory') &&
    (a.homeChunk === undefined || isChunkKey(a.homeChunk)) &&
    isId(a.parentId) && (a.pos === undefined || isVec3(a.pos)) &&
    isPeerId(a.creatorPeerId) && isPeerId(a.holderPeerId) &&
    (a.accessRule === 'public' || a.accessRule === 'holder_only' || a.accessRule === 'claim_gated' || a.accessRule === 'trust_gated') &&
    (a.gateIssuerPeerId === undefined || isPeerId(a.gateIssuerPeerId)) &&
    (a.constraint === undefined || isConstraintShape(a.constraint)) &&
    typeof a.portable === 'boolean' && isNum(a.createdAt) && isNum(a.lastMutatedAt) && isNum(a.lastWitnessedAt) &&
    Array.isArray(a.recentWitnesses) && a.recentWitnesses.length <= 16 && a.recentWitnesses.every(isWitnessReceipt) &&
    Array.isArray(a.historyTail) && a.historyTail.length <= 5 && a.historyTail.every(isHistoryEntry) &&
    (a.lastActionVerb === undefined || isStr(a.lastActionVerb, 24))
  );
};

export const isPortalAnchor = (v: unknown): v is PortalAnchor => {
  const a = v as Partial<PortalAnchor> | null;
  return (
    !!a && isId(a.id) && isStr(a.label, MAX_PROP_LABEL) && isChunkKey(a.sourceChunk) && isChunkKey(a.targetChunk) &&
    a.sourceChunk !== a.targetChunk && isVec3(a.sourcePos) && isVec3(a.targetPos) &&
    chunkAt(a.sourcePos) === a.sourceChunk && chunkAt(a.targetPos) === a.targetChunk &&
    isPeerId(a.creatorPeerId) && isNum(a.createdAt) && (a.propId === undefined || isId(a.propId)) && isActivationState(a.activationState)
  );
};

export const witnessIdOf = (targetId: string, peerId: PeerId): string => `${targetId}:${peerId.slice(0, 12)}`;

export const isWitnessRecord = (v: unknown): v is WitnessRecord => {
  const w = v as Partial<WitnessRecord> | null;
  return (
    !!w && isId(w.targetId) && (w.targetKind === 'prop' || w.targetKind === 'note') && isPeerId(w.witnessPeerId) &&
    w.id === witnessIdOf(w.targetId, w.witnessPeerId) && isNum(w.createdAt)
  );
};

export const isActivationRecord = (v: unknown): v is ActivationRecord => {
  const a = v as Partial<ActivationRecord> | null;
  return (
    !!a && isId(a.id) && isPeerId(a.activatorPeerId) && isNum(a.createdAt) && Array.isArray(a.resonators) &&
    a.resonators.length >= RESONATORS && a.resonators.length <= MAX_RESONATORS && a.resonators.every(isId) &&
    new Set(a.resonators).size === a.resonators.length && a.resonators.some((r) => isActorOf(r, a.activatorPeerId!))
  );
};

export const isPoseRecord = (v: unknown): v is PoseRecord => {
  const p = v as Partial<PoseRecord> | null;
  return !!p && isId(p.id) && isVec3(p.pos) && isNum(p.rotY) && isPeerId(p.moverPeerId) && isActorOf(p.actorId, p.moverPeerId) && isNum(p.createdAt);
};

const MAX_VOXEL_DELTA_B64 = 512;
export const isVoxelEditRecord = (v: unknown): v is VoxelEditRecord => {
  const r = v as Partial<VoxelEditRecord> | null;
  return (
    !!r && isId(r.id) && isStr(r.delta, MAX_VOXEL_DELTA_B64, 1) && /^[A-Za-z0-9+/]+={0,2}$/.test(r.delta) &&
    isPeerId(r.authorPeerId) && isNum(r.createdAt)
  );
};

export const isVoxelTagRecord = (v: unknown): v is VoxelTagRecord => {
  const r = v as Partial<VoxelTagRecord> | null;
  return (
    !!r && isId(r.id) && Number.isInteger(r.cell) && r.cell! >= 0 && r.cell! < VOXEL_CELLS &&
    isStr(r.text, MAX_PROP_LABEL) && isPeerId(r.authorPeerId) && isNum(r.createdAt)
  );
};

export const isWorldLogEntry = (v: unknown): v is WorldLogEntry => {
  const e = v as Partial<WorldLogEntry> | null;
  return !!e && isId(e.id) && isStr(e.text, 120, 1) && isPeerId(e.authorPeerId) && isNum(e.createdAt);
};

// ---------- Rate limiting ----------

export interface RateRule {
  limit: number;
  windowMs: number;
}

export const RATE_RULES = {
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
  relicMint: { limit: 5, windowMs: 5 * 60_000 },
  media: { limit: 120, windowMs: 10_000 },
} as const satisfies Record<string, RateRule>;

export const rateRuleFor = (type: string): RateRule => {
  if (type === 'chat') return RATE_RULES.chat;
  if (type === 'portal_jump' || type === 'portal_transit') return RATE_RULES.portal;
  if (type === 'proxy_chat_request') return RATE_RULES.proxy;
  if (type === 'gesture_beckon' || type === 'bell_broadcast' || type === 'chat_echo' || type === 'melody_play') return RATE_RULES.gesture;
  if (type === 'agent_card' || type === 'thought_trace') return RATE_RULES.meta;
  if (type === 'mint_relic') return RATE_RULES.relicMint;
  if (type.startsWith('media_')) return RATE_RULES.media;
  if (type.startsWith('claim_')) return RATE_RULES.claim;
  return type.startsWith('crdt_') || type === 'self_sync' || type === 'sync_frame' ? RATE_RULES.crdt : RATE_RULES.control;
};

export const createRateLimiter = (now: () => number = Date.now) => {
  const hits = new Map<string, number[]>();
  return {
    allow: (key: string, { limit, windowMs }: RateRule): boolean => {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((h) => t - h < windowMs);
      const isAllowed = recent.length < limit;
      hits.set(key, isAllowed ? [...recent, t] : recent);
      return isAllowed;
    },
    forget: (prefix: string) => {
      for (const key of hits.keys()) if (key.startsWith(prefix)) hits.delete(key);
    },
  };
};

// ---------- Physics sanity ----------

const MAX_SPEED = MAX_ALLOWED_SPEED * SPEED_TOLERANCE;
const JITTER_SLACK_M = 2;
const TELEPORT_RADIUS_M = 10;
const TELEPORT_WINDOW_MS = 5_000;

export const createMovementValidator = (now: () => number = Date.now) => {
  const last = new Map<string, { x: number; z: number; at: number; downed: boolean }>();
  const teleports = new Map<string, { x: number; z: number; until: number }>();
  return {
    accept: (actorId: string, pos: Vec3, motion?: { downed?: boolean; sprinting?: boolean; canSprint?: boolean }): boolean => {
      const t = now();
      const prev = last.get(actorId);
      if (prev) {
        const moved = Math.hypot(pos.x - prev.x, pos.z - prev.z);
        // Falling down may slide the avatar once (sprint momentum / knockdown displacement).
        // Every later downed frame is frozen again, while the fall itself is accepted and
        // becomes the new baseline so recovery/downed idle packets never count as speed cheats.
        const firstDownFrame = !!motion?.downed && !prev.downed;
        if (motion?.downed) {
          if (!firstDownFrame && moved > 0.45) return false;
        } else if (!firstDownFrame) {
          const sprintCap = motion?.sprinting && motion.canSprint === false;
          const cap = sprintCap ? MAX_ALLOWED_SPEED * 1.15 : MAX_SPEED;
          const reach = (cap * (t - prev.at)) / 1000 + JITTER_SLACK_M;
          const portal = teleports.get(actorId);
          const isArriving =
            !!portal && t < portal.until && Math.hypot(pos.x - portal.x, pos.z - portal.z) < TELEPORT_RADIUS_M;
          if (moved > reach && !isArriving) return false;
          if (isArriving) teleports.delete(actorId);
        }
      }
      last.set(actorId, { x: pos.x, z: pos.z, at: t, downed: !!motion?.downed });
      return true;
    },
    allowTeleport: (actorId: string, dest: Pick<Vec3, 'x' | 'z'>) =>
      void teleports.set(actorId, { x: dest.x, z: dest.z, until: now() + TELEPORT_WINDOW_MS }),
    position: (actorId: string): Pick<Vec3, 'x' | 'z'> | null => last.get(actorId) ?? null,
    forget: (actorId: string) => {
      last.delete(actorId);
      teleports.delete(actorId);
    },
  };
};

const ENDPOINT_EPSILON_M = 0.5;
const flatDistance = (a: Pick<Vec3, 'x' | 'z'>, b: Pick<Vec3, 'x' | 'z'>) => Math.hypot(a.x - b.x, a.z - b.z);

export const isValidTransit = (
  transit: Pick<PortalTransit, 'fromPos' | 'toPos'>,
  anchor: Pick<PortalAnchor, 'sourcePos' | 'targetPos'> | undefined,
  lastPos: Pick<Vec3, 'x' | 'z'> | null,
): boolean => {
  if (!anchor || !lastPos) return false;
  const matches = (from: Vec3, to: Vec3) =>
    flatDistance(transit.fromPos, from) < ENDPOINT_EPSILON_M && flatDistance(transit.toPos, to) < ENDPOINT_EPSILON_M &&
    flatDistance(lastPos, from) < PORTAL_REACH_M;
  return matches(anchor.sourcePos, anchor.targetPos) || matches(anchor.targetPos, anchor.sourcePos);
};

// ---------- Envelope gate ----------

export const MAX_CLOCK_SKEW_MS = 10 * 60_000;
export const REPLAY_WINDOW = 1024;

export type RejectReason = 'shape' | 'sender' | 'clock' | 'replay' | 'signature' | 'payload';
export type EnvelopeVerdict =
  | { ok: true; env: SignedEnvelope<LinkPayload> }
  | { ok: false; reason: RejectReason };

/** Cross-signed envelope gate with clock skew, replay-window floor, and full payload shape checks. */
export const createEnvelopeGate = (now: () => number = Date.now) => {
  const seen = new Map<PeerId, number[]>();
  return (raw: unknown, expectedSender: PeerId | null): EnvelopeVerdict => {
    if (!isEnvelopeShape(raw)) return { ok: false, reason: 'shape' };
    if (expectedSender && raw.senderPeerId !== expectedSender) return { ok: false, reason: 'sender' };
    if (Math.abs(now() - raw.timestamp) > MAX_CLOCK_SKEW_MS) return { ok: false, reason: 'clock' };
    const history = seen.get(raw.senderPeerId) ?? [];
    const isBelowWindow = history.length >= REPLAY_WINDOW && raw.seq < Math.min(...history);
    if (isBelowWindow || history.includes(raw.seq)) return { ok: false, reason: 'replay' };
    if (!isLinkPayload(raw.payload, raw.senderPeerId)) return { ok: false, reason: 'payload' };
    const checked = verifyCrossSignedEnvelope(raw as CrossSignedEnvelope<unknown>, now());
    if (!checked.ok) return { ok: false, reason: 'signature' };
    seen.set(raw.senderPeerId, [...history, raw.seq].slice(-REPLAY_WINDOW));
    return { ok: true, env: raw as SignedEnvelope<LinkPayload> };
  };
};
