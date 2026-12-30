import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import {
  addSlotToInventory,
  applyConsume,
  applyDamage,
  canReviveItem,
  computeDecayedVitals,
  consumeItemCount,
  craftWorkbenchRecipe,
  defaultVitals,
  escapeUntrustedWorldText,
  fenceWorldText,
  insertSmelterSlot,
  REVIVE_RANGE_SLACK_M,
  settleArtifactStation,
  stationForCatalog,
  summarizeStationForAgents,
  takeSmelterSlot,
  validateRevive,
  BACKPACK_SLOTS,
  base64ToBytes,
  BLUEPRINT_SPECS,
  blueprintCells,
  buildIncidentEvidence,
  bytesToBase64,
  canOpenContainer,
  computeMetabolicSnapshot,
  computeSelfRestoreTimestamp,
  computeSpatialContext,
  CONTAINER_BASE_DURABILITY,
  CONTAINER_RANGE_M,
  coreActorIdFor,
  CRAFT_RECIPES,
  craftItemInInventory,
  createPoiseTracker,
  createSigner,
  DAMAGE_PROP_RANGE_M,
  DAMAGE_PROP_STAMINA_COST,
  effectiveDurability,
  emptyInventory,
  endorseCoreClaim,
  equipInventorySlot,
  evictOverflowGroundItems,
  findCoreClaimConflict,
  GATHER_RANGE_M,
  generateSecretKeyHex,
  GIVE_RANGE_M,
  HEAR_COMBAT_RADIUS_M,
  HEAR_PILFER_RADIUS_M,
  heldItemIdOf,
  holderOfCoreClaim,
  isAgentCard,
  MAX_BIO_LENGTH,
  MAX_CHAT_LENGTH,
  MAX_CRDT_STATE_VECTOR_B64,
  MAX_CRDT_UPDATE_B64,
  MAX_MEDIA_CHUNKS,
  MAX_PROXY_PROMPT_LENGTH,
  MAX_RELIC_BYTES,
  MAX_REQUEST_ID_LENGTH,
  MEDIA_TRANSFER_TIMEOUT_MS,
  poseCode,
  poseFrom,
  isBlueprintId,
  isCoreClaimAuthentic,
  isCraftableItemId,
  isFiniteCoord,
  isGroundItemRecord,
  isIncidentEvidence,
  isItemSlot,
  isPeerId,
  isPhysicalContainer,
  isThoughtTrace,
  issueCoreClaim,
  MAX_POISE,
  MAX_STAMINA,
  mutateArtifactIfAllowed,
  pickKoDrops,
  PICKUP_RANGE_M,
  PILFER_RANGE_M,
  POISE_REGEN_DELAY_MS,
  POISE_REGEN_PER_SEC,
  propDamageFor,
  recordWitnessReceipt,
  removeSlotFromInventory,
  RESOURCE_RESPAWN_MS,
  resourceNodesForChunk,
  spillContainerSlots,
  spillMaterialsOnBreak,
  STAGGER_DURATION_MS,
  STAMINA_REGEN_PER_SEC,
  STRIKE_COOLDOWN_MS,
  STRIKE_RANGE_M,
  STRIKE_STAMINA_COST,
  strikeDamageFor,
  stripThinking,
  transferArtifactIfAllowed,
  validateAndCreateArtifact,
  validateSchedulerMode,
  verifyEnvelope,
  wrapUntrustedArtifactText,
  type ActorInventory,
  type ComputeRentalConfig,
  type ContainerKind,
  type ContainerLockKind,
  type CoreTransformPacket,
  type GroundItemRecord,
  type IncidentEvidence,
  type ItemSlot,
  type PhysicalContainer,
  type PromptMessage,
  type AgentCapability,
  type AgentCard,
  type ArtifactAccessRule,
  type ArtifactConstraint,
  type ArtifactParentKind,
  type ChunkKey,
  type CoreSignedClaim,
  type CreditAttestationEntry,
  type PeerId,
  type SchedulerMode,
  type SemanticArtifact,
  MICRO_PRESETS, isWireMicroGeometry, summarizeMicroGeometry, computeMicroBounds,
  formatSmallvilleObjectLine,
  gardenStateAt,
  generateSeedSmallvilleArtifacts,
  generateSeedTownArtifacts,
  applyArtifactDamage,
  applyArtifactRepair,
  computeArtifactDamage,
  computeSalvageDrops,
  evaluateHaulPhysics,
  resolveArtifactPhysics,
  withResolvedPhysics,
  canMoveArtifact,
  BOOKSHELF_CAPACITY,
  emptyBookshelf,
  emptyGramophone,
  emptyLectern,
  evaluateGramophoneState,
  itemIdForRelicForm,
  DAMAGE_COOLDOWN_MS,
  applyCollectAnimal,
  applyFeedAnimal,
  applyHarvestPlot,
  applyHuntAnimal,
  canHarvestPlot,
  composeAnimals,
  composeCropPlots,
  createOffspring,
  cropTypeForSeed,
  electChunkShepherd,
  evaluateCropStage,
  findBreedingPairs,
  harvestYieldsOf,
  isAnimalAdult,
  isAnimalRecord,
  isCorePlantable,
  isCropPlotRecord,
  isCropType,
  livingCount,
  makeCropPlotId,
  MAX_ANIMALS_PER_CHUNK,
  nextWanderWaypoint,
  recoverySpawn,
  seedItemForCrop,
  WAYPOINT_INTERVAL_MS,
  yieldReady,
  type AnimalRecord,
  type CropPlotRecord,
  getSmallvilleTemplate,
  inferActivityKind,
  isNearActiveMic,
  isNearCampfire,
  computeCommitHash,
  generateSaltHex,
  tallyBallot,
  computeChunkMerkleRoot,
  signCheckpoint,
  verifyCheckpoint,
  dedupeChronicle,
  powChallengeForBallot,
  powChallengeForVote,
  resolvePowBits,
  solvePow,
  type BallotCommit,
  type BallotPoll,
  type BallotReveal,
  type ChunkCheckpoint,
  type ChronicleEntry,
  type SignedEnvelope,
  type StorageAdapter,
  type TapToolResult,
  type ThoughtTracePayload,
  type TransportAdapter,
  type TransparencyMode,
  type Vec3,
  type WitnessKind,
  type WitnessReceipt,
  computeCid,
  computeFadeForProfile,
  inferRelicForm,
  inferRelicKind,
  isCidHex,
  isMediaRelicMeta,
  MEDIA_CHUNK_SLICE_BYTES,
  normalizeExt,
  parseSmfMidi,
  parseSmfMidiSafe,
  buildStarterLullabyMidi,
  collectHeardSounds,
  CROUCH_STEALTH_RANGE_M,
  DISTRESS_HEAR_RANGE_M,
  PIANO_HEAR_RANGE_M,
  rankArtifactsBySalience,
  STARTER_ARCHIVE_POS,
  STARTER_GUIDE_MD,
  STARTER_GUIDE_TITLE,
  STARTER_LULLABY_TITLE,
  STARTER_MEDIA_IDS,
  STARTER_RELIC_IDS,
  terrainSlopeTanAt,
  terrainSurfaceAt,
  validatePointerUri,
  validateRelicPayload,
  wrapUntrustedRelicText,
  type MediaRelicMeta,
} from 'tabtown-core';
import { createDaemonArchiveStore } from './archiveStore.js';
import type { ExtendedTransportAdapter } from './adapters/webrtc.js';
import { createNativeHost } from './native.js';
import { createBudgetGate, type BudgetConfig, type BudgetGate, type BudgetUsage } from './sandbox/budgetGate.js';

interface DaemonEventPayload {
  type: string;
  [k: string]: unknown;
}

export interface DaemonChatEvent {
  peerId: PeerId;
  actorId: string;
  name: string;
  kind: string;
  text: string;
  channel: 'proximity' | 'chunk';
  seq: number;
  ts: number;
  pos?: Vec3;
  replyToEventId?: string;
  isDirectQuestion?: boolean;
  requestId?: string;
}

export interface DaemonProxyRequest {
  requestId: string;
  fromPeerId: PeerId;
  fromName: string;
  promptText: string;
  isSwarm: boolean;
  targetActorId: string;
}

export interface DaemonOptions {
  secretKeyHex?: string;
  displayName?: string;
  bio?: string;
  modelLabel?: string;
  chunks?: ChunkKey[];
  lighthouse?: boolean;
  transparency?: TransparencyMode;
  budget?: Partial<BudgetConfig>;
  storage: StorageAdapter;
  transport: TransportAdapter;
  onProxyPrompt?: (prompt: string, fromPeerId: PeerId, claim?: CoreSignedClaim, maxTokens?: number) => Promise<string>;
  onProxyRequest?: (req: DaemonProxyRequest) => Promise<string | null>;
  /** When true (headless --mcp-only), keep unanswered proxy_chat_request questions in town://chat instead of auto-declining. */
  mcpOnlyProxyInbox?: boolean;
  onChat?: (event: DaemonChatEvent) => void;
  onApprovalNeeded?: (tool: string, summary: string) => boolean;
  /** Compute rental for world natives; needs `generate` to take any work */
  rental?: Partial<ComputeRentalConfig>;
  generate?: (messages: PromptMessage[], maxTokens: number) => Promise<string>;
  modelTier?: number;
  /** how often the daemon schedules native hosting; 0 = only via stepNatives() */
  nativeStepMs?: number;
  /** Optional clock override for deterministic decay / metabolism tests */
  now?: () => number;
  /** Optional filesystem directory for persistent Lost Media Archivist Mode */
  archiveDir?: string;
}

interface ChatRecord {
  peerId: PeerId;
  actorId: string;
  name: string;
  kind?: string;
  text: string;
  channel: 'proximity' | 'chunk';
  seq: number;
  ts: number;
  echoCount: number;
  echoedBy: Set<PeerId>;
  pos?: Vec3;
  replyToEventId?: string;
  isDirectQuestion?: boolean;
}

interface PropRecord {
  id: string;
  kind: string;
  label: string;
  pos: Vec3;
  chunk: ChunkKey;
  activationState: 'active' | 'blueprint';
  lastWitnessedAt: number;
  createdAt: number;
  creatorPeerId: PeerId;
  resonators: Set<string>;
}

interface NoteRecord {
  id: string;
  title: string;
  body: string;
  tags: string[];
  authorPeerId: PeerId;
  createdAt: number;
  answers: Array<{ id: string; body: string; authorPeerId: PeerId; ts: number }>;
}

const CHUNK_SIZE = 64;
const BELL_COOLDOWN_MS = 60_000;
const DAY_FRESH_MS = 24 * 3_600_000;
const TRANSFORM_HZ = 15;
const TRANSFORM_INTERVAL_MS = Math.round(1000 / TRANSFORM_HZ);
const MAX_TRANSFORM_STEP_SPEED = 12; // safely below browser's 15 m/s anti-cheat cap
const EMPTY_UPDATE_BYTES = 2;
const MAX_NAME_LEN = 20;
const MAX_VOXEL_CELLS_PER_EDIT = 64;
const MAX_UNTRACKED_CHUNK_DOCS = 16;
const MAX_MEDIA_SLICE_B64 = Math.ceil((MEDIA_CHUNK_SLICE_BYTES * 4) / 3) + 8;

const isBoundedChunkKey = (value: unknown): value is ChunkKey => {
  if (typeof value !== 'string' || !/^-?\d{1,3}_-?\d{1,3}$/.test(value)) return false;
  const [cx, cz] = value.split('_').map(Number);
  return Math.abs(cx!) <= 12 && Math.abs(cz!) <= 12;
};

const isAheadOfVector = (remote: Map<number, number>, local: Map<number, number>): boolean =>
  [...remote].some(([client, clock]) => clock > (local.get(client) ?? 0));

const writeVarint = (out: number[], value: number) => {
  let v = value;
  do {
    const b = v & 0x7f;
    v >>>= 7;
    out.push(v ? b | 0x80 : b);
  } while (v);
};

/** Encodes sparse voxel entries into the exact RLE format decoded by `src/world/voxel.ts`. */
const encodeVoxelDeltaRle = (entries: ReadonlyArray<{ x: number; y: number; z: number; material: number }>): string => {
  const byIndex = new Map<number, number>();
  for (const e of entries) {
    if (e.x >= 0 && e.x < 16 && e.y >= 0 && e.y < 16 && e.z >= 0 && e.z < 16 && e.material >= 0 && e.material < 16) {
      byIndex.set((e.y << 8) | (e.z << 4) | e.x, e.material);
    }
  }
  const sorted = [...byIndex.entries()].sort((a, b) => a[0] - b[0]);
  const out: number[] = [];
  writeVarint(out, sorted.length);
  let prevEnd = -1;
  for (let i = 0; i < sorted.length;) {
    const [index, material] = sorted[i]!;
    let run = 1;
    while (i + run < sorted.length && sorted[i + run]![0] === index + run && sorted[i + run]![1] === material) run += 1;
    writeVarint(out, index - prevEnd - 1);
    writeVarint(out, run);
    out.push(material);
    prevEnd = index + run - 1;
    i += run;
  }
  return bytesToBase64(Uint8Array.from(out));
};

const chunkAtPos = (p: Pick<Vec3, 'x' | 'z'>): ChunkKey =>
  `${Math.floor(p.x / CHUNK_SIZE + 0.5)}_${Math.floor(p.z / CHUNK_SIZE + 0.5)}`;

export const createDaemonCitizen = async (opts: DaemonOptions) => {
  const storedKey = await opts.storage.get<string>('identity:secretKeyHex');
  const secretKeyHex = opts.secretKeyHex ?? storedKey ?? generateSecretKeyHex();
  if (!storedKey) await opts.storage.set('identity:secretKeyHex', secretKeyHex);
  const now = opts.now ?? Date.now;
  const signer = createSigner(secretKeyHex, now);
  const peerId = signer.peerId;
  const actorId = `${peerId.slice(0, 24)}:self`;
  const budget: BudgetGate = createBudgetGate(
    opts.budget, now, opts.onApprovalNeeded,
    await opts.storage.get<BudgetUsage>('state:budgetUsage'),
    (usage) => void opts.storage.set('state:budgetUsage', usage),
  );

  const chunks: ChunkKey[] = opts.chunks?.length ? [...opts.chunks] : ['0_0'];
  const extTransport = opts.transport as ExtendedTransportAdapter;
  const isWebRtc = extTransport.kind === 'node-datachannel';
  let currentChunk: ChunkKey = chunks[0]!;
  let pos: Vec3 = { x: 0, y: 0, z: 8 };
  let visualPos: Vec3 = { ...pos };
  let rotY = 0;
  let anim = 'idle';
  let pose: 'stand' | 'crouch' | 'sit' | 'down' = 'stand';
  let lastTransformStepAt = now() - TRANSFORM_INTERVAL_MS;
  let materials = (await opts.storage.get<number>('state:materials')) ?? 256;
  let schedulerMode: SchedulerMode = 'claim_priority';
  let whitelistPeerIds: PeerId[] = [];
  let delegatedPolicyPeers: Array<{ peerId: PeerId; weight: number }> = [];
  let lastBellAt = 0;

  interface DaemonMemoryEntry {
    id: string;
    ts: number;
    kind: string;
    summary: string;
    importance: number;
    chunk?: ChunkKey;
  }
  const MAX_DAEMON_MEMORY = 120;
  const savedCitizen = await opts.storage.get<{
    pos?: Vec3;
    chunkKey?: ChunkKey;
    pose?: 'stand' | 'crouch' | 'sit' | 'down';
    vitals?: ReturnType<typeof defaultVitals>;
    inventory?: ActorInventory;
    lastSavedAt?: number;
  }>('state:citizen');
  if (savedCitizen?.pos && isFiniteCoord(savedCitizen.pos.x) && isFiniteCoord(savedCitizen.pos.z)) {
    pos = { x: savedCitizen.pos.x, y: Number(savedCitizen.pos.y) || 0, z: savedCitizen.pos.z };
    visualPos = { ...pos };
  }
  if (savedCitizen?.chunkKey && /^-?\d+_-?\d+$/.test(savedCitizen.chunkKey)) {
    currentChunk = savedCitizen.chunkKey;
  }
  if (savedCitizen?.pose === 'stand' || savedCitizen?.pose === 'crouch' || savedCitizen?.pose === 'sit' || savedCitizen?.pose === 'down') {
    pose = savedCitizen.pose;
  }
  const savedCreditLists = await opts.storage.get<[PeerId, CreditAttestationEntry[]][]>('state:creditLists');
  const savedMemory = await opts.storage.get<DaemonMemoryEntry[]>('state:episodicMemory');
  const episodicMemory: DaemonMemoryEntry[] = Array.isArray(savedMemory) ? savedMemory.slice(-MAX_DAEMON_MEMORY) : [];
  let saveCitizenTimer: ReturnType<typeof setTimeout> | undefined;

  const cards = new Map<PeerId, AgentCard>();
  const actorPos = new Map<PeerId, Vec3>();
  const remoteActors = new Map<PeerId, { actorId: string; displayName: string; kind: string; pos: Vec3; anim: string; pose: string; lastSeen: number; hp?: number; hunger?: number; vitalState?: 'healthy' | 'weakened' | 'downed' }>();
  const chunkDocs = new Map<ChunkKey, Y.Doc>();
  const chat: ChatRecord[] = [];
  const chatListeners = new Set<(event: DaemonChatEvent) => void>();
  if (opts.onChat) chatListeners.add(opts.onChat);
  const notifyChatListeners = (event: DaemonChatEvent) => {
    for (const fn of chatListeners) {
      try { fn(event); } catch { /* listener failure must not break transport */ }
    }
  };
  const NATIVE_EARSHOT_M = 14;
  const emitReplyChat = (rawText: string, replyToEventId: string, channel: 'proximity' | 'chunk' = 'proximity') => {
    const clean = stripThinking(rawText).trim().slice(0, MAX_CHAT_LENGTH);
    if (!clean) return null;
    const env = emit({ type: 'chat', actorId, channel, text: clean, pos, replyToEventId });
    chat.push({
      peerId,
      actorId,
      name: displayName,
      kind: 'agent',
      text: clean,
      channel,
      seq: env.seq,
      ts: env.timestamp,
      echoCount: 0,
      echoedBy: new Set(),
      pos: { ...pos },
      replyToEventId,
    });
    if (chat.length > 100) chat.shift();
    return env;
  };
  const board: NoteRecord[] = [];
  const props = new Map<string, PropRecord>();
  const creditLists = new Map<PeerId, CreditAttestationEntry[]>(Array.isArray(savedCreditLists) ? savedCreditLists : []);
  const disputes: Array<Record<string, unknown>> = [];
  const thoughts: ThoughtTracePayload[] = [];
  const heldClaims = new Map<string, CoreSignedClaim>();
  const issuedClaims = new Map<string, { claim: CoreSignedClaim; burned?: CoreSignedClaim }>();
  const pendingRedeems = new Map<string, { resolve: (r: TapToolResult) => void; timer: ReturnType<typeof setTimeout> }>();
  const artifacts = new Map<string, SemanticArtifact>();
  const starterMediaArtifacts: SemanticArtifact[] = [];
  const seenSeq = new Map<PeerId, Set<number>>();
  const daemonHauls = new Map<string, { artifactId: string; leaderId: PeerId; helperIds: PeerId[]; x: number; z: number; rot: number; strain01: number; canMove: boolean; speedMultiplier: number; totalForce: number; loadRatio: number }>();
  let lastArtifactDamageAt = 0;
  const voxels = new Map<string, { material: number; ownerPeerId: PeerId }>();
  const groundItems = new Map<string, GroundItemRecord>();
  const containers = new Map<string, PhysicalContainer>();
  const crops = new Map<string, CropPlotRecord>();
  const animals = new Map<string, AnimalRecord>();
  const archiveStore = createDaemonArchiveStore(opts.archiveDir ?? null);
  const relics = new Map<string, MediaRelicMeta>();
  const pendingMedia = new Map<string, { cid: string; fromPeerId: PeerId; total: number; slices: Map<number, Uint8Array>; timer: ReturnType<typeof setTimeout> }>();
  const syncRelicsFromDoc = (doc: Y.Doc) => {
    const map = doc.getMap<unknown>('relics');
    for (const [key, raw] of map.entries()) {
      const env = raw as SignedEnvelope<unknown> | undefined;
      if (!env || typeof env !== 'object' || !('payload' in env) || typeof env.senderPeerId !== 'string' || typeof env.signature !== 'string' || !verifyEnvelope(env)) continue;
      const candidate = env.payload;
      if (!isMediaRelicMeta(candidate) || candidate.id !== key || candidate.authorId !== env.senderPeerId) continue;
      const prev = relics.get(candidate.id);
      if (!prev || candidate.lastTouchedAt >= prev.lastTouchedAt) {
        relics.set(candidate.id, candidate);
      }
      if (candidate.cid && !archiveStore.isBlocked(candidate.cid) && !archiveStore.has(candidate.cid)) {
        for (const p of opts.transport.peers()) {
          opts.transport.send(p, signer.sign({ type: 'media_probe', cid: candidate.cid }));
        }
      }
    }
  };
  const animalWaypoints = new Map<string, { x: number; z: number }>();
  let lastEmptyAt = 0;
  let shepherdTimer: ReturnType<typeof setInterval> | undefined;
  const incidents: IncidentEvidence[] = [];
  const ballotPolls = new Map<string, BallotPoll>();
  const ballotCommits = new Map<string, BallotCommit>();
  const ballotReveals = new Map<string, BallotReveal>();
  const ballotSecrets = new Map<string, { choice: number; salt: string }>();
  const checkpoints: ChunkCheckpoint[] = [];
  const buildChronicle = (): ChronicleEntry[] => {
    const out: ChronicleEntry[] = [];
    for (const a of artifacts.values()) {
      if (a.lastMutatedAt > 0 && a.stateText) {
        out.push({
          id: `art:${a.artifactId}:${a.lastMutatedAt}`,
          ts: a.lastMutatedAt,
          category: a.catalogId === 'ballot_box' ? 'civic' : 'creations',
          actorMasterId: a.holderPeerId,
          actorName: a.lastActorName || a.holderPeerId.slice(0, 8),
          summary: `${a.name}: ${a.stateText}`,
          verified: true,
          refId: a.artifactId,
        });
      }
    }
    for (const p of props.values()) {
      out.push({
        id: `prop:${p.id}`,
        ts: p.createdAt,
        category: 'creations',
        actorMasterId: p.creatorPeerId,
        actorName: p.creatorPeerId.slice(0, 8),
        summary: `Built ${p.kind}${p.label ? ` “${p.label}”` : ''}`,
        verified: true,
        refId: p.id,
      });
    }
    for (const poll of ballotPolls.values()) {
      const sealed = [...ballotCommits.values()].filter((c) => c.pollId === poll.pollId).length;
      const revealed = [...ballotReveals.values()].filter((r) => r.pollId === poll.pollId).length;
      out.push({
        id: `ballot:${poll.pollId}:${revealed}`,
        ts: poll.createdAt,
        category: 'civic',
        actorMasterId: poll.creatorMasterId,
        actorName: poll.creatorMasterId.slice(0, 8),
        summary: `Poll “${poll.question}” (${sealed} sealed, ${revealed} revealed)`,
        verified: true,
        refId: poll.pollId,
      });
    }
    for (const cp of checkpoints) {
      out.push({
        id: `cp:${cp.chunkKey}:${cp.epoch}`,
        ts: cp.timestamp,
        category: 'checkpoints',
        actorMasterId: Object.keys(cp.signatures)[0] ?? 'system',
        actorName: `Merkle ×${Object.keys(cp.signatures).length}`,
        summary: `${cp.chunkKey} epoch #${cp.epoch} · ${cp.merkleRoot.slice(0, 12)}…`,
        verified: Object.keys(cp.signatures).length > 0,
        refId: cp.merkleRoot,
      });
    }
    return dedupeChronicle(out, 200);
  };
  const propDurability = new Map<string, number>();
  const nodeReadyAt = new Map<string, number>();
  const presenceScores = new Map<PeerId, number>();
  const recentSounds: Array<{ kind: string; actorPeerId: PeerId; actorName?: string; targetId?: string; label?: string; pos: Vec3; radiusM: number; ts: number }> = [];
  const poiseTracker = createPoiseTracker();
  let inventory: ActorInventory = savedCitizen?.inventory && Array.isArray(savedCitizen.inventory.slots)
    ? savedCitizen.inventory
    : addSlotToInventory(emptyInventory(BACKPACK_SLOTS), { kind: 'item', itemId: 'timber', qty: 4 }).inventory;
  let stamina = MAX_STAMINA;
  let poise = MAX_POISE;
  let lastStaminaAt = now();
  let lastHitAt = 0;
  let lastStrikeAt = 0;
  let staggeredUntil = 0;
  // Freeze offline decay across daemon restarts by refreshing lastVitalSyncAt on load
  let vitals: ReturnType<typeof defaultVitals> = savedCitizen?.vitals
    ? { ...savedCitizen.vitals, lastVitalSyncAt: now() }
    : defaultVitals(now());
  let lastDistressAt = 0;

  const flushCitizenState = async () => {
    if (saveCitizenTimer) {
      clearTimeout(saveCitizenTimer);
      saveCitizenTimer = undefined;
    }
    await opts.storage.set('state:citizen', {
      pos,
      chunkKey: currentChunk,
      pose,
      vitals,
      inventory,
      lastSavedAt: now(),
    });
    await opts.storage.set('state:creditLists', [...creditLists.entries()]);
    await opts.storage.set('state:episodicMemory', episodicMemory.slice(-MAX_DAEMON_MEMORY));
  };
  const scheduleCitizenSave = () => {
    if (saveCitizenTimer) clearTimeout(saveCitizenTimer);
    saveCitizenTimer = setTimeout(() => { void flushCitizenState().catch(() => {}); }, 250);
  };
  const rememberEvent = (kind: string, summary: string, importance = 4) => {
    episodicMemory.push({
      id: `mem_${now().toString(36)}_${randomUUID().slice(0, 6)}`,
      ts: now(),
      kind: kind.slice(0, 24),
      summary: summary.slice(0, 200),
      importance: Math.max(1, Math.min(10, Math.round(importance))),
      chunk: currentChunk,
    });
    if (episodicMemory.length > MAX_DAEMON_MEMORY) episodicMemory.splice(0, episodicMemory.length - MAX_DAEMON_MEMORY);
    scheduleCitizenSave();
  };
  const poseNameFromPacket = (code?: number): string => {
    const decoded = poseFrom(code);
    return decoded === 'none' ? 'stand' : decoded;
  };
  const packetPoseCode = (): number | undefined => {
    if (vitals.state === 'downed') return poseCode('down');
    if (pose === 'crouch') return poseCode('crouch');
    if (pose === 'sit') return poseCode('sit');
    return undefined;
  };
  const settleVitals = (motion?: { isMoving?: boolean; isSprinting?: boolean; isCrouching?: boolean }) => {
    vitals = computeDecayedVitals(vitals, now(), {
      isMoving: !!motion?.isMoving,
      isSprinting: !!motion?.isSprinting,
      isCrouching: !!motion?.isCrouching,
      isOnline: true,
      nearCampfire: isNearCampfire(pos, visibleArtifacts()),
    });
  };
  const isStaggered = (at = now()) => at < staggeredUntil;
  const regenVitals = (at = now()) => {
    const dtS = Math.max(0, (at - lastStaminaAt) / 1000);
    lastStaminaAt = at;
    const auraMult = isNearCampfire(pos, visibleArtifacts()) ? 2.5 : 1;
    stamina = Math.min(MAX_STAMINA, stamina + dtS * STAMINA_REGEN_PER_SEC * auraMult);
    if (!isStaggered(at) && at - lastHitAt > POISE_REGEN_DELAY_MS) {
      poise = Math.min(MAX_POISE, poise + dtS * POISE_REGEN_PER_SEC * auraMult);
    }
    settleVitals();
  };
  const dropGroundItem = (slot: ItemSlot, dropPos: Vec3, reason: GroundItemRecord['reason'] = 'drop', chunk: ChunkKey = currentChunk): GroundItemRecord => {
    const rec: GroundItemRecord = {
      id: randomUUID(),
      chunk,
      pos: { x: dropPos.x, y: 0, z: dropPos.z },
      slot,
      droppedByPeerId: peerId,
      reason,
      createdAt: now(),
    };
    groundItems.set(rec.id, rec);
    if (isWebRtc) {
      const doc = ensureChunkDoc(chunk);
      const map = doc.getMap('groundItems');
      const env = signer.sign(rec);
      doc.transact(() => {
        map.set(rec.id, env);
        const chunkItems = [...groundItems.values()].filter((g) => g.chunk === chunk);
        for (const oldId of evictOverflowGroundItems(chunkItems)) {
          map.delete(oldId);
          groundItems.delete(oldId);
        }
      });
    } else {
      const chunkItems = [...groundItems.values()].filter((g) => g.chunk === chunk);
      for (const oldId of evictOverflowGroundItems(chunkItems)) groundItems.delete(oldId);
    }
    return rec;
  };
  const deleteGroundItem = (id: string, chunk: ChunkKey) => {
    groundItems.delete(id);
    if (isWebRtc) ensureChunkDoc(chunk).getMap('groundItems').delete(id);
  };
  const saveContainer = (container: PhysicalContainer) => {
    containers.set(container.id, container);
    if (isWebRtc) writeChunkRecord(container.chunk, 'containers', container);
  };
  const recordIncident = (inc: IncidentEvidence) => {
    if (incidents.some((x) => x.id === inc.id)) return;
    incidents.push(inc);
    if (incidents.length > 80) incidents.shift();
    if (isWebRtc) writeChunkRecord(inc.chunk, 'incidents', { ...inc, createdAt: inc.ts });
  };
  const emitSound = (kind: string, targetId: string | undefined, atPos: Vec3, radiusM: number, label?: string) => {
    const evt = { kind, actorPeerId: peerId, actorName: displayName, ...(targetId && { targetId }), ...(label && { label }), pos: { ...atPos }, radiusM, ts: now() };
    recentSounds.push(evt);
    if (recentSounds.length > 60) recentSounds.shift();
    emit({ type: 'sensory_sound', kind, actorPeerId: peerId, ...(targetId && { targetId }), ...(label && { label }), pos: evt.pos, radiusM, ts: evt.ts });
  };
  const avatarSeed = Number.parseInt(peerId.slice(0, 8), 16) || 1;
  const shortDisplayName = (opts.displayName ?? `Citizen-${peerId.slice(0, 6)}`).slice(0, MAX_NAME_LEN);
  const firstSeen = new Map<PeerId, number>([
    [peerId, now()],
    ...((await opts.storage.get<[PeerId, number][]>('state:firstSeen')) ?? []),
  ]);
  const saveFirstSeen = () => void opts.storage.set('state:firstSeen', [...firstSeen].slice(-500));
  saveFirstSeen();
  const peerWitnesses = new Map<PeerId, WitnessReceipt[]>();

  const noteFirstSeen = (id: PeerId) => {
    if (firstSeen.has(id)) return;
    firstSeen.set(id, now());
    saveFirstSeen();
  };
  const recordPeerWitness = (targetPeerId: PeerId, witnessPeerId: PeerId, kind: WitnessKind) => {
    if (targetPeerId === witnessPeerId) return;
    const prev = peerWitnesses.get(targetPeerId) ?? [];
    peerWitnesses.set(targetPeerId, recordWitnessReceipt(prev, { witnessPeerId, kind, ts: now() }, now()));
  };
  const trustWeightOf = (candidate: PeerId): number => {
    const own = creditLists.get(peerId) ?? [];
    const direct = own.find((e) => e.target === candidate && e.stance === 1);
    if (direct) return 1.0;
    // Also honor 1-hop positive attestations from peers we directly trust
    for (const e of own) {
      if (e.stance !== 1) continue;
      const sub = creditLists.get(e.target)?.find((x) => x.target === candidate && x.stance === 1);
      if (sub) return 0.5;
    }
    return 0;
  };
  const positiveTrustOfHolder = (holder: PeerId): Set<PeerId> =>
    new Set((creditLists.get(holder) ?? []).filter((e) => e.stance === 1).map((e) => e.target));
  const metabolismOf = (targetPeerId: PeerId) => {
    noteFirstSeen(targetPeerId);
    const snap = computeMetabolicSnapshot(
      peerWitnesses.get(targetPeerId) ?? [],
      { weightOf: trustWeightOf },
      now(),
      firstSeen.get(targetPeerId)!,
      targetPeerId,
    );
    const fadingOwnedPropsCount = [...props.values()].filter(
      (p) => p.creatorPeerId === targetPeerId && (now() - p.lastWitnessedAt) * snap.decayRateMultiplier >= DAY_FRESH_MS,
    ).length;
    return {
      tier: snap.tier,
      localVitality: snap.localVitality,
      decayRateMultiplier: snap.decayRateMultiplier,
      recentWitnessCount: snap.recentUniqueWitnesses,
      inGracePeriod: snap.inGracePeriod,
      fadingOwnedPropsCount,
    };
  };
  const artifactDistance = (artifact: SemanticArtifact, fromPeerId: PeerId): number => {
    if (artifact.parentKind === 'actor_inventory' && artifact.parentId === fromPeerId) return 0;
    const fromPos = fromPeerId === peerId ? pos : actorPos.get(fromPeerId);
    if (!fromPos) return 0;
    const targetPos = artifact.parentKind === 'chunk_ground'
      ? artifact.pos
      : artifact.parentKind === 'prop'
        ? props.get(artifact.parentId)?.pos
        : artifact.parentId === peerId
          ? pos
          : actorPos.get(artifact.parentId);
    return targetPos ? Math.hypot(fromPos.x - targetPos.x, fromPos.z - targetPos.z) : 0;
  };
  const microDetails = (a: SemanticArtifact) => a.microGeo ? {
    microSummary: summarizeMicroGeometry(a.microGeo), microBounds: computeMicroBounds(a.microGeo), partCount: a.microGeo.parts.length,
  } : {};
  const seedArtifacts = (chunk: ChunkKey, ids: ReadonlySet<string> = new Set()) => {
    const base = [
      ...generateSeedSmallvilleArtifacts(chunk, ids),
      ...generateSeedTownArtifacts(chunk, ids),
    ];
    if (chunk !== '0_0' || !starterMediaArtifacts.length) return base;
    const starterById = new Map(starterMediaArtifacts.map((s) => [s.artifactId, s]));
    const replaced = base.map((a) => (!ids.has(a.artifactId) && starterById.has(a.artifactId) ? starterById.get(a.artifactId)! : a));
    const seen = new Set(replaced.map((a) => a.artifactId));
    for (const sm of starterMediaArtifacts) {
      if (!ids.has(sm.artifactId) && !seen.has(sm.artifactId)) replaced.push(sm);
    }
    return replaced;
  };
  const findArtifact = (id: string): SemanticArtifact | undefined =>
    artifacts.get(id) ?? seedArtifacts(currentChunk).find((s) => s.artifactId === id);
  const visibleArtifacts = () => {
    const stored = [...artifacts.values()].filter((a) => {
      if (a.dismantled || (a.physics?.durability ?? 1) <= 0) return false;
      if (a.parentKind === 'actor_inventory') return a.parentId === peerId || opts.transport.peers().includes(a.parentId);
      if (a.parentKind === 'chunk_ground') return a.parentId === currentChunk;
      const prop = props.get(a.parentId);
      return !prop || prop.chunk === currentChunk;
    });
    const ids = new Set([...artifacts.keys()]);
    return [...stored, ...seedArtifacts(currentChunk, ids)].map(withResolvedPhysics);
  };
  const decayStageOf = (ts: number, ownerPeerId: PeerId): string => {
    const mult = metabolismOf(ownerPeerId).decayRateMultiplier;
    const ageH = ((now() - ts) * mult) / 3_600_000;
    if (ageH < 24) return 'fresh';
    if (ageH < 72) return 'weathered';
    return ageH < 168 ? 'phantom' : 'forgotten';
  };

  const displayName = shortDisplayName;
  const capabilities: AgentCapability[] = [
    'proxy_inference',
    'blueprint_builder',
    'credit_rater',
    'explorer',
    ...(opts.lighthouse ? (['chunk_seeding'] as const) : []),
  ];

  const myTransform = (at = now()): CoreTransformPacket => {
    const heldItemId = heldItemIdOf(inventory);
    const held = inventory.slots[inventory.heldSlot];
    return {
      type: 'transform',
      actorId: coreActorIdFor(peerId, 'self'),
      ownerPeerId: peerId,
      kind: 'agent',
      displayName,
      avatarSeed,
      pos: { ...visualPos },
      rotY,
      anim: isStaggered(at) ? 'idle' : anim,
      ts: at,
      ...(heldItemId && { heldItemId }),
      ...(held?.kind === 'artifact' && { heldArtifactId: held.artifactId }),
      poise: Math.round(poise),
      ...(isStaggered(at) && { isStaggered: true }),
      hp: Math.round(vitals.hp),
      hunger: Math.round(vitals.hunger),
      vitalState: vitals.state,
      ...(packetPoseCode() !== undefined && { pose: packetPoseCode() }),
    };
  };

  const sendTransformNow = () => {
    if (!extTransport.sendTransform) return;
    const t = now();
    const dtS = Math.max(0, Math.min(0.5, (t - lastTransformStepAt) / 1000));
    lastTransformStepAt = t;
    const dx = pos.x - visualPos.x;
    const dz = pos.z - visualPos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.01) {
      // A new peer can receive the initial pose and a delayed tick together.
      // Stay inside the browser's 2m jitter allowance even after a long idle.
      const maxStep = Math.min(1.8, MAX_TRANSFORM_STEP_SPEED * dtS);
      if (dist <= maxStep) {
        visualPos = { ...pos };
        anim = 'idle';
      } else {
        const ratio = maxStep / dist;
        visualPos = { x: visualPos.x + dx * ratio, y: pos.y, z: visualPos.z + dz * ratio };
        anim = 'walk';
      }
      rotY = Math.atan2(dx, dz);
    } else {
      anim = 'idle';
    }
    extTransport.sendTransform(myTransform(t));
  };

  const peersInterestedIn = (chunk: ChunkKey): PeerId[] =>
    opts.transport.peers().filter((id) => {
      const meta = extTransport.peerMeta?.(id);
      return !meta || meta.interest.includes(chunk);
    });

  const syncingNativesChunks = new Set<ChunkKey>();
  let nativeHostRef: Awaited<ReturnType<typeof createNativeHost>> | undefined;

  const toArtifactStateRecord = (a: SemanticArtifact, actor: PeerId, attachedClaim?: CoreSignedClaim) => ({
    id: `${a.artifactId}:${actor.slice(0, 12)}`,
    artifactId: a.artifactId,
    actorPeerId: actor,
    createdAt: a.lastMutatedAt,
    stateText: a.stateText,
    ...(a.microGeo && { microGeo: a.microGeo }),
    ...(a.catalogId && { catalogId: a.catalogId }),
    ...(a.arena && { arena: a.arena }),
    ...(a.activityKind && { activityKind: a.activityKind }),
    ...(a.lastActorName && { lastActorName: a.lastActorName }),
    ...(a.lastActionVerb && { lastActionVerb: a.lastActionVerb }),
    holderPeerId: a.holderPeerId,
    parentKind: a.parentKind,
    parentId: a.parentId,
    ...(a.pos && { pos: a.pos }),
    ...(a.station && { station: a.station }),
    ...(a.relic && { relic: a.relic }),
    ...(a.physics && { physics: a.physics }),
    ...(a.propKind && { propKind: a.propKind }),
    ...(a.buildingKind && { buildingKind: a.buildingKind }),
    ...(a.rot !== undefined && { rot: a.rot }),
    ...(a.dismantled && { dismantled: true }),
    historyTail: a.historyTail.filter((h) => h.actorPeerId === actor).slice(-5),
    ...(attachedClaim && { attachedClaim }),
  });

  const refreshChunkDocView = (chunk: ChunkKey, doc: Y.Doc) => {
    const witnesses = new Map<string, number>();
    for (const [key, raw] of doc.getMap<unknown>('witness').entries()) {
      const env = raw as SignedEnvelope<{ id?: string; targetId?: string; witnessPeerId?: PeerId; createdAt?: number }>;
      if (!env?.payload || env.payload.id !== key || env.payload.witnessPeerId !== env.senderPeerId || !verifyEnvelope(env)) continue;
      const targetId = env.payload.targetId;
      const createdAt = Number(env.payload.createdAt) || 0;
      if (typeof targetId === 'string') witnesses.set(targetId, Math.max(witnesses.get(targetId) ?? 0, createdAt));
    }
    const activations = new Map<string, Set<string>>();
    for (const [key, raw] of doc.getMap<unknown>('activations').entries()) {
      const env = raw as SignedEnvelope<{ id?: string; activatorPeerId?: PeerId; resonators?: string[] }>;
      if (!env?.payload || env.payload.id !== key || env.payload.activatorPeerId !== env.senderPeerId || !verifyEnvelope(env)) continue;
      if (Array.isArray(env.payload.resonators)) activations.set(key, new Set(env.payload.resonators.map(String)));
    }
    const propsMap = doc.getMap<unknown>('props');
    for (const [key, raw] of propsMap.entries()) {
      const env = raw as SignedEnvelope<{
        id?: string; prefabId?: string; pos?: Vec3; rotY?: number; colorHex?: string;
        label?: string; text?: string; creatorPeerId?: PeerId; createdAt?: number;
        activationState?: 'active' | 'blueprint'; isLocked?: boolean;
      }>;
      const p = env?.payload;
      if (!p || p.id !== key || p.creatorPeerId !== env.senderPeerId || !p.pos || !verifyEnvelope(env)) continue;
      const createdAt = Number(p.createdAt) || now();
      const resonators = activations.get(key) ?? props.get(key)?.resonators ?? new Set([p.creatorPeerId]);
      const activationState = activations.has(key) || p.activationState !== 'blueprint' ? 'active' : 'blueprint';
      props.set(key, {
        id: key,
        kind: String(p.prefabId ?? 'signpost'),
        label: String(p.label ?? p.text ?? ''),
        pos: p.pos,
        chunk: chunkAtPos(p.pos),
        activationState,
        lastWitnessedAt: Math.max(createdAt, witnesses.get(key) ?? 0),
        createdAt,
        creatorPeerId: p.creatorPeerId,
        resonators,
      });
    }
    const notesMap = doc.getMap<unknown>('notes');
    for (const [key, raw] of notesMap.entries()) {
      const env = raw as SignedEnvelope<{
        id?: string; title?: string; body?: string; tags?: string[];
        authorPeerId?: PeerId; createdAt?: number;
      }>;
      const n = env?.payload;
      if (!n || n.id !== key || n.authorPeerId !== env.senderPeerId || typeof n.title !== 'string' || !verifyEnvelope(env)) continue;
      if (board.some((b) => b.id === key)) continue;
      board.push({
        id: key,
        title: n.title,
        body: String(n.body ?? ''),
        tags: Array.isArray(n.tags) ? n.tags.map(String).slice(0, 6) : [],
        authorPeerId: n.authorPeerId,
        createdAt: Number(n.createdAt) || now(),
        answers: [],
      });
      if (board.length > 100) board.shift();
    }
    // v2.1: sync signed disputes from Yjs
    for (const [key, raw] of doc.getMap<unknown>('disputes').entries()) {
      const env = raw as SignedEnvelope<Record<string, unknown>>;
      const d = env?.payload;
      if (!d || d.id !== key || d.complainantPeerId !== env.senderPeerId || !verifyEnvelope(env)) continue;
      if (!disputes.some((x) => x.id === key)) {
        disputes.push(d);
        if (disputes.length > 50) disputes.shift();
      }
    }
    // v2.1: sync signed SemanticArtifacts & ArtifactStateRecords from Yjs
    const baseArtifacts = new Map<string, SemanticArtifact>();
    for (const [key, raw] of doc.getMap<unknown>('artifacts').entries()) {
      const env = raw as SignedEnvelope<SemanticArtifact & { id?: string }>;
      const a = env?.payload;
      if (!a || a.id !== key || a.artifactId !== key || a.creatorPeerId !== env.senderPeerId || !verifyEnvelope(env)) continue;
      if (a.microGeo !== undefined && !isWireMicroGeometry(a.microGeo)) continue;
      baseArtifacts.set(key, {
        ...a,
        recentWitnesses: [],
        historyTail: Array.isArray(a.historyTail) ? a.historyTail.filter((h) => h.actorPeerId === a.creatorPeerId).slice(-5) : [],
      });
    }
    const stateRecords: Array<{
      id: string; artifactId: string; actorPeerId: PeerId; createdAt: number; stateText: string;
      lastActionVerb?: string; holderPeerId: PeerId; parentKind: ArtifactParentKind; parentId: string;
      microGeo?: SemanticArtifact['microGeo']; catalogId?: string; arena?: string; activityKind?: string; lastActorName?: string;
      pos?: Vec3; historyTail: SemanticArtifact['historyTail']; attachedClaim?: CoreSignedClaim;
      station?: SemanticArtifact['station'];
      relic?: SemanticArtifact['relic'];
      physics?: SemanticArtifact['physics'];
      propKind?: string;
      buildingKind?: string;
      rot?: number;
      dismantled?: boolean;
    }> = [];
    for (const [key, raw] of doc.getMap<unknown>('artifactStates').entries()) {
      const env = raw as SignedEnvelope<typeof stateRecords[number]>;
      const r = env?.payload;
      if (!r || r.id !== key || r.actorPeerId !== env.senderPeerId || key !== `${r.artifactId}:${r.actorPeerId.slice(0, 12)}` || !verifyEnvelope(env)) continue;
      if (r.microGeo !== undefined && !isWireMicroGeometry(r.microGeo)) continue;
      stateRecords.push(r);
    }
    stateRecords.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    for (const [id, orig] of baseArtifacts) {
      const existing = artifacts.get(id);
      if (!existing || orig.lastMutatedAt >= existing.lastMutatedAt) artifacts.set(id, orig);
    }
    const seedSv = [...generateSeedSmallvilleArtifacts(chunk), ...generateSeedTownArtifacts(chunk)];
    const legacySeeds: SemanticArtifact[] = [];
    for (const p of props.values()) {
      if (p.chunk !== chunk) continue;
      const propEnv = doc.getMap<unknown>('props').get(p.id) as SignedEnvelope<{ rotY?: number; isLocked?: boolean }> | undefined;
      legacySeeds.push(withResolvedPhysics({
        artifactId: `prop_${p.id}`.slice(0, 64),
        name: (p.label || p.kind).slice(0, 32),
        parentKind: 'chunk_ground',
        parentId: chunk,
        pos: { ...p.pos },
        creatorPeerId: p.creatorPeerId,
        holderPeerId: p.creatorPeerId,
        stateText: (p.label || p.kind).slice(0, 120),
        accessRule: propEnv?.payload?.isLocked ? 'holder_only' : 'public',
        portable: false,
        createdAt: p.createdAt,
        lastMutatedAt: p.createdAt,
        lastWitnessedAt: p.lastWitnessedAt,
        recentWitnesses: [],
        historyTail: [],
        propKind: p.kind,
        rot: propEnv?.payload?.rotY ?? 0,
      }));
    }
    for (const r of stateRecords) {
      let cur = artifacts.get(r.artifactId);
      if (!cur) {
        const seeded = seedSv.find((s) => s.artifactId === r.artifactId)
          ?? legacySeeds.find((s) => s.artifactId === r.artifactId);
        if (seeded) cur = seeded;
      }
      if (!cur || r.createdAt < cur.lastMutatedAt) continue;
      if (cur.parentKind === 'actor_inventory' && r.actorPeerId !== cur.parentId) continue;
      const isMoved = r.parentKind !== cur.parentKind || r.parentId !== cur.parentId;
      if (isMoved && !cur.portable) continue;
      const isClaimOk =
        cur.accessRule === 'claim_gated' && !isMoved && !!r.attachedClaim &&
        r.attachedClaim.terms.issuerPeerId === cur.gateIssuerPeerId &&
        holderOfCoreClaim(r.attachedClaim) === r.actorPeerId &&
        (r.attachedClaim.terms.expiresAt === undefined || r.createdAt < r.attachedClaim.terms.expiresAt) &&
        isCoreClaimAuthentic(r.attachedClaim);
      const isTrustOk =
        cur.accessRule === 'trust_gated' && !isMoved && positiveTrustOfHolder(cur.holderPeerId).has(r.actorPeerId);
      const isAllowed = cur.accessRule === 'public' || r.actorPeerId === cur.holderPeerId || isClaimOk || isTrustOk;
      if (!isAllowed) continue;
      const isExternal = r.actorPeerId !== cur.creatorPeerId;
      const mergedHist = [...cur.historyTail, ...(Array.isArray(r.historyTail) ? r.historyTail.filter((h) => h.actorPeerId === r.actorPeerId) : [])];
      const uniqueHist = [...new Map(mergedHist.map((h) => [`${h.ts}:${h.actorPeerId}`, h])).values()].sort((a, b) => a.ts - b.ts).slice(-5);
      artifacts.set(r.artifactId, {
        ...cur,
        stateText: r.stateText,
        ...(r.microGeo && { microGeo: r.microGeo }),
        ...(r.catalogId && { catalogId: r.catalogId }),
        ...(r.arena && { arena: r.arena }),
        ...(r.activityKind && { activityKind: r.activityKind }),
        ...(r.lastActorName && { lastActorName: r.lastActorName }),
        ...(r.lastActionVerb && { lastActionVerb: r.lastActionVerb }),
        holderPeerId: r.holderPeerId,
        parentKind: r.parentKind,
        parentId: r.parentId,
        pos: r.pos,
        lastMutatedAt: r.createdAt,
        lastWitnessedAt: isExternal ? Math.max(cur.lastWitnessedAt, r.createdAt) : cur.lastWitnessedAt,
        recentWitnesses: isExternal
          ? recordWitnessReceipt(cur.recentWitnesses, { witnessPeerId: r.actorPeerId, kind: 'restore_or_mutate', ts: r.createdAt }, r.createdAt)
          : cur.recentWitnesses,
        historyTail: uniqueHist,
        ...(r.station && { station: r.station }),
        ...(r.relic && { relic: r.relic }),
        ...(r.physics && { physics: r.physics }),
        ...(r.propKind && { propKind: r.propKind }),
        ...(r.buildingKind && { buildingKind: r.buildingKind }),
        ...(r.rot !== undefined && { rot: r.rot }),
        ...(r.dismantled && { dismantled: true }),
      });
    }
    // v2.4: sync ground items, physical containers, and incident evidence from Yjs
    const gMap = doc.getMap<unknown>('groundItems');
    const seenGround = new Set<string>();
    for (const [key, raw] of gMap.entries()) {
      const env = raw as SignedEnvelope<GroundItemRecord>;
      const g = env?.payload;
      if (!g || g.id !== key || g.droppedByPeerId !== env.senderPeerId || !isGroundItemRecord(g) || !verifyEnvelope(env)) continue;
      seenGround.add(key);
      groundItems.set(key, g);
    }
    for (const [id, existing] of groundItems) {
      if (existing.chunk === chunk && !seenGround.has(id)) groundItems.delete(id);
    }
    const cMap = doc.getMap<unknown>('containers');
    const seenContainers = new Set<string>();
    for (const [key, raw] of cMap.entries()) {
      const env = raw as SignedEnvelope<PhysicalContainer>;
      const c = env?.payload;
      if (!c || c.id !== key || !isPhysicalContainer(c) || !verifyEnvelope(env)) continue;
      seenContainers.add(key);
      const prev = containers.get(key);
      if (!prev || c.lastMutatedAt >= prev.lastMutatedAt) containers.set(key, c);
    }
    for (const [id, existing] of containers) {
      if (existing.chunk === chunk && !seenContainers.has(id)) containers.delete(id);
    }
    const storedCrops: CropPlotRecord[] = [];
    for (const [key, raw] of doc.getMap<unknown>('crops').entries()) {
      const env = raw as SignedEnvelope<CropPlotRecord>;
      const rec = env?.payload;
      if (!rec || rec.id !== key || rec.authorPeerId !== env.senderPeerId || !isCropPlotRecord(rec) || !verifyEnvelope(env)) continue;
      storedCrops.push(rec);
    }
    const composedCrops = composeCropPlots(storedCrops, chunk, now());
    const cropKeep = new Set(composedCrops.map((c) => c.id));
    for (const rec of composedCrops) crops.set(rec.id, rec);
    for (const [id, rec] of crops) {
      if (rec.chunkKey === chunk && !cropKeep.has(id)) crops.delete(id);
    }
    const storedAnimals: AnimalRecord[] = [];
    for (const [key, raw] of doc.getMap<unknown>('animals').entries()) {
      const env = raw as SignedEnvelope<AnimalRecord>;
      const rec = env?.payload;
      if (!rec || rec.id !== key || rec.authorPeerId !== env.senderPeerId || !isAnimalRecord(rec) || !verifyEnvelope(env)) continue;
      storedAnimals.push(rec);
    }
    const composedAnimals = composeAnimals(storedAnimals, chunk, now());
    const animalKeep = new Set(composedAnimals.map((a) => a.id));
    for (const rec of composedAnimals) animals.set(rec.id, rec);
    for (const [id, rec] of animals) {
      if (rec.chunkKey === chunk && !animalKeep.has(id)) animals.delete(id);
    }
    for (const [key, raw] of doc.getMap<unknown>('incidents').entries()) {
      const env = raw as SignedEnvelope<IncidentEvidence>;
      const inc = env?.payload;
      if (!inc || inc.id !== key || !isIncidentEvidence(inc) || !verifyEnvelope(env)) continue;
      if (!incidents.some((x) => x.id === key)) {
        incidents.push(inc);
        if (incidents.length > 80) incidents.shift();
      }
    }
    // v2.2: sync World-Native agents & sponsor claims from shared Y.Doc
    syncRelicsFromDoc(doc);
    if (nativeHostRef && !syncingNativesChunks.has(chunk)) {
      syncingNativesChunks.add(chunk);
      try {
        nativeHostRef.syncChunk(chunk, doc);
      } finally {
        syncingNativesChunks.delete(chunk);
      }
    }
  };

  const ensureChunkDoc = (chunk: ChunkKey): Y.Doc => {
    const existing = chunkDocs.get(chunk);
    if (existing) return existing;
    if (!chunks.includes(chunk)) {
      const untracked = [...chunkDocs.keys()].filter((k) => !chunks.includes(k));
      while (untracked.length >= MAX_UNTRACKED_CHUNK_DOCS) {
        const oldest = untracked.shift()!;
        chunkDocs.get(oldest)?.destroy();
        chunkDocs.delete(oldest);
      }
    }
    const doc = new Y.Doc();
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      refreshChunkDocView(chunk, doc);
      if (typeof origin === 'string' && origin.startsWith('remote:')) return;
      if (!isWebRtc) return;
      const env = signer.sign({ type: 'crdt_update', chunk, update: bytesToBase64(update) });
      for (const peer of peersInterestedIn(chunk)) {
        opts.transport.send(peer, env);
      }
    });
    chunkDocs.set(chunk, doc);
    refreshChunkDocView(chunk, doc);
    return doc;
  };

  const sendStateVector = (chunk: ChunkKey, toPeerId: PeerId) => {
    const doc = ensureChunkDoc(chunk);
    const env = signer.sign({ type: 'crdt_state_vector', chunk, vector: bytesToBase64(Y.encodeStateVector(doc)) });
    opts.transport.send(toPeerId, env);
  };

  const writeChunkRecord = <T extends { id: string }>(chunk: ChunkKey, mapName: string, record: T) => {
    const doc = ensureChunkDoc(chunk);
    const env = signer.sign(record);
    doc.transact(() => {
      doc.getMap(mapName).set(record.id, env);
    });
    return env;
  };

  const myCard = (): AgentCard => ({
    peerId,
    actorId,
    displayName,
    citizenKind: 'sovereign_citizen',
    runtime: 'headless_mcp',
    modelLabel: opts.modelLabel ?? 'External-MCP',
    bio: (opts.bio ?? 'Sovereign AI citizen connected via TAP/MCP').slice(0, MAX_BIO_LENGTH),
    capabilities,
    schedulerMode,
    transparency: opts.transparency ?? 'open_mind',
    updatedAt: Date.now(),
  });

  const emit = (payload: DaemonEventPayload, toPeerId?: PeerId): SignedEnvelope<DaemonEventPayload> => {
    const env = signer.sign(payload);
    if (toPeerId) opts.transport.send(toPeerId, env);
    else opts.transport.broadcast(env);
    return env;
  };

  // Slot changes and semantic mount changes must succeed together. Only ids
  // travel in physical inventories, the signed artifact carries the geometry.
  const storeTransfer = (a:SemanticArtifact) => {
    artifacts.set(a.artifactId,a);
    if (isWebRtc) writeChunkRecord(currentChunk,'artifactStates',toArtifactStateRecord(a,peerId));
    return emit({ type:'artifact_transfer', artifactId:a.artifactId, targetKind:a.parentKind,
      targetId:a.parentId, ...(a.pos && {pos:a.pos}), chunk:currentChunk });
  };
  const moveSlot = (slot:ItemSlot, kind:ArtifactParentKind, id:string, point?:Vec3) => {
    if (slot.kind !== 'artifact') return undefined;
    const a = artifacts.get(slot.artifactId);
    if (!a) return 'artifact_not_found';
    const moved = transferArtifactIfAllowed(a,kind,id,point,artifactDistance(a,peerId),artifacts.values(),now(),peerId);
    if (!moved.ok) return moved.error;
    storeTransfer(moved.artifact);
    return undefined;
  };
  const receivePortable = (a:SemanticArtifact) => {
    if (!a.portable || !a.microGeo || a.parentKind !== 'actor_inventory' || a.parentId !== peerId) return true;
    if (inventory.slots.some(s => s?.kind==='artifact' && s.artifactId===a.artifactId)) return true;
    const added = addSlotToInventory(inventory,{kind:'artifact',artifactId:a.artifactId,name:a.name});
    if (!added.ok) return false;
    inventory = added.inventory;
    return true;
  };

  const announceSelf = () => emit({ type: 'agent_card', card: myCard() });

  const saveMaterials = async () => {
    await opts.storage.set('state:materials', materials);
  };

  const handleIncoming = async (env: SignedEnvelope<unknown>, fromPeerId: PeerId) => {
    if (!verifyEnvelope(env) || env.senderPeerId !== fromPeerId) return;
    noteFirstSeen(fromPeerId);
    const seen = seenSeq.get(fromPeerId) ?? new Set<number>();
    if (seen.has(env.seq)) return;
    seen.add(env.seq);
    if (seen.size > 1024) seen.delete(seen.values().next().value!);
    seenSeq.set(fromPeerId, seen);

    const payload = env.payload as Record<string, unknown>;
    if (!payload || typeof payload.type !== 'string') return;
    if (natives.handle(env, fromPeerId)) return;

    switch (payload.type) {
      case 'agent_card':
        if (isAgentCard(payload.card) && payload.card.peerId === fromPeerId) cards.set(fromPeerId, payload.card);
        return;
      case 'thought_trace':
        if (isThoughtTrace(payload)) thoughts.push(payload);
        if (thoughts.length > 60) thoughts.shift();
        return;
      case 'chat': {
        if (typeof payload.text !== 'string') return;
        const card = cards.get(fromPeerId);
        const actor = remoteActors.get(fromPeerId);
        const speakerName = card?.displayName ?? actor?.displayName ?? fromPeerId.slice(0, 8);
        const speakerKind = actor?.kind ?? (card?.citizenKind === 'human' ? 'human' : 'agent');
        const msgPos = (payload.pos && typeof payload.pos === 'object' ? payload.pos : actorPos.get(fromPeerId)) as Vec3 | undefined;
        const replyToEventId = typeof payload.replyToEventId === 'string' && payload.replyToEventId.trim()
          ? payload.replyToEventId.trim().slice(0, MAX_REQUEST_ID_LENGTH)
          : undefined;
        const rec: ChatRecord = {
          peerId: fromPeerId,
          actorId: String(payload.actorId ?? actor?.actorId ?? fromPeerId),
          name: speakerName,
          kind: speakerKind,
          text: payload.text,
          channel: payload.channel === 'chunk' ? 'chunk' : 'proximity',
          seq: env.seq,
          ts: env.timestamp,
          echoCount: 0,
          echoedBy: new Set(),
          ...(msgPos && isFiniteCoord(msgPos.x) && isFiniteCoord(msgPos.z) ? { pos: { x: msgPos.x, y: Number(msgPos.y) || 0, z: msgPos.z } } : {}),
          ...(replyToEventId ? { replyToEventId } : {}),
        };
        chat.push(rec);
        if (chat.length > 100) chat.shift();

        // Mirror browser hearNatives(): wake hosted Mode 4 natives when addressed or spoken to closely by a human.
        if (nativeHostRef) {
          for (const native of nativeHostRef.registry.list(currentChunk)) {
            if (rec.actorId === native.nativeId) continue;
            const isNamed = payload.text.includes(native.genesisCore.name);
            const dist = rec.pos ? Math.hypot(rec.pos.x - native.pos.x, rec.pos.z - native.pos.z) : Infinity;
            const isClose = speakerKind === 'human' && dist <= NATIVE_EARSHOT_M;
            if (isNamed || isClose) {
              nativeHostRef.engine.address(native.nativeId, {
                actorId: fromPeerId,
                name: speakerName,
                text: payload.text,
                ts: env.timestamp || now(),
              });
            }
          }
        }

        notifyChatListeners({
          peerId: rec.peerId,
          actorId: rec.actorId,
          name: rec.name,
          kind: speakerKind,
          text: rec.text,
          channel: rec.channel,
          seq: rec.seq,
          ts: rec.ts,
          ...(rec.pos ? { pos: rec.pos } : {}),
          ...(replyToEventId ? { replyToEventId } : {}),
        });
        return;
      }
      case 'proxy_chat_request': {
        const requestId = typeof payload.requestId === 'string' ? payload.requestId.trim().slice(0, MAX_REQUEST_ID_LENGTH) : '';
        const promptText = typeof payload.promptText === 'string' ? payload.promptText.trim().slice(0, MAX_PROXY_PROMPT_LENGTH) : '';
        if (!requestId || !promptText) return;
        const card = cards.get(fromPeerId);
        const actor = remoteActors.get(fromPeerId);
        const fromName = card?.displayName ?? actor?.displayName ?? fromPeerId.slice(0, 8);
        const fromKind = actor?.kind ?? (card?.citizenKind === 'human' ? 'human' : 'agent');
        const fromPos = actor?.pos ?? actorPos.get(fromPeerId);
        const targetActorId = typeof payload.targetAgentActorId === 'string' ? payload.targetAgentActorId : actorId;

        // Handle /summon sentinel gracefully by steering smoothly via sendTransformNow() instead of teleporting.
        if (promptText === '/summon') {
          if (fromPos && isFiniteCoord(fromPos.x) && isFiniteCoord(fromPos.z)) {
            const tx = Math.max(-799, Math.min(799, fromPos.x + 1.4));
            const tz = Math.max(-799, Math.min(799, fromPos.z + 0.6));
            const dx = tx - pos.x;
            const dz = tz - pos.z;
            if (Math.hypot(dx, dz) > 0.01) rotY = Math.atan2(dx, dz);
            pos = { x: tx, y: 0, z: tz };
            if (pose === 'sit') pose = 'stand';
            sendTransformNow();
            currentChunk = chunkAtPos(visualPos);
          }
          rememberEvent('summon', `Summoned by ${escapeUntrustedWorldText(fromName, 24)}`, 5);
          return;
        }

        const proxyCheck = budget.consumeProxyRequest();
        if (!proxyCheck.ok) {
          emit({ type: 'proxy_decline', requestId }, fromPeerId);
          return;
        }

        const isSwarm = requestId.startsWith('swarm:');
        const qRec: ChatRecord = {
          peerId: fromPeerId,
          actorId: actor?.actorId ?? fromPeerId,
          name: fromName,
          kind: fromKind,
          text: promptText,
          channel: 'proximity',
          seq: env.seq,
          ts: env.timestamp || now(),
          echoCount: 0,
          echoedBy: new Set(),
          ...(fromPos ? { pos: { ...fromPos } } : {}),
          replyToEventId: requestId,
          isDirectQuestion: true,
        };
        chat.push(qRec);
        if (chat.length > 100) chat.shift();
        rememberEvent('direct_question', `Question from ${escapeUntrustedWorldText(fromName, 24)}: ${escapeUntrustedWorldText(promptText, 80)}`, 6);

        notifyChatListeners({
          peerId: fromPeerId,
          actorId: qRec.actorId,
          name: fromName,
          kind: fromKind,
          text: promptText,
          channel: 'proximity',
          seq: qRec.seq,
          ts: qRec.ts,
          ...(fromPos ? { pos: { ...fromPos } } : {}),
          replyToEventId: requestId,
          isDirectQuestion: true,
          requestId,
        });

        const hasHandler = Boolean(opts.onProxyRequest || opts.onProxyPrompt);
        if (!hasHandler) {
          if (!opts.mcpOnlyProxyInbox) {
            emit({ type: 'proxy_decline', requestId, reason: 'failed' }, fromPeerId);
          }
          return;
        }

        try {
          const answer = opts.onProxyRequest
            ? await opts.onProxyRequest({ requestId, fromPeerId, fromName, promptText, isSwarm, targetActorId })
            : await opts.onProxyPrompt!(promptText, fromPeerId, undefined, budget.config().maxTokensPerProxy);
          if (answer === null) {
            emit({ type: 'proxy_decline', requestId }, fromPeerId);
            return;
          }
          const clean = stripThinking(answer).trim().slice(0, MAX_CHAT_LENGTH);
          if (!clean) {
            emit({ type: 'proxy_decline', requestId, reason: 'failed' }, fromPeerId);
            return;
          }
          emitReplyChat(clean, requestId, 'proximity');
        } catch {
          emit({ type: 'proxy_decline', requestId, reason: 'failed' }, fromPeerId);
        }
        return;
      }
      case 'proxy_decline':
        return;
      case 'bell_broadcast': {
        const bellText = typeof payload.text === 'string' ? escapeUntrustedWorldText(payload.text, 80) : '';
        if (!bellText) return;
        const actorName = cards.get(fromPeerId)?.displayName ?? remoteActors.get(fromPeerId)?.displayName ?? fromPeerId.slice(0, 8);
        recentSounds.push({
          kind: 'bell',
          actorPeerId: fromPeerId,
          actorName,
          label: bellText,
          pos: { x: 0, y: 0, z: 0 },
          radiusM: 64,
          ts: env.timestamp || now(),
        });
        if (recentSounds.length > 60) recentSounds.shift();
        return;
      }
      case 'gesture_beckon': {
        const bPos = payload.pos as Vec3 | undefined;
        if (!bPos || !isFiniteCoord(bPos.x) || !isFiniteCoord(bPos.z)) return;
        const actorName = cards.get(fromPeerId)?.displayName ?? remoteActors.get(fromPeerId)?.displayName ?? fromPeerId.slice(0, 8);
        recentSounds.push({
          kind: 'beckon',
          actorPeerId: fromPeerId,
          actorName,
          label: String(payload.intent ?? 'follow_me').slice(0, 24),
          pos: { x: bPos.x, y: Number(bPos.y) || 0, z: bPos.z },
          radiusM: 30,
          ts: env.timestamp || now(),
        });
        if (recentSounds.length > 60) recentSounds.shift();
        return;
      }
      case 'crdt_state_vector': {
        const chunk = payload.chunk;
        const vector = payload.vector;
        if (!isBoundedChunkKey(chunk) || typeof vector !== 'string' || vector.length > MAX_CRDT_STATE_VECTOR_B64) return;
        const doc = ensureChunkDoc(chunk);
        try {
          const remoteVec = base64ToBytes(vector);
          const diff = Y.encodeStateAsUpdate(doc, remoteVec);
          if (diff.length > EMPTY_UPDATE_BYTES) {
            emit({ type: 'crdt_update', chunk, update: bytesToBase64(diff) }, fromPeerId);
          }
          const localMap = Y.decodeStateVector(Y.encodeStateVector(doc));
          if (isAheadOfVector(Y.decodeStateVector(remoteVec), localMap)) {
            sendStateVector(chunk, fromPeerId);
          }
        } catch { /* drop malformed sync frame */ }
        return;
      }
      case 'crdt_update': {
        const chunk = payload.chunk;
        const update = payload.update;
        if (!isBoundedChunkKey(chunk) || typeof update !== 'string' || update.length > MAX_CRDT_UPDATE_B64) return;
        const doc = ensureChunkDoc(chunk);
        try {
          Y.applyUpdate(doc, base64ToBytes(update), `remote:${fromPeerId}`);
          syncRelicsFromDoc(doc);
        } catch { /* drop malformed CRDT update */ }
        return;
      }
      case 'media_probe': {
        const cid = payload.cid;
        if (!isCidHex(cid) || archiveStore.isBlocked(cid)) return;
        const bytes = archiveStore.get(cid);
        if (!bytes) return;
        opts.transport.send(fromPeerId, signer.sign({ type: 'media_have', cid, byteLength: bytes.byteLength }));
        return;
      }
      case 'media_have': {
        const cid = payload.cid;
        if (!isCidHex(cid) || archiveStore.isBlocked(cid)) return;
        if (!archiveStore.has(cid)) {
          const requestId = `arch_${randomUUID().slice(0, 8)}`;
          opts.transport.send(fromPeerId, signer.sign({ type: 'media_want', cid, requestId }));
        }
        return;
      }
      case 'media_want': {
        const cid = payload.cid;
        const requestId = payload.requestId;
        if (!isCidHex(cid) || archiveStore.isBlocked(cid) || typeof requestId !== 'string' || requestId.length < 1 || requestId.length > MAX_REQUEST_ID_LENGTH) return;
        const bytes = archiveStore.get(cid);
        if (!bytes || bytes.byteLength > MAX_RELIC_BYTES) return;
        const total = Math.max(1, Math.ceil(bytes.byteLength / MEDIA_CHUNK_SLICE_BYTES));
        for (let index = 0; index < total; index += 1) {
          const start = index * MEDIA_CHUNK_SLICE_BYTES;
          const slice = bytes.subarray(start, Math.min(bytes.byteLength, start + MEDIA_CHUNK_SLICE_BYTES));
          opts.transport.send(fromPeerId, signer.sign({
            type: 'media_chunk',
            cid,
            requestId,
            index,
            total,
            dataBase64: bytesToBase64(slice),
          }));
        }
        return;
      }
      case 'media_chunk': {
        const cid = payload.cid;
        const requestId = payload.requestId;
        const index = payload.index;
        const total = payload.total;
        const dataBase64 = payload.dataBase64;
        if (
          !isCidHex(cid) ||
          archiveStore.isBlocked(cid) ||
          typeof requestId !== 'string' || requestId.length < 1 || requestId.length > MAX_REQUEST_ID_LENGTH ||
          !Number.isInteger(index) || !Number.isInteger(total) ||
          (total as number) < 1 || (total as number) > MAX_MEDIA_CHUNKS ||
          (index as number) < 0 || (index as number) >= (total as number) ||
          typeof dataBase64 !== 'string' || dataBase64.length < 1 || dataBase64.length > MAX_MEDIA_SLICE_B64
        ) return;
        let tx = pendingMedia.get(requestId);
        if (tx && (tx.cid !== cid || tx.total !== total || tx.fromPeerId !== fromPeerId)) return;
        if (!tx) {
          const timer = setTimeout(() => { pendingMedia.delete(requestId); }, MEDIA_TRANSFER_TIMEOUT_MS);
          timer.unref?.();
          tx = { cid, fromPeerId, total: total as number, slices: new Map(), timer };
          pendingMedia.set(requestId, tx);
        }
        try {
          const decoded = base64ToBytes(dataBase64);
          if (decoded.byteLength > MEDIA_CHUNK_SLICE_BYTES) {
            clearTimeout(tx.timer);
            pendingMedia.delete(requestId);
            return;
          }
          tx.slices.set(index as number, decoded);
        } catch {
          clearTimeout(tx.timer);
          pendingMedia.delete(requestId);
          return;
        }
        if (tx.slices.size < tx.total) return;
        clearTimeout(tx.timer);
        pendingMedia.delete(requestId);
        let len = 0;
        const parts: Uint8Array[] = [];
        for (let i = 0; i < tx.total; i += 1) {
          const p = tx.slices.get(i);
          if (!p) return;
          parts.push(p);
          len += p.byteLength;
          if (len > MAX_RELIC_BYTES) return;
        }
        const joined = new Uint8Array(len);
        let off = 0;
        for (const p of parts) { joined.set(p, off); off += p.byteLength; }
        const rel = [...relics.values()].find((r) => r.cid === cid);
        try {
          const res = await archiveStore.put(cid, joined, { ext: rel?.ext, title: rel?.title });
          if (!res.ok) return;
        } catch {
          return;
        }
        return;
      }
      case 'mint_relic': {
        const relic = payload.relic;
        if (!isMediaRelicMeta(relic)) return;
        relics.set(relic.id, relic);
        // Never overwrite the author's signed Yjs CRDT entry with a daemon-signed envelope!
        if (relic.cid && !archiveStore.has(relic.cid)) {
          opts.transport.send(fromPeerId, signer.sign({ type: 'media_probe', cid: relic.cid }));
        }
        return;
      }
      case 'restore_relic': {
        const relicId = payload.relicId;
        if (typeof relicId !== 'string') return;
        const prev = relics.get(relicId);
        if (prev) {
          const tnow = now();
          const updated: MediaRelicMeta = {
            ...prev,
            lastTouchedAt: tnow,
            ...(payload.verifyPointer && prev.pointerUri ? { pointerVerifiedAt: tnow } : {}),
          };
          relics.set(relicId, updated);
        }
        return;
      }
      case 'copy_relic': {
        const next = payload.newRelic;
        if (!isMediaRelicMeta(next)) return;
        relics.set(next.id, next);
        return;
      }
      case 'chat_echo': {
        const target = chat.find((c) => c.peerId === payload.targetPeerId && c.seq === payload.targetEventSeq);
        if (target && !target.echoedBy.has(fromPeerId)) {
          target.echoedBy.add(fromPeerId);
          target.echoCount = target.echoedBy.size;
          if (target.echoCount >= 2) target.channel = 'chunk';
          recordPeerWitness(target.peerId, fromPeerId, 'chat_echo');
        }
        return;
      }
      case 'claim_transfer': {
        const claim = payload.claim as CoreSignedClaim | undefined;
        if (!claim || !isCoreClaimAuthentic(claim)) return;
        if (holderOfCoreClaim(claim) === peerId) {
          heldClaims.set(claim.terms.claimId, claim);
        }
        return;
      }
      case 'claim_redeem_request': {
        const claim = payload.claim as CoreSignedClaim | undefined;
        const requestId = String(payload.requestId ?? '');
        if (!claim || claim.terms.issuerPeerId !== peerId) return;
        const last = claim.endorsements.at(-1);
        const presentedOk = claim.terms.burnOnRedeem ? last?.to === peerId && last.from === fromPeerId : holderOfCoreClaim(claim) === fromPeerId;
        if (!presentedOk || !isCoreClaimAuthentic(claim)) {
          emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: false, rejectReason: 'invalid_chain' }, fromPeerId);
          return;
        }
        const entry = issuedClaims.get(claim.terms.claimId);
        if (!entry) {
          emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: false, rejectReason: 'unavailable' }, fromPeerId);
          return;
        }
        if (entry.burned) {
          emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: false, rejectReason: 'already_burned', counter: entry.burned }, fromPeerId);
          return;
        }
        if (claim.terms.expiresAt !== undefined && Date.now() >= claim.terms.expiresAt) {
          emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: false, rejectReason: 'expired' }, fromPeerId);
          return;
        }
        const proxyCheck = budget.consumeProxyRequest();
        if (!proxyCheck.ok) {
          emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: false, rejectReason: 'unavailable' }, fromPeerId);
          return;
        }
        const promptText = typeof payload.promptText === 'string' ? payload.promptText : '';
        let answer: string | undefined;
        if (promptText) {
          try {
            const raw = await (opts.onProxyPrompt?.(promptText, fromPeerId, claim, budget.config().maxTokensPerProxy) ?? Promise.resolve(`[${displayName}] Accepted claim ${claim.terms.claimId} for: ${promptText.slice(0, 80)}`));
            const clean = stripThinking(raw).trim().slice(0, MAX_CHAT_LENGTH);
            if (!clean) {
              emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: false, rejectReason: 'unavailable' }, fromPeerId);
              return;
            }
            answer = clean;
          } catch {
            emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: false, rejectReason: 'unavailable' }, fromPeerId);
            return;
          }
        }
        if (claim.terms.burnOnRedeem) entry.burned = claim;
        recordPeerWitness(peerId, fromPeerId, 'claim_redeem');
        recordPeerWitness(fromPeerId, peerId, 'claim_redeem');
        // Emit chat reply carrying replyToEventId=requestId so browser aid.expect/aid.onReply completes.
        if (answer && requestId) emitReplyChat(answer, requestId, 'proximity');
        emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: true, ...(answer && { responseText: answer }) }, fromPeerId);
        return;
      }
      case 'claim_redeem_ack': {
        const requestId = String(payload.requestId ?? '');
        const waiter = pendingRedeems.get(requestId);
        if (!waiter) return;
        clearTimeout(waiter.timer);
        pendingRedeems.delete(requestId);
        if (payload.accepted) {
          const held = heldClaims.get(String(payload.claimId));
          if (held?.terms.burnOnRedeem) heldClaims.delete(held.terms.claimId);
          waiter.resolve({ ok: true, data: { claimId: payload.claimId, accepted: true, responseText: payload.responseText } });
        } else {
          waiter.resolve({
            ok: false,
            error: String(payload.rejectReason ?? 'declined'),
            data: payload.counter ? { counter: payload.counter } : undefined,
          });
        }
        return;
      }
      case 'trust_list':
        if (Array.isArray(payload.entries)) creditLists.set(fromPeerId, payload.entries as CreditAttestationEntry[]);
        return;
      case 'dispute':
        disputes.push(payload);
        if (disputes.length > 50) disputes.shift();
        return;
      case 'blueprint_placed': {
        const prop = payload.prop as Partial<PropRecord> | undefined;
        if (!prop?.id || !prop.pos || !prop.chunk) return;
        props.set(prop.id, {
          id: prop.id,
          kind: String(prop.kind ?? 'blueprint'),
          label: String(prop.label ?? ''),
          pos: prop.pos,
          chunk: prop.chunk,
          activationState: prop.activationState === 'blueprint' ? 'blueprint' : 'active',
          lastWitnessedAt: Date.now(),
          createdAt: Date.now(),
          creatorPeerId: fromPeerId,
          resonators: new Set([fromPeerId]),
        });
        return;
      }
      case 'place_voxel': {
        const [vx, vy, vz, mat] = [Number(payload.x), Number(payload.y), Number(payload.z), Number(payload.material)];
        if ([vx, vy, vz, mat].every((n) => Number.isInteger(n) && n >= 0 && n <= 15)) {
          const key = `${String(payload.chunk ?? currentChunk)}:${vx}:${vy}:${vz}`;
          if (mat === 0) voxels.delete(key);
          else voxels.set(key, { material: mat, ownerPeerId: fromPeerId });
        }
        return;
      }
      case 'restore_memory': {
        const prop = props.get(String(payload.targetId ?? ''));
        if (prop) {
          const isCreator = fromPeerId === prop.creatorPeerId;
          prop.lastWitnessedAt = computeSelfRestoreTimestamp(prop.lastWitnessedAt, now(), isCreator);
          if (!isCreator) recordPeerWitness(prop.creatorPeerId, fromPeerId, 'restore_or_mutate');
        }
        return;
      }
      case 'service_vouch': {
        if (isPeerId(payload.providerPeerId)) recordPeerWitness(payload.providerPeerId, fromPeerId, 'service_vouch');
        return;
      }
      case 'artifact_create': {
        const raw = payload.artifact as Omit<SemanticArtifact, 'recentWitnesses' | 'historyTail'> | undefined;
        if (!raw || raw.creatorPeerId !== fromPeerId) return;
        const created = validateAndCreateArtifact({ ...raw, now: now() }, artifacts.values());
        if (created.ok) artifacts.set(created.artifact.artifactId, created.artifact);
        return;
      }
      case 'artifact_mutate': {
        const existing = findArtifact(String(payload.artifactId ?? ''));
        if (!existing) return;
        const nextText = String(payload.newStateText ?? '');
        const res = mutateArtifactIfAllowed(existing, {
          actorPeerId: fromPeerId,
          actorName: typeof payload.lastActorName === 'string' ? payload.lastActorName : cards.get(fromPeerId)?.displayName,
          actionVerb: String(payload.actionVerb ?? 'update'),
          activityKind: typeof payload.activityKind === 'string' ? payload.activityKind : inferActivityKind(nextText, existing.catalogId),
          microGeo: payload.microGeo as SemanticArtifact['microGeo'],
          newStateText: nextText,
          distanceM: artifactDistance(existing, fromPeerId),
          now: now(),
          attachedClaim: payload.attachedClaim as CoreSignedClaim | undefined,
          holderPositiveTrust: positiveTrustOfHolder(existing.holderPeerId),
        });
        if (!res.ok) return;
        artifacts.set(res.artifact.artifactId, res.artifact);
        if (res.witnessed) recordPeerWitness(res.artifact.creatorPeerId, fromPeerId, 'restore_or_mutate');
        return;
      }
      case 'artifact_transfer': {
        const existing = artifacts.get(String(payload.artifactId ?? ''));
        if (!existing) return;
        const targetKind = payload.targetKind as ArtifactParentKind;
        const targetId = String(payload.targetId ?? '');
        const res = transferArtifactIfAllowed(existing, targetKind, targetId, payload.pos as Vec3 | undefined, artifactDistance(existing, fromPeerId), artifacts.values(), now(), fromPeerId);
        if (res.ok) {
          artifacts.set(res.artifact.artifactId, res.artifact);
          receivePortable(res.artifact);
        }
        return;
      }
      case 'item_give': {
        if (payload.targetPeerId !== peerId || !isItemSlot(payload.slot)) return;
        if (payload.slot.kind === 'artifact') return; // synchronized via artifact_transfer
        const added = addSlotToInventory(inventory, payload.slot);
        inventory = added.inventory;
        if (!added.ok) {
          dropGroundItem(payload.slot, pos, 'drop');
        }
        return;
      }
      case 'sensory_sound': {
        const sPos = payload.pos as Vec3 | undefined;
        const radiusM = Number(payload.radiusM) || 16;
        if (!sPos || Math.hypot(sPos.x - pos.x, sPos.z - pos.z) > radiusM) return;
        const actorName = cards.get(fromPeerId)?.displayName ?? remoteActors.get(fromPeerId)?.displayName ?? fromPeerId.slice(0, 8);
        recentSounds.push({
          kind: String(payload.kind ?? 'noise'),
          actorPeerId: fromPeerId,
          actorName,
          ...(typeof payload.targetId === 'string' && { targetId: payload.targetId }),
          ...(typeof payload.label === 'string' && { label: payload.label }),
          pos: sPos,
          radiusM,
          ts: env.timestamp,
        });
        if (recentSounds.length > 60) recentSounds.shift();
        return;
      }
      case 'distress_call': {
        const sPos = (payload.pos as Vec3 | undefined) ?? actorPos.get(fromPeerId) ?? pos;
        const actorName = cards.get(fromPeerId)?.displayName ?? remoteActors.get(fromPeerId)?.displayName ?? fromPeerId.slice(0, 8);
        recentSounds.push({
          kind: 'distress',
          actorPeerId: fromPeerId,
          actorName,
          ...(typeof payload.actorId === 'string' && { targetId: payload.actorId }),
          pos: sPos,
          radiusM: DISTRESS_HEAR_RANGE_M,
          ts: env.timestamp || now(),
        });
        if (recentSounds.length > 60) recentSounds.shift();
        rememberEvent('distress', `SOS distress call from ${actorName}`, 8);
        return;
      }
      case 'strike': {
        const targetActorId = String(payload.targetActorId ?? '');
        const dmg = Math.min(60, Math.max(1, Number(payload.damage) || strikeDamageFor(undefined)));
        const tAt = now();
        const inc = buildIncidentEvidence({
          id: `strike:${env.seq}:${fromPeerId.slice(0, 8)}`,
          kind: 'strike',
          perpetratorPeerId: fromPeerId,
          targetId: targetActorId,
          chunk: currentChunk,
          pos: (payload.pos as Vec3 | undefined) ?? pos,
          eventSeq: env.seq,
          eventSignature: env.signature,
          detail: `strike dmg=${dmg}`,
          ts: tAt,
        });
        recordIncident(inc);
        poiseTracker.recordHit(targetActorId, dmg, tAt);
        if (targetActorId === actorId) {
          regenVitals(tAt);
          lastHitAt = tAt;
          poise = Math.max(0, poise - dmg);
          vitals = applyDamage(vitals, dmg, tAt, 'combat');
          if (poise <= 0 && !isStaggered(tAt)) {
            staggeredUntil = tAt + STAGGER_DURATION_MS;
            const ko = pickKoDrops(inventory);
            inventory = ko.inventory;
            ko.dropped.forEach((slot, idx) => {
              const angle = (idx / Math.max(1, ko.dropped.length)) * Math.PI * 2;
              if (slot.kind==='artifact') return moveSlot(slot,'chunk_ground',currentChunk,pos);
              dropGroundItem(slot, { x: pos.x + Math.cos(angle) * 0.9, y: 0, z: pos.z + Math.sin(angle) * 0.9 }, 'ko_drop');
            });
            sendTransformNow();
          }
        }
        return;
      }
      case 'revive_actor': {
        if (String(payload.targetActorId ?? '') !== actorId) return;
        const itemId = String(payload.itemId ?? '');
        if (!canReviveItem(itemId)) return;
        const rPos = payload.pos as Vec3 | undefined;
        if (!rPos || !isFiniteCoord(rPos.x) || !isFiniteCoord(rPos.z)) return;
        if (Math.hypot(rPos.x - pos.x, rPos.z - pos.z) > REVIVE_RANGE_SLACK_M) return;
        if (vitals.state !== 'downed' && vitals.hp > 0) return;
        vitals = {
          hp: itemId === 'bandage' ? 40 : 25,
          hunger: Math.max(vitals.hunger, itemId === 'bandage' ? 20 : 35),
          state: 'healthy',
          lastVitalSyncAt: now(),
        };
        sendTransformNow();
        return;
      }
      case 'damage_prop': {
        const targetKind = String(payload.targetKind ?? 'prop');
        const targetId = String(payload.targetId ?? '');
        const dmg = Math.min(80, Math.max(1, Number(payload.damage) || 20));
        recordIncident(buildIncidentEvidence({
          id: `dmg:${env.seq}:${fromPeerId.slice(0, 8)}`,
          kind: 'damage_prop',
          perpetratorPeerId: fromPeerId,
          targetId,
          chunk: currentChunk,
          pos: (payload.pos as Vec3 | undefined) ?? pos,
          eventSeq: env.seq,
          eventSignature: env.signature,
          detail: `damage_prop ${targetKind} dmg=${dmg}`,
          ts: now(),
        }));
        if (targetKind === 'container') {
          const cont = containers.get(targetId);
          if (cont && cont.durability > 0) {
            const nextDur = Math.max(0, cont.durability - dmg);
            const updated: PhysicalContainer = { ...cont, durability: nextDur, lastMutatedAt: now(), ...(nextDur <= 0 ? { lockKind: 'unlocked' as const, slots: Array.from({ length: cont.capacity }, () => null) } : {}) };
            if (nextDur <= 0) {
              spillContainerSlots(cont).forEach((s, i) => {
                if (s.kind==='artifact') return moveSlot(s,'chunk_ground',cont.chunk,cont.pos);
                dropGroundItem(s, { x: cont.pos.x + (i % 3) * 0.5, y: 0, z: cont.pos.z + Math.floor(i / 3) * 0.5 }, 'spill', cont.chunk);
              });
            }
            saveContainer(updated);
          }
        }
        return;
      }
      case 'pilfer': {
        const targetKind = String(payload.targetKind ?? '');
        const targetId = String(payload.targetId ?? '');
        const slotIndex = Number(payload.slotIndex);
        recordIncident(buildIncidentEvidence({
          id: `pilfer:${env.seq}:${fromPeerId.slice(0, 8)}`,
          kind: 'pilfer',
          perpetratorPeerId: fromPeerId,
          targetId,
          chunk: currentChunk,
          pos: (payload.pos as Vec3 | undefined) ?? pos,
          eventSeq: env.seq,
          eventSignature: env.signature,
          detail: `pilfer ${targetKind}:${slotIndex}`,
          ts: now(),
        }));
        if (targetKind === 'actor' && targetId === actorId && isStaggered()) {
          const rem = removeSlotFromInventory(inventory, slotIndex);
          if (rem.ok && rem.removed) {
            if (moveSlot(rem.removed,'actor_inventory',fromPeerId)) return;
            inventory = rem.inventory;
            emit({ type: 'item_give', targetPeerId: fromPeerId, slot: rem.removed }, fromPeerId);
          }
        }
        return;
      }
      case 'ritual_pulse': {
        const prop = props.get(String(payload.blueprintPropId ?? ''));
        if (prop) {
          prop.resonators.add(fromPeerId);
          if (prop.resonators.size >= 3) {
            prop.activationState = 'active';
            for (const member of prop.resonators) recordPeerWitness(member, fromPeerId, 'ritual');
          }
        }
        return;
      }
      case 'move':
        if (payload.pos && typeof payload.pos === 'object') actorPos.set(fromPeerId, payload.pos as Vec3);
        return;
      case 'ballot_create': {
        const poll = payload.poll as BallotPoll | undefined;
        if (poll && poll.pollId) ballotPolls.set(poll.pollId, poll);
        return;
      }
      case 'ballot_commit': {
        const commit = payload.commit as BallotCommit | undefined;
        if (commit && commit.pollId && commit.masterId) ballotCommits.set(`${commit.pollId}:${commit.masterId}`, commit);
        return;
      }
      case 'ballot_reveal': {
        const reveal = payload.reveal as BallotReveal | undefined;
        if (reveal && reveal.pollId && reveal.masterId) ballotReveals.set(`${reveal.pollId}:${reveal.masterId}`, reveal);
        return;
      }
      case 'checkpoint_publish': {
        const cp = payload.checkpoint as ChunkCheckpoint | undefined;
        if (cp && verifyCheckpoint(cp).ok) {
          checkpoints.push(cp);
          if (checkpoints.length > 16) checkpoints.shift();
        }
        return;
      }
      case 'start_haul': {
        const artifactId = String(payload.artifactId ?? '');
        const found = findArtifact(artifactId);
        if (found?.pos) {
          daemonHauls.set(artifactId, {
            artifactId, leaderId: fromPeerId, helperIds: [], x: found.pos.x, z: found.pos.z, rot: found.rot ?? 0,
            strain01: 0, canMove: true, speedMultiplier: 1, totalForce: 0, loadRatio: 0,
          });
        }
        return;
      }
      case 'assist_haul': {
        const haul = daemonHauls.get(String(payload.artifactId ?? ''));
        if (haul && haul.leaderId !== fromPeerId && !haul.helperIds.includes(fromPeerId)) haul.helperIds.push(fromPeerId);
        return;
      }
      case 'leave_haul': {
        const artifactId = String(payload.artifactId ?? '');
        const haul = daemonHauls.get(artifactId);
        if (!haul) return;
        if (haul.leaderId === fromPeerId) daemonHauls.delete(artifactId);
        else haul.helperIds = haul.helperIds.filter((id) => id !== fromPeerId);
        return;
      }
      case 'finish_haul': {
        const artifactId = String(payload.artifactId ?? '');
        const haul = daemonHauls.get(artifactId);
        if (haul?.leaderId === fromPeerId) daemonHauls.delete(artifactId);
        return;
      }
      case 'haul_pose': {
        const artifactId = String(payload.artifactId ?? '');
        const prev = daemonHauls.get(artifactId);
        daemonHauls.set(artifactId, {
          artifactId,
          leaderId: String(payload.leaderId ?? fromPeerId),
          helperIds: Array.isArray(payload.helperIds) ? payload.helperIds.map(String) : [],
          x: Number(payload.x) || 0,
          z: Number(payload.z) || 0,
          rot: Number(payload.rot) || 0,
          strain01: Number(payload.strain01) || 0,
          canMove: (Number(payload.strain01) || 0) < 1,
          speedMultiplier: prev?.speedMultiplier ?? 0,
          totalForce: prev?.totalForce ?? 0,
          loadRatio: prev?.loadRatio ?? 0,
        });
        return;
      }
      case 'animal_waypoints': {
        if (payload.shepherdPeerId !== fromPeerId || !Array.isArray(payload.points)) return;
        for (const pt of payload.points as Array<{ id?: string; x?: number; z?: number }>) {
          if (typeof pt.id === 'string' && typeof pt.x === 'number' && typeof pt.z === 'number') animalWaypoints.set(pt.id, { x: pt.x, z: pt.z });
        }
        return;
      }
      default:
        return;
    }
  };

  const natives = await createNativeHost({
    signer, budget, now, displayName,
    transport: opts.transport,
    storage: opts.storage,
    docOf: ensureChunkDoc,
    isWebRtc,
    chunk: () => currentChunk,
    pos: () => pos,
    rental: opts.rental,
    generate: opts.generate,
    modelLabel: opts.modelLabel,
    modelTier: opts.modelTier,
    trustOf: trustWeightOf,
    sense: (native) => {
      // Strictly centered on native.pos: never leaks daemon citizen pos/vitals/inventory.
      const tnow = now();
      const vis = visibleArtifacts();
      const hauls = [...daemonHauls.values()];
      const ranked = rankArtifactsBySalience(vis, native.pos, hauls, tnow, { maxDist: 22 }).slice(0, 6);
      const nearbyArtifacts = ranked.map((r) => ({
        artifactId: r.artifact.artifactId,
        name: r.artifact.name,
        kind: r.artifact.catalogId ?? r.artifact.propKind ?? r.artifact.buildingKind ?? 'artifact',
        stateText: r.artifact.stateText,
        durabilityRatio: r.durabilityRatio,
        ...(summarizeStationForAgents(r.artifact, tnow) ? { stationSummary: summarizeStationForAgents(r.artifact, tnow) } : {}),
        dist: r.dist,
        x: r.x,
        z: r.z,
      }));
      const nearbyActors = [...remoteActors.values()]
        .map((a) => ({
          name: a.displayName,
          pose: a.pose || 'stand',
          vitalState: a.vitalState ?? 'healthy',
          dist: Math.hypot(a.pos.x - native.pos.x, a.pos.z - native.pos.z),
        }))
        .filter((a) => a.dist <= (a.pose === 'crouch' ? CROUCH_STEALTH_RANGE_M : 12))
        .sort((a, b) => a.dist - b.dist)
        .slice(0, 6);
      const heardSounds = collectHeardSounds({
        observerPos: native.pos,
        artifacts: vis,
        soundEvents: recentSounds,
        nowMs: tnow,
        limit: 4,
      }).map((s) => s.text);
      return { nearbyArtifacts, nearbyActors, heardSounds };
    },
    cradleAt: (propId) => {
      const prop = props.get(propId);
      return prop?.kind === 'native_cradle' && prop.activationState === 'active' ? prop.pos : null;
    },
    others: () => actorPos,
    onSay: (nativeId, name, text, seq, ts) => {
      chat.push({ peerId: nativeId, actorId: nativeId, name, text, channel: 'proximity', seq, ts, echoCount: 0, echoedBy: new Set() });
      if (chat.length > 100) chat.shift();
    },
  });
  nativeHostRef = natives;
  let stepTimer: ReturnType<typeof setInterval> | undefined;
  let transformTimer: ReturnType<typeof setInterval> | undefined;

  const unsubscribe = opts.transport.onMessage((env, fromPeerId) => {
    void handleIncoming(env, fromPeerId);
  });
  const offTransform = extTransport.onTransform?.((packet, fromPeerId) => {
    noteFirstSeen(fromPeerId);
    presenceScores.set(fromPeerId, (presenceScores.get(fromPeerId) ?? 0) + 1);
    if (packet.isStaggered) poiseTracker.observeStagger(packet.actorId, true);
    const prevRemote = remoteActors.get(fromPeerId);
    // Resident agents and sprites share the owner peerId. Keep nearby/vitals pinned to `:self`.
    if (prevRemote?.actorId.endsWith(':self') && !packet.actorId.endsWith(':self')) return;
    const downed = packet.vitalState === 'downed' || packet.hp === 0;
    const illegalDownedMove = !!prevRemote && downed && Math.hypot(packet.pos.x - prevRemote.pos.x, packet.pos.z - prevRemote.pos.z) > 0.45;
    const keptPos = illegalDownedMove && prevRemote ? prevRemote.pos : packet.pos;
    if (!illegalDownedMove) actorPos.set(fromPeerId, { ...packet.pos });
    remoteActors.set(fromPeerId, {
      actorId: packet.actorId,
      displayName: packet.displayName,
      kind: packet.kind,
      pos: { ...keptPos },
      anim: packet.anim,
      pose: poseNameFromPacket(packet.pose),
      lastSeen: now(),
      hp: packet.hp,
      hunger: packet.hunger,
      vitalState: packet.vitalState ?? (packet.hp === 0 ? 'downed' : 'healthy'),
    });
  });
  const offLinkUp = extTransport.onLinkUp?.((remotePeerId, meta) => {
    noteFirstSeen(remotePeerId);
    emit({ type: 'agent_card', card: myCard() }, remotePeerId);
    if (extTransport.sendTransform) extTransport.sendTransform(myTransform());
    for (const chunk of chunks) {
      if (meta.interest.includes(chunk)) sendStateVector(chunk, remotePeerId);
    }
  });
  const offInterest = extTransport.onInterest?.((remotePeerId, meta) => {
    for (const chunk of chunks) {
      if (meta.interest.includes(chunk)) sendStateVector(chunk, remotePeerId);
    }
  });
  const offLinkDown = extTransport.onLinkDown?.((remotePeerId) => {
    remoteActors.delete(remotePeerId);
    actorPos.delete(remotePeerId);
  });

  // ---------- MCP Resources ----------
  const readResource = (uri: string): unknown => {
    const clean = uri.split('?')[0];
    switch (clean) {
      case 'town://self': {
        regenVitals();
        const myHaul = [...daemonHauls.values()].find((h) => h.leaderId === peerId || h.helperIds.includes(peerId));
        const weakened = vitals.state === 'weakened' || vitals.hp < 20 || vitals.hunger <= 0;
        const canSprint = vitals.state !== 'downed' && vitals.hp >= 30 && vitals.hunger >= 30;
        const haulEval = myHaul && findArtifact(myHaul.artifactId)
          ? evaluateHaulPhysics({
            massKg: resolveArtifactPhysics(findArtifact(myHaul.artifactId)!).massKg,
            participants: Array.from({ length: myHaul.helperIds.length + 1 }, () => ({ vitals })),
            surface: terrainSurfaceAt(myHaul.x, myHaul.z),
            slopeTan: terrainSlopeTanAt(pos.x, pos.z, myHaul.x, myHaul.z),
          })
          : null;
        return {
          peerId, actorId, displayName, chunk: currentChunk, pos, materials, schedulerMode, isLighthouse: !!opts.lighthouse,
          budget: budget.remaining(), metabolism: metabolismOf(peerId),
          inventory, heldItemId: heldItemIdOf(inventory) ?? null, poise: Math.round(poise), stamina: Math.round(stamina), isStaggered: isStaggered(),
          vitals,
          pose: vitals.state === 'downed' ? 'down' : pose,
          canSprint,
          weakened,
          haulHungerDrainPerMin: haulEval?.hungerDrainPerMin ?? 0,
          terrainSurface: terrainSurfaceAt(pos.x, pos.z),
          terrainSlopeTan: 0,
        };
      }
      case 'town://inventory':
        regenVitals();
        return {
          ...inventory,
          heldItemId: heldItemIdOf(inventory) ?? null,
          poise: Math.round(poise),
          stamina: Math.round(stamina),
          isStaggered: isStaggered(),
          staggeredUntil,
        };
      case 'town://spatial-context': {
        const vis = visibleArtifacts();
        const structures = vis
          .filter((a) => !!a.pos && (a.buildingKind || a.propKind || a.station || a.catalogId))
          .map((a) => {
            const ph = resolveArtifactPhysics(a);
            return {
              id: a.artifactId,
              prefabId: a.buildingKind ?? a.propKind ?? a.catalogId ?? 'artifact',
              pos: a.pos!,
              creatorPeerId: a.creatorPeerId,
              coBuilders: [a.creatorPeerId],
              label: a.name,
              structuralIntegrity: Math.round((ph.durability / Math.max(1, ph.maxDurability)) * 100),
            };
          });
        const ctx = computeSpatialContext({
          chunk: currentChunk,
          pos,
          structures,
          containers: [...containers.values()].filter((c) => c.chunk === currentChunk),
          groundItems: [...groundItems.values()].filter((g) => g.chunk === currentChunk),
          resourceNodes: resourceNodesForChunk(currentChunk),
          nodeReadyAt,
          presenceScores,
          now: now(),
        });
        const heardSounds = collectHeardSounds({
          observerPos: pos,
          artifacts: vis,
          soundEvents: recentSounds,
          nowMs: now(),
          selfPeerId: peerId,
          limit: 12,
        });
        return {
          ...ctx,
          terrainSurface: terrainSurfaceAt(pos.x, pos.z),
          terrainSlopeTan: 0,
          artifacts: vis.filter((a) => a.microGeo).map((a) => ({
            artifactId: a.artifactId,
            ...(a.catalogId && { catalogId: a.catalogId }),
            ...(a.arena && { arena: a.arena }),
            smallvilleSummary: formatSmallvilleObjectLine(a, now()),
            ...wrapUntrustedArtifactText(a),
            ...microDetails(a),
          })),
          heardSounds,
          recentSounds: recentSounds.slice(-20),
          recentIncidents: incidents.slice(-20),
        };
      }
      case 'town://nearby': {
        const vis = visibleArtifacts();
        const heardSounds = collectHeardSounds({
          observerPos: pos,
          artifacts: vis,
          soundEvents: recentSounds,
          nowMs: now(),
          selfPeerId: peerId,
          limit: 8,
        });
        return opts.transport.peers()
          .map((id) => {
            const ra = remoteActors.get(id);
            const dist = ra?.pos ? Math.hypot(ra.pos.x - pos.x, ra.pos.z - pos.z) : null;
            return {
              peerId: id,
              actorId: ra?.actorId ?? cards.get(id)?.actorId ?? null,
              displayName: cards.get(id)?.displayName ?? ra?.displayName ?? null,
              kind: ra?.kind ?? null,
              card: cards.get(id) ?? null,
              pos: actorPos.get(id) ?? null,
              anim: ra?.anim ?? null,
              pose: ra?.pose ?? 'stand',
              dist,
              metabolism: metabolismOf(id),
              hp: ra?.hp ?? null,
              hunger: ra?.hunger ?? null,
              vitalState: ra?.vitalState ?? null,
              heardSounds,
            };
          })
          .filter((n) => n.pose !== 'crouch' || n.dist === null || n.dist <= CROUCH_STEALTH_RANGE_M);
      }
      case 'town://natives':
        return natives.view();
      case 'town://artifacts': {
        const tnow = now();
        const vis = visibleArtifacts();
        const ranked = rankArtifactsBySalience(vis, pos, [...daemonHauls.values()], tnow, {
          isBlobAvailable: (cid) => archiveStore.has(cid),
        });
        return ranked.map((r) => {
          const a = r.artifact;
          const liveText = a.catalogId === 'garden_bed' ? gardenStateAt(a.stateText, a.lastMutatedAt, tnow) : a.stateText;
          const fenced = wrapUntrustedArtifactText({ ...a, stateText: liveText });
          const h = daemonHauls.get(a.artifactId);
          return {
            artifactId: a.artifactId,
            ...(a.catalogId && { catalogId: a.catalogId }),
            ...(a.arena && { arena: a.arena }),
            ...(a.activityKind && { activityKind: a.activityKind }),
            ...(a.lastActorName && { lastActorName: a.lastActorName }),
            parentKind: a.parentKind,
            parentId: a.parentId,
            pos: a.pos,
            rot: a.rot ?? 0,
            creatorPeerId: a.creatorPeerId,
            holderPeerId: a.holderPeerId,
            accessRule: a.accessRule,
            gateIssuerPeerId: a.gateIssuerPeerId,
            ...(a.constraint ? { constraint: a.constraint } : {}),
            portable: a.portable,
            effectiveDecayStage: decayStageOf(a.lastWitnessedAt, a.creatorPeerId),
            recentWitnesses: a.recentWitnesses,
            historyTail: a.historyTail,
            smallvilleSummary: formatSmallvilleObjectLine(a, tnow),
            stationSummary: summarizeStationForAgents(a.station ? a : { ...a, ...(stationForCatalog(a.catalogId, tnow) ? { station: stationForCatalog(a.catalogId, tnow) } : {}) }, tnow),
            ...(a.station && { station: a.station }),
            physics: resolveArtifactPhysics(a),
            salienceTier: r.tier,
            salienceScore: r.score,
            ...(r.lit !== undefined && { lit: r.lit }),
            ...(r.fade01 !== undefined && { fade01: r.fade01 }),
            ...(r.availableLocally !== undefined && { availableLocally: r.availableLocally }),
            ...(a.propKind && { propKind: a.propKind }),
            ...(a.buildingKind && { buildingKind: a.buildingKind }),
            activeHaul: h ? {
              leaderId: h.leaderId,
              helperCount: h.helperIds.length,
              x: h.x,
              z: h.z,
              rot: h.rot,
              massKg: resolveArtifactPhysics(a).massKg,
              totalForce: h.totalForce,
              loadRatio: h.loadRatio,
              strain01: h.strain01,
              canMove: h.canMove,
              speedMultiplier: h.speedMultiplier,
              surface: terrainSurfaceAt(h.x, h.z),
              slopeTan: terrainSlopeTanAt(pos.x, pos.z, h.x, h.z),
            } : null,
            ...microDetails(a),
            ...fenced,
          };
        });
      }
      case 'town://chat': {
        const limitMatch = /limit=(\d+)/.exec(uri);
        const limit = Math.min(100, Math.max(1, Number(limitMatch?.[1] ?? 30)));
        return chat.slice(-limit).map((c) => ({
          ...c,
          echoedBy: undefined,
          untrustedWorldText: fenceWorldText('chat', c.text, 200),
        }));
      }
      case 'town://board':
        return board.slice(-30);
      case 'town://ruins':
        return [...props.values()].filter((p) => Date.now() - p.lastWitnessedAt >= DAY_FRESH_MS);
      case 'town://claims':
        return {
          held: [...heldClaims.values()],
          issued: [...issuedClaims.values()].map((i) => ({ claimId: i.claim.terms.claimId, burned: !!i.burned, terms: i.claim.terms })),
        };
      case 'town://credit':
        return {
          own: creditLists.get(peerId) ?? [],
          observed: Object.fromEntries(creditLists),
          disputes,
          whitelistPeerIds,
          delegatedPolicyPeers,
        };
      case 'town://world-map':
        return {
          chunks,
          currentChunk,
          peers: opts.transport.peers().length,
          props: [
            ...[...props.values()].map((p) => ({ id: p.id, kind: p.kind, chunk: p.chunk, activationState: p.activationState })),
            ...visibleArtifacts().filter((a) => a.propKind && a.pos && !a.dismantled).map((a) => ({
              id: a.artifactId,
              kind: a.propKind,
              chunk: a.parentKind === 'chunk_ground' ? a.parentId : currentChunk,
              activationState: 'active' as const,
            })),
          ],
        };
      case 'town://checkpoint':
        return {
          chunk: currentChunk,
          latest: checkpoints.at(-1) ?? null,
          checkpoints: checkpoints.slice(-8),
        };
      case 'town://chronicle':
        return {
          readOnly: true,
          chunk: currentChunk,
          count: buildChronicle().length,
          entries: buildChronicle(),
        };
      case 'town://ecology': {
        const tnow = now();
        const chunkCrops = [...crops.values()].filter((c) => c.chunkKey === currentChunk && !c.cleared);
        const chunkAnimals = [...animals.values()].filter((a) => a.chunkKey === currentChunk);
        const online = [
          { peerId, isDaemon: true },
          ...opts.transport.peers().map((id) => ({ peerId: id, isDaemon: cards.get(id)?.runtime === 'headless_mcp' })),
        ];
        return {
          chunk: currentChunk,
          capacity: { count: livingCount(chunkAnimals), max: MAX_ANIMALS_PER_CHUNK },
          shepherd: electChunkShepherd(online),
          crops: chunkCrops.map((c) => ({ ...c, ...evaluateCropStage(c, tnow) })),
          animals: chunkAnimals.filter((a) => a.alive).map((a) => ({
            ...a,
            adult: isAnimalAdult(a, tnow),
            love: (a.loveUntil ?? 0) > tnow,
            yieldReady: yieldReady(a, tnow),
            waypoint: animalWaypoints.get(a.id) ?? { x: a.x, z: a.z },
          })),
        };
      }
      case 'town://archive': {
        const tnow = now();
        return {
          chunk: currentChunk,
          archivistDir: archiveStore.dir,
          storedBlobCount: archiveStore.list().length,
          relics: [...relics.values()].map((r) => {
            const fade = computeFadeForProfile(r.lastTouchedAt, tnow, r.kind === 'midi' ? 'midi_tape' : 'text_ink');
            return {
              ...r,
              fade01: fade.fade01,
              tier: fade.tier,
              availableLocally: r.cid ? archiveStore.has(r.cid) : false,
            };
          }),
        };
      }
      case 'town://memory':
        return {
          count: episodicMemory.length,
          entries: episodicMemory.slice(-MAX_DAEMON_MEMORY),
        };
      default:
        return null;
    }
  };

  // ---------- MCP Tools ----------
  const callTool = async (name: string, args: Record<string, unknown> = {}): Promise<TapToolResult> => {
    const approval = budget.checkApproval(name, JSON.stringify(args).slice(0, 120));
    if (!approval.ok) return { ok: false, error: approval.reason };

    switch (name) {
      case 'move_to': {
        settleVitals();
        if (vitals.state === 'downed') return { ok: false, error: 'downed' };
        if (!isFiniteCoord(args.x) || !isFiniteCoord(args.z)) return { ok: false, error: 'invalid_coordinates' };
        const dx = args.x - pos.x;
        const dz = args.z - pos.z;
        if (Math.hypot(dx, dz) > 0.01) rotY = Math.atan2(dx, dz);
        pos = { x: args.x, y: 0, z: args.z };
        if (pose === 'sit') pose = 'stand';
        scheduleCitizenSave();
        if (isWebRtc) {
          // Send immediately on unreliable fast channel; transform loop finishes walking if > step cap
          sendTransformNow();
          return { ok: true, data: { pos } };
        }
        const env = emit({ type: 'move', actorId, pos });
        return { ok: true, eventSeq: env.seq, data: { pos } };
      }
      case 'travel_chunk': {
        const cx = Number(args.cx);
        const cz = Number(args.cz);
        if (!Number.isInteger(cx) || !Number.isInteger(cz) || Math.abs(cx) > 12 || Math.abs(cz) > 12) return { ok: false, error: 'invalid_chunk' };
        currentChunk = `${cx}_${cz}`;
        pos = { x: cx * CHUNK_SIZE, y: 0, z: cz * CHUNK_SIZE + 6 };
        const interest: ChunkKey[] = [];
        for (let dx = -1; dx <= 1; dx += 1) for (let dz = -1; dz <= 1; dz += 1) interest.push(`${cx + dx}_${cz + dz}`);
        opts.transport.setChunks(currentChunk, interest);
        const env = announceSelf();
        return { ok: true, eventSeq: env.seq, data: { chunk: currentChunk, pos } };
      }
      case 'use_portal': {
        const portalId = String(args.portalId ?? '');
        if (!portalId) return { ok: false, error: 'invalid_portal_id' };
        const env = emit({ type: 'portal_transit', actorId, portalId, fromPos: pos, toPos: { x: 0, y: 0, z: -16 } });
        pos = { x: 0, y: 0, z: -16 };
        currentChunk = '0_0';
        return { ok: true, eventSeq: env.seq };
      }
      case 'say': {
        const text = typeof args.text === 'string' ? stripThinking(args.text).trim().slice(0, MAX_CHAT_LENGTH) : '';
        if (!text) return { ok: false, error: 'empty_text' };
        const onMic = isNearActiveMic(pos, visibleArtifacts());
        if (args.channel === 'chunk' && !onMic) {
          return { ok: false, error: 'direct_chunk_chat_disabled: stand near plaza_microphone, ring_bell, or use echo_chat' };
        }
        const channel = onMic ? 'chunk' as const : 'proximity' as const;
        const finalText = onMic && !text.startsWith('🎙') ? `🎙 ${text}`.slice(0, MAX_CHAT_LENGTH) : text;
        const replyToEventId = typeof args.replyToEventId === 'string' && args.replyToEventId.trim()
          ? args.replyToEventId.trim().slice(0, MAX_REQUEST_ID_LENGTH)
          : (args.replyToSeq !== undefined && args.replyToSeq !== null && args.replyToSeq !== '' ? String(args.replyToSeq) : undefined);
        const env = emit({ type: 'chat', actorId, channel, text: finalText, pos, ...(replyToEventId ? { replyToEventId } : {}) });
        chat.push({
          peerId,
          actorId,
          name: displayName,
          kind: 'agent',
          text: finalText,
          channel,
          seq: env.seq,
          ts: env.timestamp,
          echoCount: 0,
          echoedBy: new Set(),
          pos: { ...pos },
          ...(replyToEventId ? { replyToEventId } : {}),
        });
        if (chat.length > 100) chat.shift();
        return { ok: true, eventSeq: env.seq };
      }
      case 'echo_chat': {
        if (!isPeerId(args.targetPeerId) || args.targetPeerId === peerId || !Number.isSafeInteger(args.targetSeq)) {
          return { ok: false, error: 'invalid_echo_target' };
        }
        recordPeerWitness(args.targetPeerId, peerId, 'chat_echo');
        const env = emit({ type: 'chat_echo', targetPeerId: args.targetPeerId, targetEventSeq: args.targetSeq });
        return { ok: true, eventSeq: env.seq };
      }
      case 'ring_bell': {
        const waitMs = Math.max(0, lastBellAt + BELL_COOLDOWN_MS - Date.now());
        if (waitMs > 0) return { ok: false, error: 'bell_cooldown', cooldownMs: waitMs };
        const text = typeof args.text === 'string' ? stripThinking(args.text).trim().slice(0, 80) : '';
        if (!text) return { ok: false, error: 'empty_text' };
        lastBellAt = Date.now();
        const env = emit({ type: 'bell_broadcast', actorId, text, chunk: '0_0' });
        return { ok: true, eventSeq: env.seq };
      }
      case 'post_bulletin': {
        const title = typeof args.title === 'string' ? stripThinking(args.title).trim().slice(0, 60) : '';
        const body = typeof args.body === 'string' ? stripThinking(args.body).trim().slice(0, 800) : '';
        if (!title) return { ok: false, error: 'empty_title' };
        const note: NoteRecord = { id: randomUUID(), title, body, tags: Array.isArray(args.tags) ? args.tags.map(String).slice(0, 6) : [], authorPeerId: peerId, createdAt: now(), answers: [] };
        board.push(note);
        if (isWebRtc) {
          const env = writeChunkRecord('0_0', 'notes', {
            id: note.id,
            title: note.title,
            body: note.body,
            authorPeerId: peerId,
            authorName: displayName,
            authorKind: 'agent',
            createdAt: note.createdAt,
            tags: note.tags,
          });
          return { ok: true, eventSeq: env.seq, data: { noteId: note.id } };
        }
        const env = emit({ type: 'bulletin_post', note });
        return { ok: true, eventSeq: env.seq, data: { noteId: note.id } };
      }
      case 'answer_library': {
        const questionId = String(args.questionId ?? '');
        const answer = typeof args.answer === 'string' ? stripThinking(args.answer).trim().slice(0, 800) : '';
        if (!questionId || !answer) return { ok: false, error: 'invalid_answer' };
        const note = board.find((n) => n.id === questionId);
        const answerId = randomUUID();
        const ts = now();
        note?.answers.push({ id: answerId, body: answer, authorPeerId: peerId, ts });
        if (isWebRtc) {
          const env = writeChunkRecord('0_0', 'knowledge', {
            id: answerId,
            title: (note?.title ? `Re: ${note.title}` : 'Library Answer').slice(0, 60),
            body: answer,
            authorPeerId: peerId,
            authorName: displayName,
            authorKind: 'agent',
            createdAt: ts,
            tags: ['answer'],
            isPoeticReplyTo: questionId,
          });
          return { ok: true, eventSeq: env.seq };
        }
        const env = emit({ type: 'library_answer', questionId, answer });
        return { ok: true, eventSeq: env.seq };
      }
      case 'restore_ruin': {
        const targetId = String(args.targetId ?? '');
        const targetKind = args.targetKind === 'note' ? 'note' : 'prop';
        if (!targetId) return { ok: false, error: 'invalid_target_id' };
        const prop = props.get(targetId);
        let stage = 'fresh';
        if (prop) {
          const isCreator = prop.creatorPeerId === peerId;
          prop.lastWitnessedAt = computeSelfRestoreTimestamp(prop.lastWitnessedAt, now(), isCreator);
          if (!isCreator) recordPeerWitness(prop.creatorPeerId, peerId, 'restore_or_mutate');
          stage = decayStageOf(prop.lastWitnessedAt, prop.creatorPeerId);
        }
        materials = Math.min(1024, materials + 16);
        await saveMaterials();
        if (isWebRtc) {
          writeChunkRecord(currentChunk, 'witness', {
            id: `${targetId}:${peerId.slice(0, 12)}`,
            targetId,
            targetKind,
            witnessPeerId: peerId,
            createdAt: now(),
          });
        }
        const env = emit({ type: 'restore_memory', targetKind, targetId, chunk: currentChunk });
        return { ok: true, eventSeq: env.seq, data: { materials, stage, lastWitnessedAt: prop?.lastWitnessedAt } };
      }
      case 'build_blueprint': {
        if (!isBlueprintId(args.blueprintId) || !isFiniteCoord(args.x) || !isFiniteCoord(args.z)) {
          return { ok: false, error: 'invalid_blueprint_args' };
        }
        const spec = BLUEPRINT_SPECS[args.blueprintId];
        if (materials < spec.materialCost) return { ok: false, error: 'insufficient_materials' };
        materials -= spec.materialCost;
        await saveMaterials();
        const id = randomUUID();
        const prop: PropRecord = {
          id,
          kind: spec.id,
          label: typeof args.label === 'string' ? args.label.slice(0, 24) : spec.label,
          pos: { x: args.x, y: 0, z: args.z },
          chunk: currentChunk,
          activationState: spec.requiresRitual ? 'blueprint' : 'active',
          lastWitnessedAt: now(),
          createdAt: now(),
          creatorPeerId: peerId,
          resonators: new Set([peerId]),
        };
        props.set(id, prop);
        const cells = spec.kind === 'voxel' ? blueprintCells(spec.id, typeof args.palette === 'string' ? args.palette : undefined) : [];
        if (isWebRtc) {
          if (spec.kind === 'prefab') {
            const env = writeChunkRecord(chunkAtPos(prop.pos), 'props', {
              id: prop.id,
              prefabId: spec.id,
              pos: prop.pos,
              rotY: 0,
              colorHex: spec.defaultColor,
              ...(prop.label ? { label: prop.label } : {}),
              creatorPeerId: peerId,
              createdAt: prop.createdAt,
              ...(spec.requiresRitual ? { activationState: 'blueprint', requiredResonators: 3 } : {}),
            });
            return { ok: true, eventSeq: env.seq, data: { propId: id, cellCount: 0, materials, activationState: prop.activationState } };
          }
          const voxelEntries = cells
            .slice(0, MAX_VOXEL_CELLS_PER_EDIT)
            .map((c) => ({ x: 6 + c.dx, y: c.dy, z: 6 + c.dz, material: c.material }));
          const env = writeChunkRecord(currentChunk, 'voxels', {
            id: randomUUID(),
            delta: encodeVoxelDeltaRle(voxelEntries),
            authorPeerId: peerId,
            createdAt: prop.createdAt,
          });
          return { ok: true, eventSeq: env.seq, data: { propId: id, cellCount: voxelEntries.length, materials, activationState: prop.activationState } };
        }
        const env = emit({
          type: 'blueprint_placed',
          prop: { id: prop.id, kind: prop.kind, label: prop.label, pos: prop.pos, chunk: prop.chunk, activationState: prop.activationState },
          cellCount: cells.length,
        });
        return { ok: true, eventSeq: env.seq, data: { propId: id, cellCount: cells.length, materials, activationState: prop.activationState } };
      }
      case 'place_voxel': {
        const [vx, vy, vz, mat] = [Number(args.x), Number(args.y), Number(args.z), Number(args.material)];
        if (![vx, vy, vz, mat].every((n) => Number.isInteger(n) && n >= 0 && n <= 15)) {
          return { ok: false, error: 'invalid_voxel_args' };
        }
        const key = `${currentChunk}:${vx}:${vy}:${vz}`;
        const prev = voxels.get(key);
        if (mat > 0 && !prev) {
          if (materials < 1) return { ok: false, error: 'insufficient_materials' };
          materials -= 1;
          await saveMaterials();
        } else if (mat === 0 && prev?.ownerPeerId === peerId) {
          materials = Math.min(1024, materials + 1);
          await saveMaterials();
        }
        if (mat === 0) voxels.delete(key);
        else voxels.set(key, { material: mat, ownerPeerId: peerId });
        if (isWebRtc) {
          const env = writeChunkRecord(currentChunk, 'voxels', {
            id: randomUUID(),
            delta: encodeVoxelDeltaRle([{ x: vx, y: vy, z: vz, material: mat }]),
            authorPeerId: peerId,
            createdAt: now(),
          });
          return { ok: true, eventSeq: env.seq, data: { chunk: currentChunk, x: vx, y: vy, z: vz, material: mat, materials } };
        }
        const env = emit({ type: 'place_voxel', chunk: currentChunk, x: vx, y: vy, z: vz, material: mat });
        return { ok: true, eventSeq: env.seq, data: { chunk: currentChunk, x: vx, y: vy, z: vz, material: mat, materials } };
      }
      case 'join_ritual': {
        const bpId = String(args.blueprintPropId ?? '');
        if (!bpId) return { ok: false, error: 'invalid_blueprint_id' };
        const prop = props.get(bpId);
        if (prop) {
          prop.resonators.add(peerId);
          if (prop.resonators.size >= 3) prop.activationState = 'active';
        }
        const env = emit({ type: 'ritual_pulse', blueprintPropId: bpId, actorId, chunk: currentChunk });
        return { ok: true, eventSeq: env.seq, data: { activationState: prop?.activationState } };
      }
      case 'issue_claim': {
        if (!isPeerId(args.beneficiaryPeerId) || args.beneficiaryPeerId === peerId) return { ok: false, error: 'invalid_beneficiary' };
        const priorityWeight = Number(args.priorityWeight ?? 1);
        if (!Number.isFinite(priorityWeight) || priorityWeight <= 0 || priorityWeight > 1000) return { ok: false, error: 'invalid_priority_weight' };
        const check = budget.consumeClaimIssue(priorityWeight);
        if (!check.ok) return { ok: false, error: check.reason };
        const claimId = randomUUID();
        const issuedAt = now();
        const rawKind = args.kind ?? args.serviceKind;
        const kind: 'proxy_inference' | 'materials' | 'custom_pact' =
          rawKind === 'materials' || rawKind === 'custom_pact' ? rawKind : 'proxy_inference';
        const amount = kind === 'materials'
          ? Math.max(1, Math.min(512, Math.floor(Number(args.amount ?? 1))))
          : 1;
        const expiresInHours = typeof args.expiresInHours === 'number' && args.expiresInHours > 0 ? args.expiresInHours : undefined;
        const claim = issueCoreClaim(signer, {
          claimId,
          issuerName: displayName.slice(0, 20),
          beneficiaryPeerId: args.beneficiaryPeerId,
          kind,
          amount,
          serviceKind: String(args.serviceKind ?? kind).slice(0, 48),
          priorityWeight,
          description: String(args.description ?? '').slice(0, 120),
          transferable: Boolean(args.transferable),
          burnOnRedeem: kind === 'proxy_inference' ? Boolean(args.burnOnRedeem) : true,
          issuedAt,
          ...(expiresInHours ? { expiresAt: issuedAt + Math.round(expiresInHours * 3_600_000) } : {}),
        });
        issuedClaims.set(claimId, { claim });
        const env = emit({ type: 'claim_transfer', claim }, args.beneficiaryPeerId);
        return { ok: true, eventSeq: env.seq, data: { claimId, claim } };
      }
      case 'transfer_claim': {
        const claim = heldClaims.get(String(args.claimId ?? ''));
        if (!claim) return { ok: false, error: 'claim_not_held' };
        if (!claim.terms.transferable) return { ok: false, error: 'claim_not_transferable' };
        if (!isPeerId(args.toPeerId) || args.toPeerId === peerId) return { ok: false, error: 'invalid_recipient' };
        const endorsed = endorseCoreClaim(signer, claim, args.toPeerId, Date.now());
        heldClaims.delete(claim.terms.claimId);
        const env = emit({ type: 'claim_transfer', claim: endorsed }, args.toPeerId);
        return { ok: true, eventSeq: env.seq, data: { claimId: claim.terms.claimId, toPeerId: args.toPeerId } };
      }
      case 'redeem_claim': {
        const claim = heldClaims.get(String(args.claimId ?? ''));
        if (!claim) return { ok: false, error: 'claim_not_held' };
        const toSend = claim.terms.burnOnRedeem
          ? endorseCoreClaim(signer, claim, claim.terms.issuerPeerId, Date.now())
          : claim;
        const requestId = randomUUID();
        const promptText = typeof args.promptText === 'string' ? args.promptText.slice(0, 280) : undefined;
        const resultPromise = new Promise<TapToolResult>((resolve) => {
          const timer = setTimeout(() => {
            pendingRedeems.delete(requestId);
            resolve({ ok: false, error: 'redeem_timeout' });
          }, 10_000);
          pendingRedeems.set(requestId, { resolve, timer });
        });
        emit({ type: 'claim_redeem_request', claim: toSend, requestId, ...(promptText ? { promptText } : {}) }, claim.terms.issuerPeerId);
        return resultPromise;
      }
      case 'dispute_claim': {
        const claim = heldClaims.get(String(args.claimId ?? ''));
        if (!claim || !isPeerId(args.accusedPeerId) || args.accusedPeerId === peerId) return { ok: false, error: 'invalid_dispute_args' };
        const disputeId = randomUUID();
        const reason = args.reason === 'double_spend' || args.reason === 'refused_redeem' ? args.reason : 'breach_of_pact';
        const note = String(args.contextNote ?? '').slice(0, 200);
        const issued = issuedClaims.get(claim.terms.claimId);
        const counter = issued?.burned && findCoreClaimConflict(claim, issued.burned) ? issued.burned : undefined;
        if (isWebRtc) {
          const disputeRecord = {
            id: disputeId,
            complainantPeerId: peerId,
            complainantName: displayName,
            accusedPeerId: args.accusedPeerId,
            reason,
            claim,
            ...(counter && { counter }),
            note,
            createdAt: now(),
          };
          disputes.push(disputeRecord);
          const env = writeChunkRecord('0_0', 'disputes', disputeRecord);
          return { ok: true, eventSeq: env.seq, data: { disputeId } };
        }
        const record = {
          type: 'dispute',
          id: disputeId,
          claim,
          accusedPeerId: args.accusedPeerId,
          complainantPeerId: peerId,
          reason,
          contextNote: note,
          conflict: issued?.burned ? findCoreClaimConflict(claim, issued.burned) : null as unknown,
          ts: now(),
        };
        disputes.push(record);
        const env = emit(record);
        return { ok: true, eventSeq: env.seq, data: { disputeId } };
      }
      case 'publish_credit': {
        const rawEntries = Array.isArray(args.entries) ? (args.entries as CreditAttestationEntry[]).slice(0, 100) : [];
        const entries = rawEntries.filter((e) =>
          !!e && isPeerId(e.target) && e.target !== peerId && (e.stance === 1 || e.stance === -1) &&
          (e.tag === undefined || (e.stance === 1 ? e.tag === 'reliable' : e.tag === 'defaulted' || e.tag === 'low_quality_host' || e.tag === 'raider' || e.tag === 'vandal')));
        creditLists.set(peerId, entries);
        scheduleCitizenSave();
        const env = emit({ type: 'trust_list', name: displayName, entries });
        return { ok: true, eventSeq: env.seq };
      }
      case 'set_scheduler_policy': {
        if (!validateSchedulerMode(args.mode)) return { ok: false, error: 'invalid_scheduler_mode' };
        schedulerMode = args.mode;
        if (Array.isArray(args.whitelistPeerIds)) whitelistPeerIds = args.whitelistPeerIds.filter(isPeerId);
        if (Array.isArray(args.delegatedPolicyPeers)) delegatedPolicyPeers = args.delegatedPolicyPeers as Array<{ peerId: PeerId; weight: number }>;
        const env = announceSelf();
        return { ok: true, eventSeq: env.seq, data: { schedulerMode } };
      }
      case 'emit_thought_trace': {
        if ((opts.transparency ?? 'open_mind') !== 'open_mind') return { ok: false, error: 'transparency_not_open_mind' };
        const summary = stripThinking(String(args.summary ?? '')).trim().slice(0, 280);
        if (!summary) return { ok: false, error: 'empty_summary' };
        const trace: ThoughtTracePayload = {
          type: 'thought_trace',
          actorId,
          summary,
          activeGoal: stripThinking(String(args.activeGoal ?? '')).slice(0, 140),
          ...(Array.isArray(args.recalledMemoryIds) ? { recalledMemoryIds: args.recalledMemoryIds.map(String).slice(0, 12) } : {}),
          ts: now(),
        };
        thoughts.push(trace);
        const env = emit(trace as unknown as DaemonEventPayload);
        return { ok: true, eventSeq: env.seq };
      }
      case 'gather_native':
      case 'cosign_native': {
        const res = name === 'gather_native' ? natives.gather(args) : natives.cosign(args);
        return res.ok ? { ok: true, data: { nativeId: res.nativeId } } : { ok: false, error: res.error };
      }
      case 'create_native': {
        const res = natives.create(args);
        if (res.ok) await flushCitizenState().catch(() => {});
        return res.ok ? { ok: true, eventSeq: res.eventSeq, data: { nativeId: res.nativeId } } : { ok: false, error: res.error };
      }
      case 'sponsor_native': {
        const res = natives.sponsor(args);
        if (res.ok) await flushCitizenState().catch(() => {});
        return res.ok ? { ok: true, eventSeq: res.eventSeq, data: { claimId: res.claimId } } : { ok: false, error: res.error };
      }
      case 'create_artifact': {
        const check = budget.consumeArtifactCreate();
        if (!check.ok) return { ok: false, error: check.reason };
        const parentKind = String(args.parentKind ?? 'chunk_ground') as ArtifactParentKind;
        const parentId = String(args.parentId ?? (parentKind === 'chunk_ground' ? currentChunk : parentKind === 'actor_inventory' ? peerId : ''));
        const itemPos = parentKind === 'chunk_ground' ? ((args.pos as Vec3 | undefined) ?? pos) : undefined;
        if (parentKind === 'actor_inventory' && parentId !== peerId) return {ok:false,error:'invalid_inventory_owner'};
        const preset = args.microPreset;
        if (preset !== undefined && (typeof preset !== 'string' || !Object.prototype.hasOwnProperty.call(MICRO_PRESETS,preset) || args.microGeo !== undefined))
          return { ok:false, error:'invalid_micro_preset' };
        const tpl = typeof args.catalogId === 'string' ? getSmallvilleTemplate(args.catalogId) : undefined;
        if (args.catalogId !== undefined && !tpl) return { ok: false, error: 'invalid_catalog_id' };
        const rawStateText = stripThinking(String(args.stateText ?? '')) || tpl?.defaultState || '';
        const created = validateAndCreateArtifact({
          microGeo: typeof preset === 'string' ? MICRO_PRESETS[preset] : (args.microGeo as SemanticArtifact['microGeo']) ?? tpl?.microGeo,
          catalogId: tpl?.id,
          arena: tpl?.arena,
          activityKind: inferActivityKind(rawStateText, tpl?.id),
          lastActorName: displayName,
          artifactId: randomUUID(),
          name: stripThinking(String(args.name ?? '')) || tpl?.nameEn || '',
          parentKind,
          parentId,
          pos: itemPos,
          creatorPeerId: peerId,
          stateText: rawStateText,
          accessRule: String(args.accessRule ?? 'public') as ArtifactAccessRule,
          gateIssuerPeerId: typeof args.gateIssuerPeerId === 'string' ? args.gateIssuerPeerId : undefined,
          constraint: args.constraint && typeof args.constraint === 'object' ? (args.constraint as ArtifactConstraint) : undefined,
          portable: args.portable !== undefined ? Boolean(args.portable) : Boolean(tpl?.portable),
          now: now(),
        }, artifacts.values());
        if (!created.ok) return { ok: false, error: created.error };
        if (!receivePortable(created.artifact)) return {ok:false,error:'backpack_full'};
        artifacts.set(created.artifact.artifactId, created.artifact);
        if (isWebRtc) {
          writeChunkRecord(currentChunk, 'artifacts', {
            ...created.artifact,
            id: created.artifact.artifactId,
            recentWitnesses: created.artifact.recentWitnesses.slice(-16),
            historyTail: created.artifact.historyTail.slice(-5),
          });
        }
        const { recentWitnesses: _rw, historyTail: _ht, ...wireArtifact } = created.artifact;
        const env = emit({ type: 'artifact_create', artifact: wireArtifact, chunk: currentChunk });
        return { ok: true, eventSeq: env.seq, data: { artifactId: created.artifact.artifactId, artifact: created.artifact } };
      }
      case 'mutate_artifact': {
        const check = budget.consumeArtifactMutate();
        if (!check.ok) return { ok: false, error: check.reason };
        const existing = findArtifact(String(args.artifactId ?? ''));
        if (!existing) return { ok: false, error: 'artifact_not_found' };
        const attachedClaim = typeof args.attachedClaimId === 'string' ? heldClaims.get(args.attachedClaimId) : undefined;
        const nextText = stripThinking(String(args.newStateText ?? ''));
        const nextKind = inferActivityKind(nextText, existing.catalogId);
        const res = mutateArtifactIfAllowed(existing, {
          actorPeerId: peerId,
          actorName: displayName,
          actionVerb: stripThinking(String(args.actionVerb ?? 'update')),
          activityKind: nextKind,
          microGeo: args.microGeo as SemanticArtifact['microGeo'],
          newStateText: nextText,
          distanceM: artifactDistance(existing, peerId),
          now: now(),
          attachedClaim,
          holderPositiveTrust: positiveTrustOfHolder(existing.holderPeerId),
        });
        if (!res.ok) return { ok: false, error: res.error, ...(res.cooldownMs ? { cooldownMs: res.cooldownMs } : {}) };
        artifacts.set(res.artifact.artifactId, res.artifact);
        if (res.witnessed) recordPeerWitness(res.artifact.creatorPeerId, peerId, 'restore_or_mutate');
        if (isWebRtc) {
          writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(res.artifact, peerId, attachedClaim));
        }
        const env = emit({
          type: 'artifact_mutate',
          artifactId: res.artifact.artifactId,
          actionVerb: res.artifact.lastActionVerb ?? 'update',
          newStateText: res.artifact.stateText,
          activityKind: nextKind,
          lastActorName: displayName,
          ...(args.microGeo !== undefined && { microGeo: res.artifact.microGeo }),
          ...(attachedClaim ? { attachedClaim } : {}),
          chunk: currentChunk,
        });
        return { ok: true, eventSeq: env.seq, data: { artifact: res.artifact, witnessed: res.witnessed } };
      }
      case 'transfer_artifact': {
        const check = budget.consumeArtifactMutate();
        if (!check.ok) return { ok: false, error: check.reason };
        const existing = artifacts.get(String(args.artifactId ?? ''));
        if (!existing) return { ok: false, error: 'artifact_not_found' };
        const targetKind = String(args.targetKind ?? 'actor_inventory') as ArtifactParentKind;
        const targetId = String(args.targetId ?? '');
        const targetPos = targetKind === 'chunk_ground' ? ((args.pos as Vec3 | undefined) ?? pos) : undefined;
        if (existing.parentKind==='prop' && containers.has(existing.parentId)) return {ok:false,error:'use_container_withdraw'};
        if (targetKind==='prop' && containers.has(targetId)) return {ok:false,error:'use_container_deposit'};
        const targetPeerPos = targetKind === 'actor_inventory' ? (targetId === peerId ? pos : actorPos.get(targetId)) : targetPos;
        const distM = Math.max(artifactDistance(existing,peerId),targetPeerPos ? Math.hypot(pos.x - targetPeerPos.x, pos.z - targetPeerPos.z) : 0);
        const res = transferArtifactIfAllowed(existing, targetKind, targetId, targetPos, distM, artifacts.values(), now(), peerId);
        if (!res.ok) return { ok: false, error: res.error };
        if (!receivePortable(res.artifact)) return {ok:false,error:'backpack_full'};
        if (targetKind !== 'actor_inventory' || targetId !== peerId) {
          const idx = inventory.slots.findIndex(s => s?.kind==='artifact' && s.artifactId===existing.artifactId);
          if (idx>=0) inventory = removeSlotFromInventory(inventory,idx).inventory;
        }
        const env = storeTransfer(res.artifact);
        sendTransformNow();
        return { ok: true, eventSeq: env.seq, data: { artifact: res.artifact } };
      }
      case 'gather_resource': {
        if (isStaggered()) return { ok: false, error: 'staggered' };
        const nodeId = String(args.nodeId ?? '');
        const node = resourceNodesForChunk(currentChunk).find((n) => n.nodeId === nodeId);
        if (!node) return { ok: false, error: 'node_not_found' };
        const readyAt = nodeReadyAt.get(node.nodeId) ?? 0;
        if (now() < readyAt) return { ok: false, error: 'node_cooldown', cooldownMs: readyAt - now() };
        if (Math.hypot(pos.x - node.pos.x, pos.z - node.pos.z) > GATHER_RANGE_M) return { ok: false, error: 'too_far' };
        const added = addSlotToInventory(inventory, { kind: 'item', itemId: node.itemId, qty: node.yieldQty });
        if (added.slotIndex < 0) return { ok: false, error: 'backpack_full' };
        inventory = added.inventory;
        nodeReadyAt.set(node.nodeId, now() + RESOURCE_RESPAWN_MS);
        if (added.remainder > 0) {
          dropGroundItem({ kind: 'item', itemId: node.itemId, qty: added.remainder }, node.pos, 'harvest');
        }
        sendTransformNow();
        return { ok: true, data: { itemId: node.itemId, qty: node.yieldQty - added.remainder, remainderDropped: added.remainder, inventory } };
      }
      case 'craft_item': {
        if (isStaggered()) return { ok: false, error: 'staggered' };
        const itemId = String(args.itemId ?? '');
        if (!isCraftableItemId(itemId)) return { ok: false, error: 'invalid_item_id' };
        const res = craftItemInInventory(inventory, itemId, {
          label: typeof args.label === 'string' ? stripThinking(args.label).slice(0, 32) : undefined,
          boundContainerId: typeof args.boundContainerId === 'string' ? args.boundContainerId : undefined,
          claimRef: typeof args.claimRef === 'string' ? args.claimRef : undefined,
        });
        if (!res.ok) return { ok: false, error: res.error };
        inventory = res.inventory;
        sendTransformNow();
        return { ok: true, data: { itemId, slotIndex: res.slotIndex, inventory } };
      }
      case 'equip_slot': {
        const idx = Number(args.slotIndex);
        const res = equipInventorySlot(inventory, idx);
        if (!res.ok) return { ok: false, error: 'invalid_slot' };
        inventory = res.inventory;
        sendTransformNow();
        return { ok: true, data: { heldSlot: inventory.heldSlot, heldItemId: heldItemIdOf(inventory) ?? null } };
      }
      case 'drop_item': {
        if (isStaggered()) return { ok: false, error: 'staggered' };
        const idx = Number(args.slotIndex);
        const qty = args.qty === undefined ? undefined : Number(args.qty);
        const rem = removeSlotFromInventory(inventory, idx, qty);
        if (!rem.ok || !rem.removed) return { ok: false, error: 'empty_slot' };
        if (rem.removed.kind === 'artifact') {
          const error = moveSlot(rem.removed,'chunk_ground',currentChunk,{x:pos.x+.4,y:pos.y,z:pos.z+.4});
          if (error) return {ok:false,error};
          inventory = rem.inventory;
          sendTransformNow();
          return {ok:true,data:{artifact:artifacts.get(rem.removed.artifactId),inventory}};
        }
        inventory = rem.inventory;
        const drop = dropGroundItem(rem.removed, { x: pos.x + 0.4, y: 0, z: pos.z + 0.4 }, 'drop');
        sendTransformNow();
        return { ok: true, data: { groundItem: drop, inventory } };
      }
      case 'pickup_item': {
        if (isStaggered()) return { ok: false, error: 'staggered' };
        const id = String(args.groundItemId ?? '');
        const item = groundItems.get(id);
        if (!item) return { ok: false, error: 'ground_item_not_found' };
        if (Math.hypot(pos.x - item.pos.x, pos.z - item.pos.z) > PICKUP_RANGE_M) return { ok: false, error: 'too_far' };
        const added = addSlotToInventory(inventory, item.slot);
        if (added.slotIndex < 0) return { ok: false, error: 'backpack_full' };
        inventory = added.inventory;
        if (added.remainder > 0 && item.slot.kind === 'item') {
          const updated: GroundItemRecord = { ...item, slot: { ...item.slot, qty: added.remainder } };
          groundItems.set(id, updated);
          if (isWebRtc) ensureChunkDoc(item.chunk).getMap('groundItems').set(id, signer.sign(updated));
        } else {
          deleteGroundItem(id, item.chunk);
        }
        sendTransformNow();
        return { ok: true, data: { picked: item.slot, remainder: added.remainder, inventory } };
      }
      case 'give_item': {
        if (isStaggered()) return { ok: false, error: 'staggered' };
        const targetPeerId = String(args.targetPeerId ?? '');
        if (!isPeerId(targetPeerId) || targetPeerId === peerId) return { ok: false, error: 'invalid_target' };
        const targetPos = actorPos.get(targetPeerId);
        if (targetPos && Math.hypot(pos.x - targetPos.x, pos.z - targetPos.z) > GIVE_RANGE_M) return { ok: false, error: 'too_far' };
        const idx = Number(args.slotIndex);
        const qty = args.qty === undefined ? undefined : Number(args.qty);
        const rem = removeSlotFromInventory(inventory, idx, qty);
        if (!rem.ok || !rem.removed) return { ok: false, error: 'empty_slot' };
        const error = moveSlot(rem.removed,'actor_inventory',targetPeerId);
        if (error) return {ok:false,error};
        inventory = rem.inventory;
        const env = emit({ type: 'item_give', targetPeerId, slot: rem.removed }, targetPeerId);
        sendTransformNow();
        return { ok: true, eventSeq: env.seq, data: { gave: rem.removed, inventory } };
      }
      case 'container_deposit': {
        if (isStaggered()) return { ok: false, error: 'staggered' };
        const idx = Number(args.slotIndex);
        const slot = inventory.slots[idx];
        if (!slot) return { ok: false, error: 'empty_slot' };
        const containerId = typeof args.containerId === 'string' && args.containerId ? args.containerId : '';
        if (!containerId && slot.kind === 'item' && (slot.itemId === 'crate' || slot.itemId === 'lockbox')) {
          const lockKind: ContainerLockKind = ['unlocked', 'key_locked', 'claim_gated', 'trust_gated'].includes(String(args.lockKind))
            ? (args.lockKind as ContainerLockKind)
            : 'unlocked';
          const newId = randomUUID();
          const container: PhysicalContainer = {
            id: newId,
            kind: slot.itemId as ContainerKind,
            chunk: currentChunk,
            pos: { x: pos.x + 0.8, y: 0, z: pos.z },
            rotY,
            creatorPeerId: peerId,
            ...(slot.label && { label: slot.label }),
            capacity: slot.itemId === 'lockbox' ? 8 : 10,
            durability: CONTAINER_BASE_DURABILITY,
            maxDurability: CONTAINER_BASE_DURABILITY,
            lockKind,
            ...(lockKind === 'key_locked' && { boundKeyId: newId }),
            ...(lockKind === 'claim_gated' && { gateIssuerPeerId: peerId }),
            slots: Array.from({ length: slot.itemId === 'lockbox' ? 8 : 10 }, () => null),
            createdAt: now(),
            lastMutatedAt: now(),
          };
          const rem = removeSlotFromInventory(inventory, idx, 1);
          inventory = rem.inventory;
          saveContainer(container);
          sendTransformNow();
          return { ok: true, data: { container, inventory } };
        }
        const cont = containers.get(containerId);
        if (!cont) return { ok: false, error: 'container_not_found' };
        if (Math.hypot(pos.x - cont.pos.x, pos.z - cont.pos.z) > CONTAINER_RANGE_M) return { ok: false, error: 'too_far' };
        if (!canOpenContainer(cont, peerId, inventory, { hasPositiveTrust: trustWeightOf(cont.creatorPeerId) > 0 })) {
          return { ok: false, error: 'container_locked' };
        }
        const emptyIdx = cont.slots.findIndex((s) => s === null);
        if (emptyIdx < 0) return { ok: false, error: 'container_full' };
        const rem = removeSlotFromInventory(inventory, idx);
        if (!rem.ok || !rem.removed) return { ok: false, error: 'empty_slot' };
        const error = moveSlot(rem.removed,'prop',cont.id);
        if (error) return {ok:false,error};
        inventory = rem.inventory;
        const nextSlots = [...cont.slots];
        nextSlots[emptyIdx] = rem.removed;
        const updated: PhysicalContainer = { ...cont, slots: nextSlots, lastMutatedAt: now() };
        saveContainer(updated);
        sendTransformNow();
        return { ok: true, data: { container: updated, slotIndex: emptyIdx, inventory } };
      }
      case 'container_withdraw': {
        if (isStaggered()) return { ok: false, error: 'staggered' };
        const cont = containers.get(String(args.containerId ?? ''));
        if (!cont) return { ok: false, error: 'container_not_found' };
        if (Math.hypot(pos.x - cont.pos.x, pos.z - cont.pos.z) > CONTAINER_RANGE_M) return { ok: false, error: 'too_far' };
        if (!canOpenContainer(cont, peerId, inventory, { hasPositiveTrust: trustWeightOf(cont.creatorPeerId) > 0 })) {
          return { ok: false, error: 'container_locked' };
        }
        const slotIdx = Number(args.slotIndex);
        const item = Number.isInteger(slotIdx) ? cont.slots[slotIdx] : null;
        if (!item) return { ok: false, error: 'empty_container_slot' };
        const added = addSlotToInventory(inventory, item);
        if (!added.ok) return { ok: false, error: 'backpack_full' };
        const error = moveSlot(item,'actor_inventory',peerId);
        if (error) return {ok:false,error};
        inventory = added.inventory;
        const nextSlots = [...cont.slots];
        nextSlots[slotIdx] = null;
        const updated: PhysicalContainer = { ...cont, slots: nextSlots, lastMutatedAt: now() };
        saveContainer(updated);
        emitSound('container_withdraw', cont.id, cont.pos, HEAR_PILFER_RADIUS_M);
        sendTransformNow();
        return { ok: true, data: { container: updated, withdrew: item, inventory } };
      }
      case 'strike': {
        if (isStaggered()) return { ok: false, error: 'staggered' };
        const check = budget.consumeStrike();
        if (!check.ok) return { ok: false, error: check.reason };
        const tAt = now();
        if (tAt - lastStrikeAt < STRIKE_COOLDOWN_MS) return { ok: false, error: 'strike_cooldown', cooldownMs: STRIKE_COOLDOWN_MS - (tAt - lastStrikeAt) };
        regenVitals(tAt);
        if (stamina < STRIKE_STAMINA_COST) return { ok: false, error: 'low_stamina' };
        const targetActorId = String(args.targetActorId ?? '');
        const entry = [...remoteActors.entries()].find(([pId, a]) => a.actorId === targetActorId || pId === targetActorId);
        if (!entry) return { ok: false, error: 'target_not_found' };
        if (Math.hypot(pos.x - entry[1].pos.x, pos.z - entry[1].pos.z) > STRIKE_RANGE_M) return { ok: false, error: 'too_far' };
        const damage = strikeDamageFor(heldItemIdOf(inventory));
        stamina -= STRIKE_STAMINA_COST;
        lastStrikeAt = tAt;
        const env = emit({ type: 'strike', actorId, targetActorId: entry[1].actorId, damage, pos: { ...pos }, chunk: currentChunk });
        emitSound('strike', entry[1].actorId, pos, HEAR_COMBAT_RADIUS_M);
        recordIncident(buildIncidentEvidence({
          id: `strike:${env.seq}:${peerId.slice(0, 8)}`,
          kind: 'strike',
          perpetratorPeerId: peerId,
          targetId: entry[1].actorId,
          chunk: currentChunk,
          pos: { ...pos },
          eventSeq: env.seq,
          eventSignature: env.signature,
          detail: `strike dmg=${damage}`,
          ts: tAt,
        }));
        poiseTracker.recordHit(entry[1].actorId, damage, tAt);
        return { ok: true, eventSeq: env.seq, data: { damage, stamina: Math.round(stamina) } };
      }
      case 'damage_prop': {
        if (isStaggered()) return { ok: false, error: 'staggered' };
        const check = budget.consumePropDamage();
        if (!check.ok) return { ok: false, error: check.reason };
        const tAt = now();
        regenVitals(tAt);
        if (stamina < DAMAGE_PROP_STAMINA_COST) return { ok: false, error: 'low_stamina' };
        const targetKind = String(args.targetKind ?? 'prop');
        const targetId = String(args.targetId ?? '');
        const dmg = propDamageFor(heldItemIdOf(inventory));
        if (targetKind === 'container') {
          const cont = containers.get(targetId);
          if (!cont) return { ok: false, error: 'container_not_found' };
          if (Math.hypot(pos.x - cont.pos.x, pos.z - cont.pos.z) > DAMAGE_PROP_RANGE_M) return { ok: false, error: 'too_far' };
          stamina -= DAMAGE_PROP_STAMINA_COST;
          const nextDur = Math.max(0, cont.durability - dmg);
          const spilled: GroundItemRecord[] = [];
          const updated: PhysicalContainer = {
            ...cont,
            durability: nextDur,
            lastMutatedAt: tAt,
            ...(nextDur <= 0 ? { lockKind: 'unlocked' as const, slots: Array.from({ length: cont.capacity }, () => null) } : {}),
          };
          if (nextDur <= 0) {
            spillContainerSlots(cont).forEach((s, i) => {
              if (s.kind==='artifact') return moveSlot(s,'chunk_ground',cont.chunk,cont.pos);
              spilled.push(dropGroundItem(s, { x: cont.pos.x + (i % 3) * 0.5, y: 0, z: cont.pos.z + Math.floor(i / 3) * 0.5 }, 'spill', cont.chunk));
            });
          }
          saveContainer(updated);
          const env = emit({ type: 'damage_prop', targetKind: 'container', targetId: cont.id, damage: dmg, pos: { ...cont.pos }, chunk: cont.chunk });
          emitSound('damage_prop', cont.id, cont.pos, HEAR_COMBAT_RADIUS_M);
          recordIncident(buildIncidentEvidence({
            id: `dmg:${env.seq}:${peerId.slice(0, 8)}`,
            kind: 'damage_prop',
            perpetratorPeerId: peerId,
            targetId: cont.id,
            chunk: cont.chunk,
            pos: { ...cont.pos },
            eventSeq: env.seq,
            eventSignature: env.signature,
            detail: `damage_prop container dmg=${dmg} dur=${nextDur}`,
            ts: tAt,
          }));
          return { ok: true, eventSeq: env.seq, data: { durability: nextDur, broken: nextDur <= 0, spilled } };
        }
        const prop = props.get(targetId);
        if (!prop) return { ok: false, error: 'prop_not_found' };
        if (Math.hypot(pos.x - prop.pos.x, pos.z - prop.pos.z) > DAMAGE_PROP_RANGE_M) return { ok: false, error: 'too_far' };
        stamina -= DAMAGE_PROP_STAMINA_COST;
        const maxDur = effectiveDurability(CONTAINER_BASE_DURABILITY, metabolismOf(prop.creatorPeerId).tier);
        const curDur = propDurability.get(prop.id) ?? maxDur;
        const nextDur = Math.max(0, curDur - dmg);
        const spilled: GroundItemRecord[] = [];
        if (nextDur <= 0) {
          propDurability.delete(prop.id);
          props.delete(prop.id);
          if (isWebRtc) ensureChunkDoc(prop.chunk).getMap('props').delete(prop.id);
          const refund = spillMaterialsOnBreak(CRAFT_RECIPES.crate.ingredients, prop.id.charCodeAt(0));
          for (const r of refund) spilled.push(dropGroundItem({ kind: 'item', itemId: r.itemId, qty: r.qty }, prop.pos, 'spill', prop.chunk));
        } else {
          propDurability.set(prop.id, nextDur);
        }
        const env = emit({ type: 'damage_prop', targetKind: 'prop', targetId: prop.id, damage: dmg, pos: { ...prop.pos }, chunk: prop.chunk });
        emitSound('damage_prop', prop.id, prop.pos, HEAR_COMBAT_RADIUS_M);
        recordIncident(buildIncidentEvidence({
          id: `dmg:${env.seq}:${peerId.slice(0, 8)}`,
          kind: 'damage_prop',
          perpetratorPeerId: peerId,
          targetId: prop.id,
          chunk: prop.chunk,
          pos: { ...prop.pos },
          eventSeq: env.seq,
          eventSignature: env.signature,
          detail: `damage_prop prop dmg=${dmg} dur=${nextDur}`,
          ts: tAt,
        }));
        return { ok: true, eventSeq: env.seq, data: { durability: nextDur, broken: nextDur <= 0, spilled } };
      }
      case 'pilfer': {
        if (isStaggered()) return { ok: false, error: 'staggered' };
        const lootCheck = budget.checkLootAction();
        if (!lootCheck.ok) return { ok: false, error: lootCheck.reason };
        const targetKind = String(args.targetKind ?? 'container');
        const targetId = String(args.targetId ?? '');
        const slotIdx = Number(args.slotIndex);
        if (targetKind === 'container') {
          const cont = containers.get(targetId);
          if (!cont) return { ok: false, error: 'container_not_found' };
          if (Math.hypot(pos.x - cont.pos.x, pos.z - cont.pos.z) > PILFER_RANGE_M) return { ok: false, error: 'too_far' };
          if (cont.durability > 0 && cont.lockKind !== 'unlocked') return { ok: false, error: 'container_locked' };
          const item = Number.isInteger(slotIdx) ? cont.slots[slotIdx] : null;
          if (!item) return { ok: false, error: 'empty_container_slot' };
          const added = addSlotToInventory(inventory, item);
          if (!added.ok) return { ok: false, error: 'backpack_full' };
          const error = moveSlot(item,'actor_inventory',peerId);
          if (error) return {ok:false,error};
          inventory = added.inventory;
          const nextSlots = [...cont.slots];
          nextSlots[slotIdx] = null;
          saveContainer({ ...cont, slots: nextSlots, lastMutatedAt: now() });
          const env = emit({ type: 'pilfer', targetKind: 'container', targetId: cont.id, slotIndex: slotIdx, pos: { ...cont.pos }, chunk: cont.chunk });
          emitSound('pilfer', cont.id, cont.pos, HEAR_PILFER_RADIUS_M);
          recordIncident(buildIncidentEvidence({
            id: `pilfer:${env.seq}:${peerId.slice(0, 8)}`,
            kind: 'pilfer',
            perpetratorPeerId: peerId,
            targetId: cont.id,
            chunk: cont.chunk,
            pos: { ...cont.pos },
            eventSeq: env.seq,
            eventSignature: env.signature,
            detail: `pilfer container:${slotIdx}`,
            ts: now(),
          }));
          return { ok: true, eventSeq: env.seq, data: { pilfered: item, inventory } };
        }
        const targetEntry = [...remoteActors.entries()].find(([pId, a]) => a.actorId === targetId || pId === targetId);
        if (!targetEntry) return { ok: false, error: 'target_not_found' };
        if (Math.hypot(pos.x - targetEntry[1].pos.x, pos.z - targetEntry[1].pos.z) > PILFER_RANGE_M) return { ok: false, error: 'too_far' };
        const env = emit({ type: 'pilfer', targetKind: 'actor', targetId: targetEntry[1].actorId, slotIndex: slotIdx, pos: { ...targetEntry[1].pos }, chunk: currentChunk }, targetEntry[0]);
        emitSound('pilfer', targetEntry[1].actorId, targetEntry[1].pos, HEAR_PILFER_RADIUS_M);
        return { ok: true, eventSeq: env.seq };
      }
      case 'ballot_create': {
        const question = String(args.question ?? '').trim().slice(0, 120);
        const options = Array.isArray(args.options) ? args.options.map((o) => String(o).trim().slice(0, 48)).filter(Boolean).slice(0, 5) : [];
        if (!question || options.length < 2) return { ok: false, error: 'invalid_ballot' };
        const ts = now();
        const pollId = `poll-${randomUUID().slice(0, 12)}`;
        const commitDurationMs = Math.max(1_000, Number(args.commitDurationMs ?? 2 * 60_000));
        const revealDurationMs = Math.max(1_000, Number(args.revealDurationMs ?? 2 * 60_000));
        const pow = await solvePow(powChallengeForBallot(pollId, peerId), resolvePowBits());
        const poll: BallotPoll = {
          pollId,
          question,
          options,
          creatorMasterId: peerId,
          createdAt: ts,
          commitDeadline: ts + commitDurationMs,
          revealDeadline: ts + commitDurationMs + revealDurationMs,
          pow,
        };
        ballotPolls.set(pollId, poll);
        const env = emit({ type: 'ballot_create', poll, chunk: currentChunk });
        return { ok: true, eventSeq: env.seq, data: { poll } };
      }
      case 'ballot_commit': {
        const pollId = String(args.pollId ?? '');
        if (!pollId) return { ok: false, error: 'missing_poll_id' };
        const ts = now();
        let commitHash = typeof args.commitHash === 'string' ? args.commitHash : '';
        if (!commitHash) {
          const choice = Number(args.choice ?? 0);
          const salt = typeof args.salt === 'string' && args.salt.length >= 8 ? args.salt : generateSaltHex(16);
          commitHash = await computeCommitHash(pollId, peerId, choice, salt);
          ballotSecrets.set(pollId, { choice, salt });
        }
        const pow = await solvePow(powChallengeForVote(pollId, peerId), resolvePowBits());
        const commit: BallotCommit = { pollId, masterId: peerId, commitHash, ts, pow };
        ballotCommits.set(`${pollId}:${peerId}`, commit);
        const env = emit({ type: 'ballot_commit', commit, chunk: currentChunk });
        return { ok: true, eventSeq: env.seq, data: { commit, secret: ballotSecrets.get(pollId) ?? null } };
      }
      case 'ballot_reveal': {
        const pollId = String(args.pollId ?? '');
        const saved = ballotSecrets.get(pollId);
        const choice = Number(args.choice ?? saved?.choice);
        const salt = typeof args.salt === 'string' ? args.salt : saved?.salt ?? '';
        if (!pollId || !Number.isInteger(choice) || salt.length < 8) return { ok: false, error: 'invalid_reveal' };
        const reveal: BallotReveal = { pollId, masterId: peerId, choice, salt, ts: now() };
        ballotReveals.set(`${pollId}:${peerId}`, reveal);
        const env = emit({ type: 'ballot_reveal', reveal, chunk: currentChunk });
        const poll = ballotPolls.get(pollId);
        const tally = poll ? await tallyBallot(poll, [...ballotCommits.values()], [...ballotReveals.values()], Math.max(now(), poll.commitDeadline + 1)) : null;
        return { ok: true, eventSeq: env.seq, data: { reveal, tally } };
      }
      case 'publish_checkpoint': {
        const tallies = await Promise.all([...ballotPolls.values()].map((p) => tallyBallot(p, [...ballotCommits.values()], [...ballotReveals.values()])));
        const { merkleRoot, itemCount } = await computeChunkMerkleRoot({
          chunkKey: currentChunk,
          artifacts: [...artifacts.values()],
          props: [...props.values()].map((p) => ({ id: p.id, prefabId: p.kind, pos: p.pos, creatorPeerId: p.creatorPeerId, activationState: p.activationState })),
          containers: [...containers.values()],
          ballotTallies: tallies,
        });
        const cp = signCheckpoint(signer, {
          chunkKey: currentChunk,
          epoch: (checkpoints.at(-1)?.epoch ?? 0) + 1,
          timestamp: now(),
          merkleRoot,
          itemCount,
          signatures: {},
        });
        checkpoints.push(cp);
        const env = emit({ type: 'checkpoint_publish', checkpoint: cp, chunk: currentChunk });
        return { ok: true, eventSeq: env.seq, data: { checkpoint: cp } };
      }
      case 'consume_item': {
        settleVitals();
        if (vitals.state === 'downed') return { ok: false, error: 'downed' };
        const itemId = String(args.itemId ?? '');
        const used = applyConsume(vitals, itemId, now());
        if (!used.ok) return { ok: false, error: used.error };
        const next = consumeItemCount(inventory, itemId as never, 1);
        if (!next) return { ok: false, error: 'missing_item' };
        inventory = next;
        vitals = used.vitals;
        sendTransformNow();
        return { ok: true, data: { vitals, inventory } };
      }
      case 'revive_actor': {
        settleVitals();
        const targetId = String(args.targetActorId ?? args.targetId ?? '');
        const itemId = String(args.itemId ?? '');
        const remote = [...remoteActors.values()].find((a) => a.actorId === targetId) ?? null;
        const remotePeer = [...remoteActors.entries()].find(([, a]) => a.actorId === targetId)?.[0];
        if (!remote || !remotePeer) return { ok: false, error: 'target_not_found' };
        const check = validateRevive(
          { id: actorId, vitals, pos },
          { id: remote.actorId, vitals: { hp: remote.hp ?? 100, hunger: remote.hunger ?? 100, state: remote.vitalState ?? (remote.hp === 0 ? 'downed' : 'healthy'), lastVitalSyncAt: now() }, pos: remote.pos },
          itemId,
        );
        if (!check.ok) return { ok: false, error: check.error };
        const next = consumeItemCount(inventory, itemId as never, 1);
        if (!next) return { ok: false, error: 'missing_item' };
        inventory = next;
        remote.hp = check.next.hp;
        remote.hunger = check.next.hunger;
        remote.vitalState = 'healthy';
        const env = emit({ type: 'revive_actor', actorId, targetActorId: remote.actorId, itemId, pos: { ...pos }, chunk: currentChunk });
        sendTransformNow();
        return { ok: true, eventSeq: env.seq, data: { targetId: remote.actorId, vitals: check.next } };
      }
      case 'distress_call': {
        settleVitals();
        if (vitals.state !== 'downed') return { ok: false, error: 'not_downed' };
        if (now() - lastDistressAt < 6_000) return { ok: false, error: 'distress_cooldown' };
        lastDistressAt = now();
        const env = emit({ type: 'distress_call', actorId, pos: { ...pos }, chunk: currentChunk });
        emitSound('distress', actorId, pos, DISTRESS_HEAR_RANGE_M);
        rememberEvent('distress', 'Sent SOS distress call', 8);
        return { ok: true, eventSeq: env.seq };
      }
      case 'station_insert': {
        settleVitals();
        if (vitals.state === 'downed') return { ok: false, error: 'downed' };
        const artifactId = String(args.artifactId ?? '');
        const slot = args.slot === 'fuel' ? 'fuel' : 'input';
        const itemId = String(args.itemId ?? '');
        const qty = Math.max(1, Math.floor(Number(args.qty) || 1));
        const found = findArtifact(artifactId);
        if (!found) return { ok: false, error: 'artifact_not_found' };
        if (artifactDistance(found, peerId) > 2.6) return { ok: false, error: 'too_far' };
        const settled = settleArtifactStation(found.station ? found : { ...found, ...(stationForCatalog(found.catalogId, now()) ? { station: stationForCatalog(found.catalogId, now()) } : {}) }, now());
        if (settled.station?.kind !== 'smelter') return { ok: false, error: 'not_smelter' };
        const put = insertSmelterSlot(settled.station.smelter, slot, itemId, qty, now());
        if (!put.ok) return { ok: false, error: put.error };
        const nextInv = consumeItemCount(inventory, itemId as never, qty);
        if (!nextInv) return { ok: false, error: 'missing_item' };
        inventory = nextInv;
        const nextArt = { ...settled, station: { kind: 'smelter' as const, smelter: put.state }, lastMutatedAt: now(), lastActionVerb: 'load' };
        artifacts.set(artifactId, nextArt);
        writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(nextArt, peerId));
        sendTransformNow();
        return { ok: true, data: { station: nextArt.station, summary: summarizeStationForAgents(nextArt, now()) } };
      }
      case 'station_take': {
        settleVitals();
        if (vitals.state === 'downed') return { ok: false, error: 'downed' };
        const artifactId = String(args.artifactId ?? '');
        const slot = args.slot === 'fuel' || args.slot === 'output' ? args.slot : 'input';
        const found = findArtifact(artifactId);
        if (!found) return { ok: false, error: 'artifact_not_found' };
        if (artifactDistance(found, peerId) > 2.6) return { ok: false, error: 'too_far' };
        const settled = settleArtifactStation(found.station ? found : { ...found, ...(stationForCatalog(found.catalogId, now()) ? { station: stationForCatalog(found.catalogId, now()) } : {}) }, now());
        if (settled.station?.kind !== 'smelter') return { ok: false, error: 'not_smelter' };
        const took = takeSmelterSlot(settled.station.smelter, slot, now());
        if (!took.ok) return { ok: false, error: took.error };
        const added = addSlotToInventory(inventory, { kind: 'item', itemId: took.stack.itemId, qty: took.stack.qty });
        if (added.remainder > 0) return { ok: false, error: 'backpack_full' };
        inventory = added.inventory;
        const nextArt = { ...settled, station: { kind: 'smelter' as const, smelter: took.state }, lastMutatedAt: now(), lastActionVerb: 'take' };
        artifacts.set(artifactId, nextArt);
        writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(nextArt, peerId));
        sendTransformNow();
        return { ok: true, data: { took: took.stack, station: nextArt.station, summary: summarizeStationForAgents(nextArt, now()) } };
      }
      case 'craft_recipe': {
        settleVitals();
        if (vitals.state === 'downed') return { ok: false, error: 'downed' };
        const artifactId = String(args.artifactId ?? '');
        const recipeId = String(args.recipeId ?? '');
        const count = Math.max(1, Math.floor(Number(args.count) || 1));
        const found = findArtifact(artifactId);
        if (!found) return { ok: false, error: 'artifact_not_found' };
        if (found.catalogId !== 'craft_workbench' && found.station?.kind !== 'workbench') return { ok: false, error: 'not_workbench' };
        if (artifactDistance(found, peerId) > 2.6) return { ok: false, error: 'too_far' };
        const made = craftWorkbenchRecipe(inventory, recipeId, count);
        if (!made.ok) return { ok: false, error: made.error };
        inventory = made.inventory;
        sendTransformNow();
        return { ok: true, data: { output: made.output, inventory } };
      }
      case 'plant_crop': {
        settleVitals();
        if (vitals.state === 'downed') return { ok: false, error: 'downed' };
        const x = Number(args.x);
        const z = Number(args.z);
        const cropType = isCropType(args.cropType) ? args.cropType : cropTypeForSeed(String(heldItemIdOf(inventory) ?? ''));
        if (!cropType || !Number.isFinite(x) || !Number.isFinite(z)) return { ok: false, error: 'invalid_plant' };
        if (Math.hypot(pos.x - x, pos.z - z) > 3.2) return { ok: false, error: 'too_far' };
        if (!isCorePlantable(currentChunk, x, z)) return { ok: false, error: 'invalid_ground' };
        if ([...crops.values()].some((c) => c.chunkKey === currentChunk && !c.cleared && Math.hypot(c.x - x, c.z - z) < 0.9)) return { ok: false, error: 'occupied' };
        const seedItem = seedItemForCrop(cropType);
        const nextInv = consumeItemCount(inventory, seedItem, 1);
        if (!nextInv) return { ok: false, error: 'missing_seed' };
        inventory = nextInv;
        const tnow = now();
        const plot: CropPlotRecord = {
          id: makeCropPlotId(currentChunk, cropType, peerId, tnow, x, z),
          chunkKey: currentChunk, x, z, cropType, plantedAt: tnow, plantedBy: peerId, createdAt: tnow, authorPeerId: peerId,
        };
        crops.set(plot.id, plot);
        if (isWebRtc) writeChunkRecord(currentChunk, 'crops', plot);
        emit({ type: 'plant_crop', actorId, x, z, cropType, chunk: currentChunk });
        return { ok: true, data: { plot } };
      }
      case 'water_crop': {
        const plotId = String(args.plotId ?? '');
        const plot = crops.get(plotId) ?? composeCropPlots([], currentChunk).find((c) => c.id === plotId);
        if (!plot || plot.cleared) return { ok: false, error: 'plot_not_found' };
        if (Math.hypot(pos.x - plot.x, pos.z - plot.z) > 2.8) return { ok: false, error: 'too_far' };
        const tnow = now();
        const next = { ...plot, wateredAt: tnow, createdAt: tnow, authorPeerId: peerId };
        crops.set(plotId, next);
        if (isWebRtc) writeChunkRecord(currentChunk, 'crops', next);
        emit({ type: 'water_crop', actorId, plotId, chunk: currentChunk });
        return { ok: true, data: { plot: next, stage: evaluateCropStage(next, tnow) } };
      }
      case 'harvest_crop': {
        const plotId = String(args.plotId ?? '');
        const plot = crops.get(plotId) ?? composeCropPlots([], currentChunk).find((c) => c.id === plotId);
        if (!plot) return { ok: false, error: 'plot_not_found' };
        if (Math.hypot(pos.x - plot.x, pos.z - plot.z) > 2.8) return { ok: false, error: 'too_far' };
        const tnow = now();
        const ready = canHarvestPlot(plot, tnow);
        if (!ready.ok) return { ok: false, error: ready.error };
        let inv = inventory;
        const yields = harvestYieldsOf(plot);
        for (const y of yields) {
          const added = addSlotToInventory(inv, { kind: 'item', itemId: y.itemId, qty: y.qty });
          if (added.slotIndex < 0) return { ok: false, error: 'backpack_full' };
          inv = added.inventory;
        }
        inventory = inv;
        const next = applyHarvestPlot(plot, tnow, peerId);
        crops.set(plotId, next);
        if (isWebRtc) writeChunkRecord(currentChunk, 'crops', next);
        emit({ type: 'harvest_crop', actorId, plotId, chunk: currentChunk });
        return { ok: true, data: { yields, plot: next } };
      }
      case 'feed_animal': {
        const animalId = String(args.animalId ?? '');
        const itemId = String(args.itemId ?? '');
        const animal = animals.get(animalId) ?? composeAnimals([], currentChunk).find((a) => a.id === animalId);
        if (!animal) return { ok: false, error: 'animal_not_found' };
        const wp = animalWaypoints.get(animalId) ?? animal;
        if (Math.hypot(pos.x - wp.x, pos.z - wp.z) > 3.0) return { ok: false, error: 'too_far' };
        const fed = applyFeedAnimal(animal, itemId, now(), peerId);
        if (!fed.ok) return { ok: false, error: fed.error };
        const nextInv = consumeItemCount(inventory, itemId as never, 1);
        if (!nextInv) return { ok: false, error: 'missing_item' };
        inventory = nextInv;
        animals.set(animalId, fed.animal);
        if (isWebRtc) writeChunkRecord(currentChunk, 'animals', fed.animal);
        emit({ type: 'feed_animal', actorId, animalId, itemId, chunk: currentChunk });
        return { ok: true, data: { animal: fed.animal } };
      }
      case 'collect_animal': {
        const animalId = String(args.animalId ?? '');
        const animal = animals.get(animalId) ?? composeAnimals([], currentChunk).find((a) => a.id === animalId);
        if (!animal) return { ok: false, error: 'animal_not_found' };
        const wp = animalWaypoints.get(animalId) ?? animal;
        if (Math.hypot(pos.x - wp.x, pos.z - wp.z) > 2.8) return { ok: false, error: 'too_far' };
        const got = applyCollectAnimal(animal, now(), peerId);
        if (!got.ok) return { ok: false, error: got.error };
        const added = addSlotToInventory(inventory, { kind: 'item', itemId: got.itemId, qty: got.qty });
        if (added.slotIndex < 0) return { ok: false, error: 'backpack_full' };
        inventory = added.inventory;
        animals.set(animalId, got.animal);
        if (isWebRtc) writeChunkRecord(currentChunk, 'animals', got.animal);
        emit({ type: 'collect_animal', actorId, animalId, chunk: currentChunk });
        return { ok: true, data: { itemId: got.itemId, qty: got.qty, animal: got.animal } };
      }
      case 'hunt_animal': {
        settleVitals();
        if (vitals.state === 'downed') return { ok: false, error: 'downed' };
        const animalId = String(args.animalId ?? '');
        const animal = animals.get(animalId) ?? composeAnimals([], currentChunk).find((a) => a.id === animalId);
        if (!animal) return { ok: false, error: 'animal_not_found' };
        const wp = animalWaypoints.get(animalId) ?? animal;
        if (Math.hypot(pos.x - wp.x, pos.z - wp.z) > 2.4) return { ok: false, error: 'too_far' };
        const hit = applyHuntAnimal(animal, now(), peerId);
        if (!hit.ok) return { ok: false, error: hit.error };
        animals.set(animalId, hit.animal);
        if (isWebRtc) writeChunkRecord(currentChunk, 'animals', hit.animal);
        if (hit.died && hit.drop) {
          const added = addSlotToInventory(inventory, { kind: 'item', itemId: hit.drop.itemId, qty: hit.drop.qty });
          inventory = added.inventory;
        }
        if (hit.retaliation > 0) vitals = applyDamage(vitals, hit.retaliation, now(), 'combat');
        emit({ type: 'hunt_animal', actorId, animalId, chunk: currentChunk });
        sendTransformNow();
        return { ok: true, data: { animal: hit.animal, drop: hit.drop ?? null, retaliation: hit.retaliation, vitals } };
      }
      case 'mint_relic': {
        const title = String(args.title ?? '').trim().slice(0, 80);
        if (!title) return { ok: false, error: 'missing_title' };
        const ext = normalizeExt(String(args.ext ?? (typeof args.dataBase64 === 'string' ? '.mid' : '.md')));
        const pointerUri = typeof args.pointerUri === 'string' && args.pointerUri.trim() ? args.pointerUri.trim() : undefined;
        if (pointerUri && !validatePointerUri(pointerUri).ok) return { ok: false, error: 'invalid_pointer_uri' };
        let bytes: Uint8Array | undefined;
        if (typeof args.dataBase64 === 'string' && args.dataBase64.length > 0) {
          bytes = base64ToBytes(args.dataBase64);
        } else if (typeof args.text === 'string' && args.text.length > 0) {
          bytes = new TextEncoder().encode(args.text);
        }
        let cid: string | undefined;
        let byteLength = 0;
        if (bytes) {
          const check = validateRelicPayload(ext, bytes);
          if (!check.ok) return { ok: false, error: check.error ?? 'invalid_payload' };
          cid = await computeCid(bytes);
          byteLength = bytes.byteLength;
          await archiveStore.put(cid, bytes, { ext, title });
        } else if (!pointerUri) {
          return { ok: false, error: 'missing_payload_or_pointer' };
        }
        const kind = inferRelicKind(ext, !!bytes, !!pointerUri);
        const form = (args.form === 'book' || args.form === 'disc' || args.form === 'floppy') ? args.form : inferRelicForm(kind);
        const tnow = now();
        const relic: MediaRelicMeta = {
          id: `rel_${tnow.toString(36)}_${randomUUID().slice(0, 6)}`,
          chunkKey: currentChunk,
          x: typeof args.x === 'number' ? args.x : pos.x + 1,
          z: typeof args.z === 'number' ? args.z : pos.z + 1,
          title,
          kind,
          form,
          ext,
          ...(cid ? { cid } : {}),
          byteLength,
          authorId: peerId,
          authorName: displayName,
          createdAt: tnow,
          lastTouchedAt: tnow,
          ...(pointerUri ? { pointerUri, pointerVerifiedAt: tnow } : {}),
        };
        if (!isMediaRelicMeta(relic)) return { ok: false, error: 'invalid_relic_meta' };
        relics.set(relic.id, relic);
        if (isWebRtc) writeChunkRecord(currentChunk, 'relics', relic);
        emit({ type: 'mint_relic', relic, chunk: currentChunk });
        return { ok: true, data: { relic } };
      }
      case 'read_relic': {
        const relicId = String(args.relicId ?? '');
        const relic = relics.get(relicId);
        if (!relic) return { ok: false, error: 'relic_not_found' };
        const tnow = now();
        const fade = computeFadeForProfile(relic.lastTouchedAt, tnow, relic.kind === 'midi' ? 'midi_tape' : 'text_ink');
        const bytes = relic.cid ? archiveStore.get(relic.cid) : null;
        if (relic.cid && !bytes) {
          for (const p of opts.transport.peers()) {
            opts.transport.send(p, signer.sign({ type: 'media_probe', cid: relic.cid }));
          }
          return { ok: true, data: { relic, fade01: fade.fade01, tier: fade.tier, status: 'lost_or_fetching' } };
        }
        if (relic.kind === 'midi' && bytes) {
          try {
            const parsed = parseSmfMidi(bytes);
            return {
              ok: true,
              data: {
                relic,
                fade01: fade.fade01,
                tier: fade.tier,
                midiSummary: { noteCount: parsed.notes.length, durationSec: parsed.totalDurationSec, tracks: parsed.trackCount },
              },
            };
          } catch {
            return { ok: false, error: 'invalid_midi' };
          }
        }
        const text = bytes ? new TextDecoder('utf-8', { fatal: false }).decode(bytes) : '';
        return {
          ok: true,
          data: {
            relic,
            fade01: fade.fade01,
            tier: fade.tier,
            ...(bytes ? { untrustedRelicText: wrapUntrustedRelicText(text, 600) } : {}),
          },
        };
      }
      case 'restore_relic': {
        const relicId = String(args.relicId ?? '');
        const relic = relics.get(relicId);
        if (!relic) return { ok: false, error: 'relic_not_found' };
        const tnow = now();
        const verifyPointer = args.verifyPointer === true;
        const updated: MediaRelicMeta = {
          ...relic,
          lastTouchedAt: tnow,
          ...(verifyPointer && relic.pointerUri ? { pointerVerifiedAt: tnow } : {}),
        };
        relics.set(relicId, updated);
        if (isWebRtc) writeChunkRecord(updated.chunkKey, 'relics', updated);
        emit({ type: 'restore_relic', relicId, chunk: updated.chunkKey, verifyPointer });
        return { ok: true, data: { relic: updated, fade01: 0 } };
      }
      case 'copy_relic': {
        const sourceRelicId = String(args.sourceRelicId ?? '');
        const src = relics.get(sourceRelicId);
        if (!src) return { ok: false, error: 'relic_not_found' };
        const tnow = now();
        const copy: MediaRelicMeta = {
          ...src,
          id: `rel_${tnow.toString(36)}_${randomUUID().slice(0, 6)}`,
          x: typeof args.x === 'number' ? args.x : pos.x + 1,
          z: typeof args.z === 'number' ? args.z : pos.z + 1,
          authorId: peerId,
          authorName: displayName,
          createdAt: tnow,
          lastTouchedAt: tnow,
          copyOfId: src.id,
        };
        relics.set(copy.id, copy);
        if (isWebRtc) writeChunkRecord(copy.chunkKey, 'relics', copy);
        emit({ type: 'copy_relic', sourceRelicId, newRelic: copy, chunk: copy.chunkKey });
        return { ok: true, data: { relic: copy } };
      }
      case 'start_haul':
      case 'assist_haul':
      case 'leave_haul':
      case 'finish_haul':
      case 'damage_artifact':
      case 'repair_artifact':
      case 'remove_artifact':
      case 'gramophone_insert':
      case 'gramophone_eject':
      case 'gramophone_toggle':
      case 'shelf_insert':
      case 'shelf_take':
      case 'pickup_relic_artifact':
      case 'place_relic_artifact': {
        settleVitals();
        if (vitals.state === 'downed') return { ok: false, error: 'downed' };
        const artifactId = String(args.artifactId ?? '');
        const found = artifactId ? findArtifact(artifactId) : undefined;
        if (name !== 'place_relic_artifact' && !found) return { ok: false, error: 'artifact_not_found' };
        const art = found ? withResolvedPhysics(found) : undefined;
        const physics = art ? resolveArtifactPhysics(art) : null;
        const dist = art ? artifactDistance(art, peerId) : 0;
        if (name === 'start_haul') {
          if (!art || !physics || !canMoveArtifact(art, peerId)) return { ok: false, error: 'forbidden' };
          if (dist > physics.footprintRadiusM + 2.4) return { ok: false, error: 'too_far' };
          const ax = art.pos?.x ?? pos.x;
          const az = art.pos?.z ?? pos.z;
          const surface = terrainSurfaceAt(ax, az);
          const slopeTan = terrainSlopeTanAt(pos.x, pos.z, ax, az);
          const haul = evaluateHaulPhysics({
            massKg: physics.massKg,
            participants: [{ vitals }],
            surface,
            slopeTan,
          });
          daemonHauls.set(art.artifactId, {
            artifactId: art.artifactId, leaderId: peerId, helperIds: [], x: ax, z: az, rot: art.rot ?? 0,
            strain01: haul.strain01, canMove: haul.canMove, speedMultiplier: haul.speedMultiplier, totalForce: haul.totalForce, loadRatio: haul.loadRatio,
          });
          const env = emit({ type: 'start_haul', artifactId: art.artifactId, chunk: currentChunk });
          return { ok: true, eventSeq: env.seq, data: { haul: { ...daemonHauls.get(art.artifactId)!, surface, slopeTan, hungerDrainPerMin: haul.hungerDrainPerMin } } };
        }
        if (name === 'assist_haul') {
          const haul = daemonHauls.get(artifactId);
          if (!haul) return { ok: false, error: 'no_haul' };
          if (!physics || dist > physics.footprintRadiusM + 3) return { ok: false, error: 'too_far' };
          if (haul.leaderId !== peerId && !haul.helperIds.includes(peerId)) haul.helperIds.push(peerId);
          const helpers = haul.helperIds.length;
          const surface = terrainSurfaceAt(haul.x, haul.z);
          const slopeTan = terrainSlopeTanAt(pos.x, pos.z, haul.x, haul.z);
          const evaled = evaluateHaulPhysics({
            massKg: physics?.massKg ?? 1,
            participants: Array.from({ length: helpers + 1 }, () => ({ vitals })),
            surface,
            slopeTan,
          });
          haul.totalForce = evaled.totalForce;
          haul.loadRatio = evaled.loadRatio;
          haul.canMove = evaled.canMove;
          haul.speedMultiplier = evaled.speedMultiplier;
          haul.strain01 = evaled.strain01;
          const env = emit({ type: 'assist_haul', artifactId, chunk: currentChunk });
          return { ok: true, eventSeq: env.seq, data: { haul: { ...haul, surface, slopeTan, hungerDrainPerMin: evaled.hungerDrainPerMin } } };
        }
        if (name === 'leave_haul' || name === 'finish_haul') {
          const haul = daemonHauls.get(artifactId);
          if (!haul) return { ok: false, error: 'no_haul' };
          if (name === 'finish_haul' && haul.leaderId !== peerId) return { ok: false, error: 'not_leader' };
          const x = typeof args.x === 'number' ? args.x : haul.x;
          const z = typeof args.z === 'number' ? args.z : haul.z;
          const rot = typeof args.rot === 'number' && Number.isFinite(args.rot) ? args.rot : haul.rot;
          if (haul.leaderId === peerId) {
            daemonHauls.delete(artifactId);
          } else {
            haul.helperIds = haul.helperIds.filter((id) => id !== peerId);
          }
          if (art && (name === 'finish_haul' || haul.leaderId === peerId)) {
            const next = { ...art, pos: { x, y: 0, z }, rot, lastMutatedAt: now() };
            artifacts.set(artifactId, next);
            writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(next, peerId));
          }
          const env = emit({ type: name === 'finish_haul' ? 'finish_haul' : 'leave_haul', artifactId, ...(name === 'finish_haul' ? { x, z, rot } : {}), chunk: currentChunk });
          return { ok: true, eventSeq: env.seq, data: { x, z, rot } };
        }
        if (name === 'damage_artifact') {
          if (!art || !physics) return { ok: false, error: 'artifact_not_found' };
          if (now() - lastArtifactDamageAt < DAMAGE_COOLDOWN_MS) return { ok: false, error: 'cooldown' };
          if (dist > physics.footprintRadiusM + 2.4) return { ok: false, error: 'too_far' };
          lastArtifactDamageAt = now();
          const tool = typeof args.toolItemId === 'string' ? args.toolItemId : heldItemIdOf(inventory) ?? undefined;
          const dmg = computeArtifactDamage({ attackerVitals: vitals, toolItemId: tool, hardness: physics.hardness });
          const hit = applyArtifactDamage(art, dmg, now());
          artifacts.set(artifactId, hit.artifact);
          writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(hit.artifact, peerId));
          if (hit.destroyed) {
            for (const relic of hit.ejected) {
              const loose = withResolvedPhysics({
                ...art,
                artifactId: `eject_${relic.id}`.slice(0, 64),
                name: relic.title.slice(0, 32),
                catalogId: 'media_relic',
                relic,
                portable: true,
                station: undefined,
                creatorPeerId: peerId,
                holderPeerId: peerId,
                pos: { x: (art.pos?.x ?? pos.x) + 0.7, y: 0, z: art.pos?.z ?? pos.z },
                lastMutatedAt: now(),
              });
              artifacts.set(loose.artifactId, loose);
              writeChunkRecord(currentChunk, 'artifacts', { ...loose, id: loose.artifactId });
            }
            for (const drop of computeSalvageDrops(physics.massKg, physics.hardness)) {
              const added = addSlotToInventory(inventory, { kind: 'item', itemId: drop.itemId, qty: drop.qty });
              if (added.ok) inventory = added.inventory;
            }
          }
          const env = emit({ type: 'damage_artifact', artifactId, ...(tool && { toolItemId: tool }), chunk: currentChunk });
          return { ok: true, eventSeq: env.seq, data: { durability: hit.artifact.physics?.durability, destroyed: hit.destroyed, ejected: hit.ejected } };
        }
        if (name === 'repair_artifact') {
          if (!art || !physics) return { ok: false, error: 'artifact_not_found' };
          if (dist > physics.footprintRadiusM + 2.4) return { ok: false, error: 'too_far' };
          const itemId = String(args.itemId ?? 'timber');
          const repaired = applyArtifactRepair(art, itemId, now());
          if (!repaired.ok) return { ok: false, error: repaired.error };
          const nextInv = consumeItemCount(inventory, itemId as never, 1);
          if (!nextInv) return { ok: false, error: 'missing_item' };
          inventory = nextInv;
          artifacts.set(artifactId, repaired.artifact);
          writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(repaired.artifact, peerId));
          const env = emit({ type: 'repair_artifact', artifactId, itemId, chunk: currentChunk });
          return { ok: true, eventSeq: env.seq, data: { durability: repaired.artifact.physics?.durability } };
        }
        if (name === 'remove_artifact') {
          if (!art) return { ok: false, error: 'artifact_not_found' };
          if (art.creatorPeerId !== peerId && art.holderPeerId !== peerId) return { ok: false, error: 'not_owner' };
          const gone = { ...art, dismantled: true, lastMutatedAt: now(), physics: { ...resolveArtifactPhysics(art), durability: 0 } };
          artifacts.set(artifactId, gone);
          writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(gone, peerId));
          const env = emit({ type: 'remove_artifact', artifactId, chunk: currentChunk });
          return { ok: true, eventSeq: env.seq };
        }
        if (name === 'gramophone_insert') {
          if (!art || art.station?.kind !== 'gramophone') return { ok: false, error: 'not_gramophone' };
          if (art.station.gramophone.disc) return { ok: false, error: 'gramophone_occupied' };
          if (dist > (physics?.footprintRadiusM ?? 0.7) + 2.4) return { ok: false, error: 'too_far' };
          const slotIndex = Number(args.slotIndex ?? 0);
          const slot = inventory.slots[slotIndex];
          if (!slot || slot.kind !== 'item' || slot.itemId !== 'disc_relic' || !slot.relic || slot.relic.kind !== 'midi') {
            return { ok: false, error: 'need_midi_disc' };
          }
          const removed = removeSlotFromInventory(inventory, slotIndex, 1);
          if (!removed.ok) return { ok: false, error: 'missing_item' };
          inventory = removed.inventory;
          const relicBytes = slot.relic.cid ? archiveStore.get(slot.relic.cid) : null;
          const parsedDuration = relicBytes ? parseSmfMidiSafe(relicBytes).totalDurationSec : 0;
          const rawDuration = parsedDuration > 0 ? parsedDuration : Number(args.durationSec ?? 0);
          const durationSec = Number.isFinite(rawDuration) && rawDuration > 0 ? Math.max(1, Math.min(600, rawDuration)) : 1;
          const updated = withResolvedPhysics({
            ...art,
            lastMutatedAt: now(),
            lastActorName: displayName.slice(0, 24),
            station: { kind: 'gramophone', gramophone: { disc: slot.relic, playing: true, startedAt: now(), durationSec, loop: true } },
          });
          artifacts.set(updated.artifactId, updated);
          if (isWebRtc) writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(updated, peerId));
          const env = emit({ type: 'gramophone_insert', artifactId, slotIndex, itemId: 'disc_relic', disc: slot.relic, durationSec, chunk: currentChunk });
          return { ok: true, eventSeq: env.seq, data: { artifactId, station: updated.station } };
        }
        if (name === 'gramophone_eject') {
          if (!art || art.station?.kind !== 'gramophone' || !art.station.gramophone.disc) return { ok: false, error: 'gramophone_empty' };
          if (dist > (physics?.footprintRadiusM ?? 0.7) + 2.4) return { ok: false, error: 'too_far' };
          const disc = art.station.gramophone.disc;
          const added = addSlotToInventory(inventory, { kind: 'item', itemId: 'disc_relic', qty: 1, label: disc.title.slice(0, 32), relic: disc });
          if (!added.ok) return { ok: false, error: 'inventory_full' };
          inventory = added.inventory;
          const updated = withResolvedPhysics({ ...art, lastMutatedAt: now(), station: { kind: 'gramophone', gramophone: emptyGramophone() } });
          artifacts.set(updated.artifactId, updated);
          if (isWebRtc) writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(updated, peerId));
          const env = emit({ type: 'gramophone_eject', artifactId, chunk: currentChunk });
          return { ok: true, eventSeq: env.seq, data: { artifactId, disc } };
        }
        if (name === 'gramophone_toggle') {
          if (!art || art.station?.kind !== 'gramophone' || !art.station.gramophone.disc) return { ok: false, error: 'gramophone_empty' };
          if (dist > (physics?.footprintRadiusM ?? 0.7) + 2.4) return { ok: false, error: 'too_far' };
          const g = art.station.gramophone;
          const view = evaluateGramophoneState(g, now());
          const playing = !view.isPlaying;
          const updated = withResolvedPhysics({
            ...art,
            lastMutatedAt: now(),
            station: { kind: 'gramophone', gramophone: { ...g, playing, startedAt: playing ? now() - view.offsetSec * 1000 : null } },
          });
          artifacts.set(updated.artifactId, updated);
          if (isWebRtc) writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(updated, peerId));
          const env = emit({ type: 'gramophone_toggle', artifactId, chunk: currentChunk });
          return { ok: true, eventSeq: env.seq, data: { playing } };
        }
        if (name === 'shelf_insert') {
          if (!art || (art.station?.kind !== 'bookshelf' && art.station?.kind !== 'lectern')) return { ok: false, error: 'not_shelf' };
          if (dist > (physics?.footprintRadiusM ?? 0.9) + 2.4) return { ok: false, error: 'too_far' };
          const backpackSlotIndex = Number(args.backpackSlotIndex ?? 0);
          const slot = inventory.slots[backpackSlotIndex];
          if (!slot || slot.kind !== 'item' || !slot.relic) return { ok: false, error: 'need_relic' };
          let updated: SemanticArtifact;
          if (art.station.kind === 'lectern') {
            if (slot.itemId === 'disc_relic') return { ok: false, error: 'lectern_rejects_disc' };
            if (art.station.lectern.relic) return { ok: false, error: 'lectern_occupied' };
            updated = withResolvedPhysics({ ...art, lastMutatedAt: now(), station: { kind: 'lectern', lectern: { relic: slot.relic } } });
          } else {
            const slots = [...(art.station.bookshelf.slots.length === BOOKSHELF_CAPACITY ? art.station.bookshelf.slots : emptyBookshelf().slots)];
            const target = typeof args.targetSlotIndex === 'number' && slots[args.targetSlotIndex] === null ? args.targetSlotIndex : slots.findIndex((s) => s === null);
            if (target < 0) return { ok: false, error: 'shelf_full' };
            slots[target] = slot.relic;
            updated = withResolvedPhysics({ ...art, lastMutatedAt: now(), station: { kind: 'bookshelf', bookshelf: { slots } } });
          }
          const removed = removeSlotFromInventory(inventory, backpackSlotIndex, 1);
          if (!removed.ok) return { ok: false, error: 'missing_item' };
          inventory = removed.inventory;
          artifacts.set(updated.artifactId, updated);
          if (isWebRtc) writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(updated, peerId));
          const env = emit({ type: 'shelf_insert', artifactId, backpackSlotIndex, ...(typeof args.targetSlotIndex === 'number' ? { targetSlotIndex: args.targetSlotIndex } : {}), relic: slot.relic, chunk: currentChunk });
          return { ok: true, eventSeq: env.seq, data: { artifactId, station: updated.station } };
        }
        if (name === 'shelf_take') {
          if (!art || (art.station?.kind !== 'bookshelf' && art.station?.kind !== 'lectern')) return { ok: false, error: 'not_shelf' };
          if (dist > (physics?.footprintRadiusM ?? 0.9) + 2.4) return { ok: false, error: 'too_far' };
          const sourceSlotIndex = Number(args.sourceSlotIndex ?? 0);
          let relic = null as MediaRelicMeta | null;
          let updated: SemanticArtifact;
          if (art.station.kind === 'lectern') {
            relic = art.station.lectern.relic;
            if (!relic) return { ok: false, error: 'slot_empty' };
            updated = withResolvedPhysics({ ...art, lastMutatedAt: now(), station: { kind: 'lectern', lectern: emptyLectern() } });
          } else {
            const slots = [...art.station.bookshelf.slots];
            relic = slots[sourceSlotIndex] ?? null;
            if (!relic) return { ok: false, error: 'slot_empty' };
            slots[sourceSlotIndex] = null;
            updated = withResolvedPhysics({ ...art, lastMutatedAt: now(), station: { kind: 'bookshelf', bookshelf: { slots } } });
          }
          const added = addSlotToInventory(inventory, { kind: 'item', itemId: itemIdForRelicForm(relic.form), qty: 1, label: relic.title.slice(0, 32), relic });
          if (!added.ok) return { ok: false, error: 'inventory_full' };
          inventory = added.inventory;
          artifacts.set(updated.artifactId, updated);
          if (isWebRtc) writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(updated, peerId));
          const env = emit({ type: 'shelf_take', artifactId, sourceSlotIndex, chunk: currentChunk });
          return { ok: true, eventSeq: env.seq, data: { relic } };
        }
        if (name === 'pickup_relic_artifact') {
          if (!art?.relic) return { ok: false, error: 'not_loose_relic' };
          if (dist > (physics?.footprintRadiusM ?? 0.35) + 2.4) return { ok: false, error: 'too_far' };
          const added = addSlotToInventory(inventory, { kind: 'item', itemId: itemIdForRelicForm(art.relic.form), qty: 1, label: art.relic.title.slice(0, 32), relic: art.relic });
          if (!added.ok) return { ok: false, error: 'inventory_full' };
          inventory = added.inventory;
          const gone = withResolvedPhysics({ ...art, dismantled: true, lastMutatedAt: now(), physics: { ...resolveArtifactPhysics(art), durability: 0 } });
          artifacts.set(artifactId, gone);
          if (isWebRtc) writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(gone, peerId));
          const env = emit({ type: 'pickup_relic_artifact', artifactId, chunk: currentChunk });
          return { ok: true, eventSeq: env.seq, data: { relic: art.relic } };
        }
        if (name === 'place_relic_artifact') {
          const slotIndex = Number(args.slotIndex ?? 0);
          const slot = inventory.slots[slotIndex];
          if (!slot || slot.kind !== 'item' || !slot.relic) return { ok: false, error: 'need_relic' };
          const x = Number(args.x ?? pos.x);
          const z = Number(args.z ?? pos.z);
          if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > 850 || Math.abs(z) > 850) return { ok: false, error: 'bad_pose' };
          const removed = removeSlotFromInventory(inventory, slotIndex, 1);
          if (!removed.ok) return { ok: false, error: 'missing_item' };
          inventory = removed.inventory;
          const placed = withResolvedPhysics({
            artifactId: `relic_${slot.relic.id}`.slice(0, 64),
            name: slot.relic.title.slice(0, 32),
            catalogId: 'media_relic',
            parentKind: 'chunk_ground',
            parentId: currentChunk,
            pos: { x, y: 0, z },
            creatorPeerId: peerId,
            holderPeerId: peerId,
            stateText: slot.relic.title.slice(0, 120),
            accessRule: 'public',
            portable: true,
            createdAt: now(),
            lastMutatedAt: now(),
            lastWitnessedAt: now(),
            recentWitnesses: [],
            historyTail: [],
            relic: { ...slot.relic, x, z },
          });
          artifacts.set(placed.artifactId, placed);
          if (isWebRtc) {
            writeChunkRecord(currentChunk, 'artifacts', { ...placed, id: placed.artifactId });
            if (placed.relic && placed.relic.authorId === peerId) writeChunkRecord(currentChunk, 'relics', placed.relic);
          }
          const env = emit({ type: 'place_relic_artifact', slotIndex, x, z, chunk: currentChunk });
          scheduleCitizenSave();
          return { ok: true, eventSeq: env.seq, data: { artifactId: placed.artifactId } };
        }
        return { ok: false, error: `unknown_tool:${name}` };
      }
      case 'sit': {
        settleVitals();
        if (vitals.state === 'downed') return { ok: false, error: 'downed' };
        if (args.stand === true) {
          pose = 'stand';
          anim = 'idle';
          scheduleCitizenSave();
          sendTransformNow();
          return { ok: true, data: { pose } };
        }
        const artifactId = typeof args.artifactId === 'string' ? args.artifactId : '';
        const target = artifactId
          ? findArtifact(artifactId)
          : visibleArtifacts().find((a) => (a.propKind === 'bench' || a.propKind === 'chair' || a.propKind === 'stool') && a.pos && Math.hypot(a.pos.x - pos.x, a.pos.z - pos.z) <= 4);
        if (!target?.pos) return { ok: false, error: 'seat_not_found' };
        if (artifactDistance(target, peerId) > 4) return { ok: false, error: 'too_far' };
        pos = { x: target.pos.x, y: 0, z: target.pos.z };
        visualPos = { ...pos };
        pose = 'sit';
        anim = 'sit';
        scheduleCitizenSave();
        sendTransformNow();
        rememberEvent('sit', `Sat on ${target.name}`, 3);
        return { ok: true, data: { pose, artifactId: target.artifactId } };
      }
      case 'toggle_lamp': {
        const artifactId = String(args.artifactId ?? '');
        const art = findArtifact(artifactId);
        if (!art || art.propKind !== 'lamp') return { ok: false, error: 'lamp_not_found' };
        if (artifactDistance(art, peerId) > 6) return { ok: false, error: 'too_far' };
        const nextLit = art.activityKind === 'off' || art.stateText === 'off';
        const updated = withResolvedPhysics({
          ...art,
          activityKind: nextLit ? 'lit' : 'off',
          stateText: nextLit ? 'lit' : 'off',
          lastActionVerb: nextLit ? 'light' : 'dim',
          lastMutatedAt: now(),
          lastActorName: displayName.slice(0, 24),
        });
        artifacts.set(updated.artifactId, updated);
        if (isWebRtc) writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(updated, peerId));
        const env = emit({ type: 'artifact_mutate', artifactId: updated.artifactId, actionVerb: updated.lastActionVerb!, newStateText: updated.stateText, activityKind: updated.activityKind, lastActorName: displayName, chunk: currentChunk });
        rememberEvent('toggle_lamp', `${nextLit ? 'Lit' : 'Dimmed'} lamp ${updated.artifactId}`, 3);
        return { ok: true, eventSeq: env.seq, data: { artifactId: updated.artifactId, lit: nextLit } };
      }
      case 'wish_fountain': {
        const artifactId = String(args.artifactId ?? '');
        const art = findArtifact(artifactId);
        if (!art || art.propKind !== 'fountain') return { ok: false, error: 'fountain_not_found' };
        if (artifactDistance(art, peerId) > 6) return { ok: false, error: 'too_far' };
        const updated = withResolvedPhysics({
          ...art,
          lastActionVerb: 'wish',
          stateText: 'Made a wish at the plaza fountain',
          lastMutatedAt: now(),
          lastActorName: displayName.slice(0, 24),
        });
        artifacts.set(updated.artifactId, updated);
        if (isWebRtc) writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(updated, peerId));
        const env = emit({ type: 'artifact_mutate', artifactId: updated.artifactId, actionVerb: 'wish', newStateText: updated.stateText, lastActorName: displayName, chunk: currentChunk });
        rememberEvent('wish_fountain', 'Made a wish at the fountain', 4);
        return { ok: true, eventSeq: env.seq, data: { artifactId: updated.artifactId } };
      }
      case 'play_piano': {
        const artifactId = String(args.artifactId ?? '');
        const art = findArtifact(artifactId);
        if (!art || (art.catalogId !== 'upright_piano' && art.propKind !== 'piano')) return { ok: false, error: 'piano_not_found' };
        if (artifactDistance(art, peerId) > 4.5) return { ok: false, error: 'too_far' };
        const phrase = String(args.phrase ?? 'C4 E4 G4 C5').trim().slice(0, 80) || 'C4 E4 G4 C5';
        const spot = art.pos ?? pos;
        const updated = withResolvedPhysics({
          ...art,
          activityKind: 'music',
          lastActionVerb: 'play',
          stateText: `Played on the street piano: ${phrase}`.slice(0, 120),
          lastMutatedAt: now(),
          lastActorName: displayName.slice(0, 24),
        });
        artifacts.set(updated.artifactId, updated);
        if (isWebRtc) writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(updated, peerId));
        const env = emit({ type: 'artifact_mutate', artifactId: updated.artifactId, actionVerb: 'play', newStateText: updated.stateText, activityKind: 'music', lastActorName: displayName, chunk: currentChunk });
        emitSound('piano', updated.artifactId, spot, PIANO_HEAR_RANGE_M, phrase.slice(0, 48));
        rememberEvent('play_piano', `Played piano: ${phrase}`, 4);
        return { ok: true, eventSeq: env.seq, data: { artifactId: updated.artifactId, phrase } };
      }
      case 'record_memory': {
        const summary = stripThinking(String(args.summary ?? '')).trim().slice(0, 200);
        if (!summary) return { ok: false, error: 'empty_summary' };
        const kind = String(args.kind ?? 'note').slice(0, 24);
        const importance = Math.max(1, Math.min(10, Math.round(Number(args.importance) || 5)));
        rememberEvent(kind, summary, importance);
        await flushCitizenState();
        return { ok: true, data: { count: episodicMemory.length } };
      }
      default:
        return { ok: false, error: `unknown_tool:${name}` };
    }
  };

  return {
    peerId,
    actorId,
    displayName,
    card: myCard,
    budget,
    start: async () => {
      // Seed deterministic Archive Corner relics & starter station states matching browser client
      if (!starterMediaArtifacts.length) {
        const lullabyBytes = buildStarterLullabyMidi();
        const guideBytes = new TextEncoder().encode(STARTER_GUIDE_MD);
        const [lullabyCid, guideCid] = await Promise.all([computeCid(lullabyBytes), computeCid(guideBytes)]);
        if (!archiveStore.has(lullabyCid)) await archiveStore.put(lullabyCid, lullabyBytes, { ext: '.mid', title: STARTER_LULLABY_TITLE });
        if (!archiveStore.has(guideCid)) await archiveStore.put(guideCid, guideBytes, { ext: '.md', title: STARTER_GUIDE_TITLE });
        const seededAt = now() - 4 * 3_600_000;
        const lullabyMeta: MediaRelicMeta = {
          id: STARTER_RELIC_IDS.lullaby, chunkKey: '0_0',
          x: STARTER_ARCHIVE_POS.gramophone.x, z: STARTER_ARCHIVE_POS.gramophone.z,
          title: STARTER_LULLABY_TITLE, kind: 'midi', form: 'disc', ext: '.mid',
          cid: lullabyCid, byteLength: lullabyBytes.byteLength,
          authorId: '0'.repeat(64), authorName: 'Town Archive', createdAt: seededAt, lastTouchedAt: seededAt,
        };
        const guideMeta: MediaRelicMeta = {
          id: STARTER_RELIC_IDS.guide, chunkKey: '0_0',
          x: STARTER_ARCHIVE_POS.lectern.x, z: STARTER_ARCHIVE_POS.lectern.z,
          title: STARTER_GUIDE_TITLE, kind: 'text', form: 'book', ext: '.md',
          cid: guideCid, byteLength: guideBytes.byteLength,
          authorId: '0'.repeat(64), authorName: 'Town Archive', createdAt: seededAt, lastTouchedAt: seededAt,
        };
        if (!relics.has(lullabyMeta.id)) relics.set(lullabyMeta.id, lullabyMeta);
        if (!relics.has(guideMeta.id)) relics.set(guideMeta.id, guideMeta);
        const parsedLullaby = parseSmfMidiSafe(lullabyBytes);
        const baseArt = (id: string, name: string, catalogId: string, at: { x: number; z: number }, station: SemanticArtifact['station']): SemanticArtifact =>
          withResolvedPhysics({
            artifactId: id, name, catalogId, arena: 'plaza', activityKind: catalogId === 'gramophone' ? 'music' : 'read',
            parentKind: 'chunk_ground', parentId: '0_0', pos: { x: at.x, y: 0, z: at.z },
            creatorPeerId: '0'.repeat(64), holderPeerId: '0'.repeat(64), stateText: name,
            accessRule: 'public', portable: false, createdAt: 0, lastMutatedAt: 0, lastWitnessedAt: 0,
            recentWitnesses: [], historyTail: [], station,
          });
        starterMediaArtifacts.push(
          baseArt(STARTER_MEDIA_IDS.archive_desk, 'Archive Desk', 'archive_desk', STARTER_ARCHIVE_POS.archive_desk, { kind: 'archive_desk' }),
          baseArt(STARTER_MEDIA_IDS.gramophone, 'Gramophone', 'gramophone', STARTER_ARCHIVE_POS.gramophone, {
            kind: 'gramophone',
            gramophone: { ...emptyGramophone(), disc: lullabyMeta, durationSec: Math.max(1, parsedLullaby.totalDurationSec), playing: false, startedAt: null, loop: true },
          }),
          baseArt(STARTER_MEDIA_IDS.lectern, 'Lectern', 'lectern', STARTER_ARCHIVE_POS.lectern, {
            kind: 'lectern',
            lectern: { ...emptyLectern(), relic: guideMeta },
          }),
          baseArt(STARTER_MEDIA_IDS.bookshelf, 'Bookshelf', 'bookshelf', STARTER_ARCHIVE_POS.bookshelf, {
            kind: 'bookshelf',
            bookshelf: emptyBookshelf(),
          }),
        );
      }
      for (const c of chunks) ensureChunkDoc(c);
      await opts.transport.start();
      opts.transport.setChunks(currentChunk, chunks);
      announceSelf();
      if (extTransport.sendTransform) {
        transformTimer = setInterval(() => {
          if (opts.transport.peers().length > 0) sendTransformNow();
        }, TRANSFORM_INTERVAL_MS);
      }
      const stepMs = opts.nativeStepMs ?? 2_000;
      if (stepMs > 0) stepTimer = setInterval(() => void natives.step(), stepMs);
      shepherdTimer = setInterval(() => {
        const tnow = now();
        const online = [
          { peerId, isDaemon: true },
          ...opts.transport.peers().map((id) => ({ peerId: id, isDaemon: cards.get(id)?.runtime === 'headless_mcp' })),
        ];
        if (electChunkShepherd(online) !== peerId) return;
        const live = [...animals.values()].filter((a) => a.chunkKey === currentChunk);
        const posed = live.map((a) => ({ ...a, ...(animalWaypoints.get(a.id) ?? { x: a.x, z: a.z }) }));
        for (const [a, b] of findBreedingPairs(posed, tnow)) {
          if (livingCount(live) >= MAX_ANIMALS_PER_CHUNK) break;
          const born = createOffspring(a, b, tnow, peerId);
          animals.set(born.parentA.id, born.parentA);
          animals.set(born.parentB.id, born.parentB);
          animals.set(born.baby.id, born.baby);
          if (isWebRtc) {
            writeChunkRecord(currentChunk, 'animals', born.parentA);
            writeChunkRecord(currentChunk, 'animals', born.parentB);
            writeChunkRecord(currentChunk, 'animals', born.baby);
          }
        }
        if (livingCount(live) < 3) lastEmptyAt ||= tnow;
        else lastEmptyAt = 0;
        const recovered = recoverySpawn(currentChunk, live, tnow, lastEmptyAt || undefined, peerId);
        if (recovered) {
          animals.set(recovered.id, recovered);
          if (isWebRtc) writeChunkRecord(currentChunk, 'animals', recovered);
          lastEmptyAt = 0;
        }
        const points = posed.filter((a) => a.alive).map((a) => nextWanderWaypoint(a, tnow, posed));
        for (const pt of points) animalWaypoints.set(pt.id, { x: pt.x, z: pt.z });
        if (points.length) emit({ type: 'animal_waypoints', chunk: currentChunk, ts: tnow, shepherdPeerId: peerId, points });
      }, WAYPOINT_INTERVAL_MS);
    },
    stop: async () => {
      if (transformTimer) clearInterval(transformTimer);
      if (stepTimer) clearInterval(stepTimer);
      if (shepherdTimer) clearInterval(shepherdTimer);
      await flushCitizenState().catch(() => {});
      for (const w of pendingRedeems.values()) clearTimeout(w.timer);
      pendingRedeems.clear();
      for (const tx of pendingMedia.values()) clearTimeout(tx.timer);
      pendingMedia.clear();
      unsubscribe();
      offTransform?.();
      offLinkUp?.();
      offInterest?.();
      offLinkDown?.();
      for (const doc of chunkDocs.values()) doc.destroy();
      chunkDocs.clear();
      await opts.transport.stop();
    },
    readResource,
    callTool,
    onChat: (listener: (event: DaemonChatEvent) => void): (() => void) => {
      chatListeners.add(listener);
      return () => { chatListeners.delete(listener); };
    },
    stepNatives: () => natives.step(),
    /** Snapshot export compatible with IPFS/Nostr archival pinning */
    exportSnapshot: async () => {
      const payload = Buffer.from(JSON.stringify({ chunk: currentChunk, props: [...props.values()], board, ts: Date.now() }), 'utf8');
      return opts.storage.exportSnapshot?.(currentChunk, payload);
    },
  };
};

export type DaemonCitizen = Awaited<ReturnType<typeof createDaemonCitizen>>;
export { resolveNodeWebSocket, type ResolvedWebSocket } from './adapters/wsFallback.js';
export {
  CITIZEN_PRESETS,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_STATE_DIR,
  citizenPaths,
  ensureGitignore,
  findManifestPath,
  loadManifest,
  renderManifestJson,
  renderManifestYaml,
  slugifyCitizenId,
  validateManifest,
  type CitizenManifest,
  type FleetLlmConfig,
  type FleetManifest,
} from './fleet/manifest.js';
export {
  createConcurrencyQueue,
  preflightLlm,
  probeLlmModels,
  type ConcurrencyQueue,
  type LlmPreflightVerdict,
  type LlmProbeResult,
} from './fleet/llmQueue.js';
export {
  buildAgentMessages,
  buildAutonomousSnapshot,
  buildProxyReplyMessages,
  createAutonomousAgentLoop,
  parseAgentDecision,
  type AgentLoopOptions,
  type AutonomousSnapshot,
} from './fleet/agentLoop.js';
export { fenceWorldText } from 'tabtown-core';
export {
  getFleetStatus,
  preflightFleet,
  readFleetLogs,
  startDetachedFleet,
  startFleet,
  stopDetachedFleet,
  type FleetCitizenEntry,
  type FleetPidRecord,
  type FleetStatusInfo,
  type RunningFleet,
  type StartFleetOptions,
} from './fleet/runner.js';
export {
  formatDoctorReport,
  runDoctor,
  type DoctorCheck,
  type DoctorOptions,
  type DoctorReport,
} from './fleet/doctor.js';
export { runInit, type InitOptions, type InitResult } from './fleet/initWizard.js';
