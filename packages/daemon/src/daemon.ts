import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import {
  addSlotToInventory,
  BACKPACK_SLOTS,
  base64ToBytes,
  BLUEPRINT_SPECS,
  blueprintCells,
  buildIncidentEvidence,
  bytesToBase64,
  canOpenContainer,
  chunkLocalVoxelToWorld,
  compileCarveMacro,
  compileFillMacro,
  compileHollowBoxMacro,
  computeDeltaOverride,
  computeMetabolicSnapshot,
  computeSelfRestoreTimestamp,
  computeSpatialContext,
  computeSubjectiveNames,
  consumeItemCount,
  CONTAINER_BASE_DURABILITY,
  CONTAINER_RANGE_M,
  coreActorIdFor,
  countItemInInventory,
  CRAFT_RECIPES,
  craftItemInInventory,
  createPoiseTracker,
  createSigner,
  DAMAGE_PROP_RANGE_M,
  DAMAGE_PROP_STAMINA_COST,
  decodeSubchunkOverrides,
  detectVoxelClusters,
  dropItemForVoxel,
  effectiveDurability,
  emptyInventory,
  encodeSubchunkOverrides,
  endorseCoreClaim,
  equipInventorySlot,
  escapeUntrustedWorldText,
  evictOverflowGroundItems,
  findCoreClaimConflict,
  GATHER_RANGE_M,
  generateSecretKeyHex,
  generateSeedVoxels,
  generateSeedPrimitiveGrid,
  compilePrimitiveBlueprint,
  decodeSubchunkPrimitives,
  encodeSubchunkPrimitives,
  isPrimCoordInChunk,
  paintCost,
  PRIMITIVE_BLUEPRINTS,
  primitiveCraftCost,
  resolveColorId,
  resolveFinishId,
  resolveShapeId,
  subchunkFormatOf,
  unpackVox3Key,
  vox3Key,
  GIVE_RANGE_M,
  HEAR_COMBAT_RADIUS_M,
  HEAR_PILFER_RADIUS_M,
  heldItemIdOf,
  holderOfCoreClaim,
  isAgentCard,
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
  isVoxelCoordInChunk,
  issueCoreClaim,
  MAX_CHUNK_VOXEL_OVERRIDES,
  MAX_PLACE_NAME_LEN,
  MAX_POISE,
  MAX_STAMINA,
  mergeSeedAndOverrides,
  mutateArtifactIfAllowed,
  parseSubchunkKey,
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
  SUBCHUNK_SIZE,
  subchunkKeyOf,
  sumVoxelCosts,
  transferArtifactIfAllowed,
  unpackVoxelIndexKey,
  upsertPlaceNameEntry,
  validateAndCreateArtifact,
  validateSchedulerMode,
  verifyEnvelope,
  VOXEL_HEAR_RADIUS_M,
  VOXEL_INTERACT_RANGE_M,
  voxelIndexKey,
  worldToChunkLocalVoxel,
  wrapUntrustedArtifactText,
  type ActorInventory,
  type ComputeRentalConfig,
  type ContainerKind,
  type ContainerLockKind,
  type CoreTransformPacket,
  type GroundItemRecord,
  type IncidentEvidence,
  type ItemId,
  type ItemSlot,
  type LocalVoxelCoord,
  type PhysicalContainer,
  type PlaceNameEntry,
  type PrimitiveBlueprintId,
  type PrimitiveEntry,
  type PrimitiveValue,
  type PromptMessage,
  type VoxelEntry,
  type VoxelMatId,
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
  type SignedEnvelope,
  type StorageAdapter,
  type TapToolResult,
  type ThoughtTracePayload,
  type TransportAdapter,
  type TransparencyMode,
  type Vec3,
  type WitnessKind,
  type WitnessReceipt,
} from 'tabtown-core';
import type { ExtendedTransportAdapter } from './adapters/webrtc.js';
import { createNativeHost } from './native.js';
import { createBudgetGate, type BudgetConfig, type BudgetGate, type BudgetUsage } from './sandbox/budgetGate.js';

interface DaemonEventPayload {
  type: string;
  [k: string]: unknown;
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
  onApprovalNeeded?: (tool: string, summary: string) => boolean;
  /** Compute rental for world natives; needs `generate` to take any work */
  rental?: Partial<ComputeRentalConfig>;
  generate?: (messages: PromptMessage[], maxTokens: number) => Promise<string>;
  modelTier?: number;
  /** how often the daemon schedules native hosting; 0 = only via stepNatives() */
  nativeStepMs?: number;
  /** Optional clock override for deterministic decay / metabolism tests */
  now?: () => number;
}

interface ChatRecord {
  peerId: PeerId;
  actorId: string;
  name: string;
  text: string;
  channel: 'proximity' | 'chunk';
  seq: number;
  ts: number;
  echoCount: number;
  echoedBy: Set<PeerId>;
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
  let lastTransformStepAt = now() - TRANSFORM_INTERVAL_MS;
  let materials = (await opts.storage.get<number>('state:materials')) ?? 256;
  let schedulerMode: SchedulerMode = 'claim_priority';
  let whitelistPeerIds: PeerId[] = [];
  let delegatedPolicyPeers: Array<{ peerId: PeerId; weight: number }> = [];
  let lastBellAt = 0;

  const cards = new Map<PeerId, AgentCard>();
  const actorPos = new Map<PeerId, Vec3>();
  const remoteActors = new Map<PeerId, { actorId: string; displayName: string; kind: string; pos: Vec3; anim: string; lastSeen: number }>();
  const chunkDocs = new Map<ChunkKey, Y.Doc>();
  const chat: ChatRecord[] = [];
  const board: NoteRecord[] = [];
  const props = new Map<string, PropRecord>();
  const creditLists = new Map<PeerId, CreditAttestationEntry[]>();
  const disputes: Array<Record<string, unknown>> = [];
  const thoughts: ThoughtTracePayload[] = [];
  const heldClaims = new Map<string, CoreSignedClaim>();
  const issuedClaims = new Map<string, { claim: CoreSignedClaim; burned?: CoreSignedClaim }>();
  const pendingRedeems = new Map<string, { resolve: (r: TapToolResult) => void; timer: ReturnType<typeof setTimeout> }>();
  const seenSeq = new Map<PeerId, Set<number>>();
  const artifacts = new Map<string, SemanticArtifact>();
  const voxels = new Map<string, { material: number; ownerPeerId: PeerId }>();
  const voxelSeeds = new Map<ChunkKey, Map<number, VoxelMatId>>();
  const voxelOverridesByChunk = new Map<ChunkKey, Map<number, VoxelMatId>>();
  const voxelBuildersByChunk = new Map<ChunkKey, Map<number, PeerId>>();
  const placeNamesByChunk = new Map<ChunkKey, Map<string, PlaceNameEntry[]>>();
  const seedOfChunk = (chunk: ChunkKey): Map<number, VoxelMatId> => {
    let s = voxelSeeds.get(chunk);
    if (!s) { s = generateSeedVoxels(chunk); voxelSeeds.set(chunk, s); }
    return s;
  };
  const overridesOfChunk = (chunk: ChunkKey): Map<number, VoxelMatId> => {
    let o = voxelOverridesByChunk.get(chunk);
    if (!o) { o = new Map(); voxelOverridesByChunk.set(chunk, o); }
    return o;
  };
  const buildersOfChunk = (chunk: ChunkKey): Map<number, PeerId> => {
    let b = voxelBuildersByChunk.get(chunk);
    if (!b) { b = new Map(); voxelBuildersByChunk.set(chunk, b); }
    return b;
  };
  const namesOfChunk = (chunk: ChunkKey): Map<string, PlaceNameEntry[]> => {
    let m = placeNamesByChunk.get(chunk);
    if (!m) { m = new Map(); placeNamesByChunk.set(chunk, m); }
    return m;
  };
  const mergedVoxelGrid = (chunk: ChunkKey): Map<number, VoxelMatId> =>
    mergeSeedAndOverrides(seedOfChunk(chunk), overridesOfChunk(chunk));
  const primOverridesByChunk = new Map<ChunkKey, Map<number, PrimitiveValue>>();
  const primSeedsByChunk = new Map<ChunkKey, Map<number, PrimitiveValue>>();
  const primOverridesOf = (chunk: ChunkKey): Map<number, PrimitiveValue> => {
    let m = primOverridesByChunk.get(chunk);
    if (!m) { m = new Map(); primOverridesByChunk.set(chunk, m); }
    return m;
  };
  const primSeedOf = (chunk: ChunkKey): Map<number, PrimitiveValue> => {
    let s = primSeedsByChunk.get(chunk);
    if (!s) { s = generateSeedPrimitiveGrid(chunk); primSeedsByChunk.set(chunk, s); }
    return s;
  };
  const flushPrimSubchunks = (chunk: ChunkKey, dirtySubchunks: ReadonlySet<string>) => {
    if (!dirtySubchunks.size) return;
    const ov = primOverridesOf(chunk);
    const doc = ensureChunkDoc(chunk);
    const map = doc.getMap<Uint8Array>('yPrimSubchunks');
    doc.transact(() => {
      for (const sk of dirtySubchunks) {
        const parsed = parseSubchunkKey(sk);
        if (!parsed) continue;
        const bx = parsed.sx * SUBCHUNK_SIZE;
        const bz = parsed.sz * SUBCHUNK_SIZE;
        const bucket: PrimitiveEntry[] = [];
        for (const [k, val] of ov) {
          const c = unpackVox3Key(k);
          if (c.x >= bx && c.x < bx + SUBCHUNK_SIZE && c.z >= bz && c.z < bz + SUBCHUNK_SIZE) {
            bucket.push({ x: c.x & 0xf, y: c.y, z: c.z & 0xf, ...val });
          }
        }
        if (bucket.length) map.set(sk, encodeSubchunkPrimitives(bucket));
        else map.delete(sk);
      }
    });
  };
  const flushDirtySubchunks = (chunk: ChunkKey, dirtySubchunks: ReadonlySet<string>) => {
    if (!dirtySubchunks.size) return;
    const overrides = overridesOfChunk(chunk);
    const doc = ensureChunkDoc(chunk);
    const map = doc.getMap<Uint8Array>('yVoxelSubchunks');
    doc.transact(() => {
      for (const sk of dirtySubchunks) {
        const parsed = parseSubchunkKey(sk);
        if (!parsed) continue;
        const baseX = parsed.sx * SUBCHUNK_SIZE;
        const baseZ = parsed.sz * SUBCHUNK_SIZE;
        const bucket: Array<{ lx: number; y: number; lz: number; mat: VoxelMatId }> = [];
        for (const [k, mat] of overrides) {
          const { x, y, z } = unpackVoxelIndexKey(k);
          if (x >= baseX && x < baseX + SUBCHUNK_SIZE && z >= baseZ && z < baseZ + SUBCHUNK_SIZE) {
            bucket.push({ lx: x & 0xf, y, lz: z & 0xf, mat });
          }
        }
        if (bucket.length) map.set(sk, encodeSubchunkOverrides(bucket));
        else map.delete(sk);
      }
    });
  };
  const savePlaceName = (chunk: ChunkKey, clusterId: string, rawLabel: string): PlaceNameEntry[] => {
    const clean = escapeUntrustedWorldText(stripThinking(rawLabel), MAX_PLACE_NAME_LEN).trim();
    if (!clean) return namesOfChunk(chunk).get(clusterId) ?? [];
    const byCluster = namesOfChunk(chunk);
    const entry: PlaceNameEntry = { peerId, label: clean, ts: now() };
    const next = upsertPlaceNameEntry(byCluster.get(clusterId) ?? [], entry);
    byCluster.set(clusterId, next);
    const env = signer.sign({ id: `${clusterId}:${peerId.slice(0, 12)}`, clusterId, peerId, label: clean, ts: entry.ts });
    ensureChunkDoc(chunk).getMap('yPlaceNames').set(env.payload.id, env);
    return next;
  };
  const groundItems = new Map<string, GroundItemRecord>();
  const containers = new Map<string, PhysicalContainer>();
  const incidents: IncidentEvidence[] = [];
  const propDurability = new Map<string, number>();
  const nodeReadyAt = new Map<string, number>();
  const presenceScores = new Map<PeerId, number>();
  const recentSounds: Array<{ kind: string; actorPeerId: PeerId; targetId?: string; pos: Vec3; radiusM: number; ts: number }> = [];
  const poiseTracker = createPoiseTracker();
  let inventory: ActorInventory = emptyInventory(BACKPACK_SLOTS);
  let stamina = MAX_STAMINA;
  let poise = MAX_POISE;
  let lastStaminaAt = now();
  let lastHitAt = 0;
  let lastStrikeAt = 0;
  let staggeredUntil = 0;
  const isStaggered = (at = now()) => at < staggeredUntil;
  const regenVitals = (at = now()) => {
    const dtS = Math.max(0, (at - lastStaminaAt) / 1000);
    lastStaminaAt = at;
    stamina = Math.min(MAX_STAMINA, stamina + dtS * STAMINA_REGEN_PER_SEC);
    if (!isStaggered(at) && at - lastHitAt > POISE_REGEN_DELAY_MS) {
      poise = Math.min(MAX_POISE, poise + dtS * POISE_REGEN_PER_SEC);
    }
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
    if (isWebRtc) writeChunkRecord(inc.chunk, 'incidents', inc);
  };
  const emitSound = (kind: string, targetId: string | undefined, atPos: Vec3, radiusM: number) => {
    const evt = { kind, actorPeerId: peerId, ...(targetId && { targetId }), pos: { ...atPos }, radiusM, ts: now() };
    recentSounds.push(evt);
    if (recentSounds.length > 60) recentSounds.shift();
    emit({ type: 'sensory_sound', ...evt });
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
  const visibleArtifacts = () =>
    [...artifacts.values()].filter((a) => {
      if (a.parentKind === 'actor_inventory') return a.parentId === peerId || opts.transport.peers().includes(a.parentId);
      if (a.parentKind === 'chunk_ground') return a.parentId === currentChunk;
      const prop = props.get(a.parentId);
      return !prop || prop.chunk === currentChunk;
    });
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
      poise: Math.round(poise),
      ...(isStaggered(at) && { isStaggered: true, pose: 5 }),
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
      const maxStep = Math.max(0, MAX_TRANSFORM_STEP_SPEED * dtS);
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
    ...(a.lastActionVerb && { lastActionVerb: a.lastActionVerb }),
    holderPeerId: a.holderPeerId,
    parentKind: a.parentKind,
    parentId: a.parentId,
    ...(a.pos && { pos: a.pos }),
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
        activationState?: 'active' | 'blueprint';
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
      baseArtifacts.set(key, {
        ...a,
        recentWitnesses: [],
        historyTail: Array.isArray(a.historyTail) ? a.historyTail.filter((h) => h.actorPeerId === a.creatorPeerId).slice(-5) : [],
      });
    }
    const stateRecords: Array<{
      id: string; artifactId: string; actorPeerId: PeerId; createdAt: number; stateText: string;
      lastActionVerb?: string; holderPeerId: PeerId; parentKind: ArtifactParentKind; parentId: string;
      pos?: Vec3; historyTail: SemanticArtifact['historyTail']; attachedClaim?: CoreSignedClaim;
    }> = [];
    for (const [key, raw] of doc.getMap<unknown>('artifactStates').entries()) {
      const env = raw as SignedEnvelope<typeof stateRecords[number]>;
      const r = env?.payload;
      if (!r || r.id !== key || r.actorPeerId !== env.senderPeerId || key !== `${r.artifactId}:${r.actorPeerId.slice(0, 12)}` || !verifyEnvelope(env)) continue;
      stateRecords.push(r);
    }
    stateRecords.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    for (const [id, orig] of baseArtifacts) {
      const existing = artifacts.get(id);
      if (!existing || orig.lastMutatedAt >= existing.lastMutatedAt) artifacts.set(id, orig);
    }
    for (const r of stateRecords) {
      const cur = artifacts.get(r.artifactId);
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
      const isAllowed = cur.accessRule === 'public' || r.actorPeerId === cur.holderPeerId || isClaimOk;
      if (!isAllowed) continue;
      const isExternal = r.actorPeerId !== cur.creatorPeerId;
      const mergedHist = [...cur.historyTail, ...(Array.isArray(r.historyTail) ? r.historyTail.filter((h) => h.actorPeerId === r.actorPeerId) : [])];
      const uniqueHist = [...new Map(mergedHist.map((h) => [`${h.ts}:${h.actorPeerId}`, h])).values()].sort((a, b) => a.ts - b.ts).slice(-5);
      artifacts.set(r.artifactId, {
        ...cur,
        stateText: r.stateText,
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
    for (const [key, raw] of doc.getMap<unknown>('incidents').entries()) {
      const env = raw as SignedEnvelope<IncidentEvidence>;
      const inc = env?.payload;
      if (!inc || inc.id !== key || !isIncidentEvidence(inc) || !verifyEnvelope(env)) continue;
      if (!incidents.some((x) => x.id === key)) {
        incidents.push(inc);
        if (incidents.length > 80) incidents.shift();
      }
    }
    // v2.5: sync sparse Uint16 RLE voxel sub-chunks (`yVoxelSubchunks`) and deictic place names (`yPlaceNames`)
    const subMap = doc.getMap<unknown>('yVoxelSubchunks');
    const overrides = overridesOfChunk(chunk);
    overrides.clear();
    for (const [sk, raw] of subMap.entries()) {
      const parsed = parseSubchunkKey(sk);
      if (!parsed) continue;
      const bytes = raw instanceof Uint8Array
        ? raw
        : typeof raw === 'string'
          ? base64ToBytes(raw)
          : null;
      if (!bytes) continue;
      const baseX = parsed.sx * SUBCHUNK_SIZE;
      const baseZ = parsed.sz * SUBCHUNK_SIZE;
      for (const e of decodeSubchunkOverrides(bytes)) {
        if (overrides.size >= MAX_CHUNK_VOXEL_OVERRIDES) break;
        overrides.set(voxelIndexKey(baseX + e.lx, e.y, baseZ + e.lz), e.mat);
      }
    }
    const primMap = doc.getMap<unknown>('yPrimSubchunks');
    const primOv = primOverridesOf(chunk);
    primOv.clear();
    for (const [sk, raw] of primMap.entries()) {
      const parsed = parseSubchunkKey(sk);
      if (!parsed) continue;
      const bytes = raw instanceof Uint8Array
        ? raw
        : typeof raw === 'string'
          ? base64ToBytes(raw)
          : null;
      if (!bytes || subchunkFormatOf(bytes) !== 'v3-primitive') continue;
      const baseX = parsed.sx * SUBCHUNK_SIZE;
      const baseZ = parsed.sz * SUBCHUNK_SIZE;
      for (const e of decodeSubchunkPrimitives(bytes)) {
        if (primOv.size >= MAX_CHUNK_VOXEL_OVERRIDES) break;
        primOv.set(vox3Key(baseX + e.x, e.y, baseZ + e.z), { shape: e.shape, rot: e.rot, color: e.color, finish: e.finish, flags: e.flags });
      }
    }
    const pnMap = doc.getMap<unknown>('yPlaceNames');
    const byCluster = namesOfChunk(chunk);
    for (const [key, raw] of pnMap.entries()) {
      const env = raw as SignedEnvelope<{ id?: string; clusterId?: string; peerId?: PeerId; label?: string; ts?: number }>;
      const pn = env?.payload;
      if (!pn || pn.id !== key || pn.peerId !== env.senderPeerId || typeof pn.clusterId !== 'string' || typeof pn.label !== 'string' || !verifyEnvelope(env)) continue;
      byCluster.set(pn.clusterId, upsertPlaceNameEntry(byCluster.get(pn.clusterId) ?? [], { peerId: pn.peerId, label: pn.label, ts: Number(pn.ts) || now() }));
    }
    // v2.2: sync World-Native agents & sponsor claims from shared Y.Doc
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
    bio: (opts.bio ?? 'Sovereign AI citizen connected via TAP/MCP').slice(0, 140),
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
        chat.push({
          peerId: fromPeerId,
          actorId: String(payload.actorId ?? actor?.actorId ?? fromPeerId),
          name: card?.displayName ?? actor?.displayName ?? fromPeerId.slice(0, 8),
          text: payload.text,
          channel: payload.channel === 'chunk' ? 'chunk' : 'proximity',
          seq: env.seq,
          ts: env.timestamp,
          echoCount: 0,
          echoedBy: new Set(),
        });
        if (chat.length > 100) chat.shift();
        return;
      }
      case 'crdt_state_vector': {
        const chunk = payload.chunk as ChunkKey | undefined;
        const vector = payload.vector;
        if (!chunk || typeof vector !== 'string') return;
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
        const chunk = payload.chunk as ChunkKey | undefined;
        const update = payload.update;
        if (!chunk || typeof update !== 'string') return;
        const doc = ensureChunkDoc(chunk);
        try {
          Y.applyUpdate(doc, base64ToBytes(update), `remote:${fromPeerId}`);
        } catch { /* drop malformed CRDT update */ }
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
        if (claim.terms.burnOnRedeem) entry.burned = claim;
        recordPeerWitness(peerId, fromPeerId, 'claim_redeem');
        recordPeerWitness(fromPeerId, peerId, 'claim_redeem');
        const promptText = typeof payload.promptText === 'string' ? payload.promptText : '';
        const answer = promptText
          ? (await (opts.onProxyPrompt?.(promptText, fromPeerId, claim, budget.config().maxTokensPerProxy) ?? Promise.resolve(`[${displayName}] Accepted claim ${claim.terms.claimId} for: ${promptText.slice(0, 80)}`)))
          : undefined;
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
        const existing = artifacts.get(String(payload.artifactId ?? ''));
        if (!existing) return;
        const res = mutateArtifactIfAllowed(existing, {
          actorPeerId: fromPeerId,
          actionVerb: String(payload.actionVerb ?? 'update'),
          newStateText: String(payload.newStateText ?? ''),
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
        if (res.ok) artifacts.set(res.artifact.artifactId, res.artifact);
        return;
      }
      case 'item_give': {
        if (payload.targetPeerId !== peerId || !isItemSlot(payload.slot)) return;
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
        recentSounds.push({
          kind: String(payload.kind ?? 'noise'),
          actorPeerId: fromPeerId,
          ...(typeof payload.targetId === 'string' && { targetId: payload.targetId }),
          pos: sPos,
          radiusM,
          ts: env.timestamp,
        });
        if (recentSounds.length > 60) recentSounds.shift();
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
          if (poise <= 0 && !isStaggered(tAt)) {
            staggeredUntil = tAt + STAGGER_DURATION_MS;
            const ko = pickKoDrops(inventory);
            inventory = ko.inventory;
            ko.dropped.forEach((slot, idx) => {
              const angle = (idx / Math.max(1, ko.dropped.length)) * Math.PI * 2;
              dropGroundItem(slot, { x: pos.x + Math.cos(angle) * 0.9, y: 0, z: pos.z + Math.sin(angle) * 0.9 }, 'ko_drop');
            });
            sendTransformNow();
          }
        }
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
    actorPos.set(fromPeerId, { ...packet.pos });
    if (packet.isStaggered) poiseTracker.observeStagger(packet.actorId, true);
    remoteActors.set(fromPeerId, {
      actorId: packet.actorId,
      displayName: packet.displayName,
      kind: packet.kind,
      pos: { ...packet.pos },
      anim: packet.anim,
      lastSeen: now(),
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
      case 'town://self':
        regenVitals();
        return {
          peerId, actorId, displayName, chunk: currentChunk, pos, materials, schedulerMode, isLighthouse: !!opts.lighthouse,
          budget: budget.remaining(), metabolism: metabolismOf(peerId),
          inventory, heldItemId: heldItemIdOf(inventory) ?? null, poise: Math.round(poise), stamina: Math.round(stamina), isStaggered: isStaggered(),
        };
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
        const structures = [...props.values()].filter((p) => p.chunk === currentChunk).map((p) => {
          const baseDur = CONTAINER_BASE_DURABILITY;
          const maxDur = effectiveDurability(baseDur, metabolismOf(p.creatorPeerId).tier);
          const curDur = propDurability.get(p.id) ?? maxDur;
          return {
            id: p.id,
            prefabId: p.kind,
            pos: p.pos,
            creatorPeerId: p.creatorPeerId,
            coBuilders: [...p.resonators],
            label: p.label,
            structuralIntegrity: Math.round((curDur / maxDur) * 100),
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
        const nearbyClusters = detectVoxelClusters(currentChunk, mergedVoxelGrid(currentChunk), {
          placeNames: namesOfChunk(currentChunk),
          trustWeightOf,
          recentBuildersByKey: buildersOfChunk(currentChunk),
          containers: [...containers.values()]
            .filter((c) => c.chunk === currentChunk)
            .map((c) => ({ id: c.id, ...worldToChunkLocalVoxel(c.pos.x, c.pos.y, c.pos.z, currentChunk) })),
          artifacts: visibleArtifacts()
            .filter((a) => a.pos)
            .map((a) => ({ id: a.artifactId, ...worldToChunkLocalVoxel(a.pos!.x, a.pos!.y, a.pos!.z, currentChunk) })),
        });
        return {
          ...ctx,
          nearbyClusters,
          recentSounds: recentSounds.slice(-20),
          recentIncidents: incidents.slice(-20),
        };
      }
      case 'town://nearby':
        return opts.transport.peers().map((id) => ({
          peerId: id,
          actorId: remoteActors.get(id)?.actorId ?? cards.get(id)?.actorId ?? null,
          displayName: cards.get(id)?.displayName ?? remoteActors.get(id)?.displayName ?? null,
          kind: remoteActors.get(id)?.kind ?? null,
          card: cards.get(id) ?? null,
          pos: actorPos.get(id) ?? null,
          metabolism: metabolismOf(id),
        }));
      case 'town://natives':
        return natives.view();
      case 'town://artifacts':
        return visibleArtifacts().map((a) => {
          const fenced = wrapUntrustedArtifactText(a);
          return {
            artifactId: a.artifactId,
            parentKind: a.parentKind,
            parentId: a.parentId,
            pos: a.pos,
            creatorPeerId: a.creatorPeerId,
            holderPeerId: a.holderPeerId,
            accessRule: a.accessRule,
            gateIssuerPeerId: a.gateIssuerPeerId,
            ...(a.constraint ? { constraint: a.constraint } : {}),
            portable: a.portable,
            effectiveDecayStage: decayStageOf(a.lastWitnessedAt, a.creatorPeerId),
            recentWitnesses: a.recentWitnesses,
            historyTail: a.historyTail,
            ...fenced,
          };
        });
      case 'town://chat': {
        const limitMatch = /limit=(\d+)/.exec(uri);
        const limit = Math.min(100, Math.max(1, Number(limitMatch?.[1] ?? 30)));
        return chat.slice(-limit).map((c) => ({ ...c, echoedBy: undefined }));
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
        return { chunks, currentChunk, peers: opts.transport.peers().length, props: [...props.values()].map((p) => ({ id: p.id, kind: p.kind, chunk: p.chunk, activationState: p.activationState })) };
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
        if (!isFiniteCoord(args.x) || !isFiniteCoord(args.z)) return { ok: false, error: 'invalid_coordinates' };
        const dx = args.x - pos.x;
        const dz = args.z - pos.z;
        if (Math.hypot(dx, dz) > 0.01) rotY = Math.atan2(dx, dz);
        pos = { x: args.x, y: 0, z: args.z };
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
        const text = typeof args.text === 'string' ? stripThinking(args.text).trim().slice(0, 200) : '';
        if (!text) return { ok: false, error: 'empty_text' };
        if (args.channel === 'chunk') {
          return { ok: false, error: 'direct_chunk_chat_disabled: use ring_bell or echo_chat for chunk-wide amplification' };
        }
        const channel = 'proximity' as const;
        const env = emit({ type: 'chat', actorId, channel, text, pos, ...(args.replyToSeq ? { replyToEventId: String(args.replyToSeq) } : {}) });
        chat.push({ peerId, actorId, name: displayName, text, channel, seq: env.seq, ts: env.timestamp, echoCount: 0, echoedBy: new Set() });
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
          (e.tag === undefined || (e.stance === 1 ? e.tag === 'reliable' : e.tag === 'defaulted' || e.tag === 'low_quality_host')));
        creditLists.set(peerId, entries);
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
        return res.ok ? { ok: true, eventSeq: res.eventSeq, data: { nativeId: res.nativeId } } : { ok: false, error: res.error };
      }
      case 'sponsor_native': {
        const res = natives.sponsor(args);
        return res.ok ? { ok: true, eventSeq: res.eventSeq, data: { claimId: res.claimId } } : { ok: false, error: res.error };
      }
      case 'create_artifact': {
        const check = budget.consumeArtifactCreate();
        if (!check.ok) return { ok: false, error: check.reason };
        const parentKind = String(args.parentKind ?? 'chunk_ground') as ArtifactParentKind;
        const parentId = String(args.parentId ?? (parentKind === 'chunk_ground' ? currentChunk : parentKind === 'actor_inventory' ? peerId : ''));
        const itemPos = parentKind === 'chunk_ground' ? ((args.pos as Vec3 | undefined) ?? pos) : undefined;
        const created = validateAndCreateArtifact({
          artifactId: randomUUID(),
          name: stripThinking(String(args.name ?? '')),
          parentKind,
          parentId,
          pos: itemPos,
          creatorPeerId: peerId,
          stateText: stripThinking(String(args.stateText ?? '')),
          accessRule: String(args.accessRule ?? 'public') as ArtifactAccessRule,
          gateIssuerPeerId: typeof args.gateIssuerPeerId === 'string' ? args.gateIssuerPeerId : undefined,
          constraint: args.constraint && typeof args.constraint === 'object' ? (args.constraint as ArtifactConstraint) : undefined,
          portable: Boolean(args.portable),
          now: now(),
        }, artifacts.values());
        if (!created.ok) return { ok: false, error: created.error };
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
        const existing = artifacts.get(String(args.artifactId ?? ''));
        if (!existing) return { ok: false, error: 'artifact_not_found' };
        const attachedClaim = typeof args.attachedClaimId === 'string' ? heldClaims.get(args.attachedClaimId) : undefined;
        const res = mutateArtifactIfAllowed(existing, {
          actorPeerId: peerId,
          actionVerb: stripThinking(String(args.actionVerb ?? 'update')),
          newStateText: stripThinking(String(args.newStateText ?? '')),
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
        const targetPeerPos = targetKind === 'actor_inventory' ? (targetId === peerId ? pos : actorPos.get(targetId)) : targetPos;
        const distM = targetPeerPos ? Math.hypot(pos.x - targetPeerPos.x, pos.z - targetPeerPos.z) : 0;
        const res = transferArtifactIfAllowed(existing, targetKind, targetId, targetPos, distM, artifacts.values(), now(), peerId);
        if (!res.ok) return { ok: false, error: res.error };
        artifacts.set(res.artifact.artifactId, res.artifact);
        if (isWebRtc) {
          writeChunkRecord(currentChunk, 'artifactStates', toArtifactStateRecord(res.artifact, peerId));
        }
        const env = emit({
          type: 'artifact_transfer',
          artifactId: res.artifact.artifactId,
          targetKind,
          targetId,
          ...(targetPos ? { pos: targetPos } : {}),
          chunk: currentChunk,
        });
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
      case 'name_place': {
        const clusterId = typeof args.clusterId === 'string' ? args.clusterId.trim() : '';
        const label = typeof args.label === 'string' ? args.label : '';
        if (!clusterId.startsWith('vox_') || !label.trim()) return { ok: false, error: 'invalid_place_name' };
        const entries = savePlaceName(currentChunk, clusterId, label);
        const subjectiveNames = computeSubjectiveNames(entries, trustWeightOf);
        return { ok: true, data: { clusterId, subjectiveNames } };
      }
      case 'voxel_place':
      case 'voxel_fill':
      case 'voxel_hollow_box': {
        if (isStaggered()) return { ok: false, error: 'staggered' };
        const mat = Number(args.mat) as VoxelMatId;
        if (!Number.isInteger(mat) || mat < 1 || mat > 15) return { ok: false, error: 'invalid_material' };
        const macro =
          name === 'voxel_place'
            ? (isVoxelCoordInChunk(Number(args.x), Number(args.y), Number(args.z))
              ? { ok: true, entries: [{ x: Number(args.x), y: Number(args.y), z: Number(args.z), mat }] as VoxelEntry[] }
              : { ok: false, entries: [] as VoxelEntry[], error: 'invalid_coordinates' })
            : name === 'voxel_fill'
              ? compileFillMacro(Number(args.x0), Number(args.y0), Number(args.z0), Number(args.x1), Number(args.y1), Number(args.z1), mat)
              : compileHollowBoxMacro(
                  Number(args.x0), Number(args.y0), Number(args.z0),
                  Number(args.x1), Number(args.y1), Number(args.z1),
                  mat,
                  ['north', 'south', 'east', 'west'].includes(String(args.doorSide)) ? (args.doorSide as 'north' | 'south' | 'east' | 'west') : undefined,
                );
        if (!macro.ok) return { ok: false, error: macro.error };
        const grid = mergedVoxelGrid(currentChunk);
        const toWrite = macro.entries.filter((e) => (grid.get(voxelIndexKey(e.x, e.y, e.z)) ?? 0) !== e.mat);
        if (!toWrite.length) return { ok: true, data: { placed: 0, inventory } };
        const check = budget.consumeVoxelsPlaced(toWrite.length);
        if (!check.ok) return { ok: false, error: check.reason };
        const overrides = overridesOfChunk(currentChunk);
        if (overrides.size + toWrite.length > MAX_CHUNK_VOXEL_OVERRIDES) return { ok: false, error: 'chunk_voxel_cap_exceeded' };

        // Enforce 100% physical item conservation from backpack
        const costs = sumVoxelCosts(toWrite);
        let nextInv: ActorInventory | null = inventory;
        for (const [itemId, need] of Object.entries(costs)) {
          if (countItemInInventory(nextInv, itemId as ItemId) < (need ?? 0)) {
            return { ok: false, error: `insufficient_item:${itemId}` };
          }
          nextInv = consumeItemCount(nextInv, itemId as ItemId, need ?? 0);
          if (!nextInv) return { ok: false, error: `insufficient_item:${itemId}` };
        }
        inventory = nextInv;
        const seed = seedOfChunk(currentChunk);
        const builders = buildersOfChunk(currentChunk);
        const dirty = new Set<string>();
        for (const e of toWrite) {
          const k = voxelIndexKey(e.x, e.y, e.z);
          const delta = computeDeltaOverride(seed, e.x, e.y, e.z, e.mat);
          if (delta === null) overrides.delete(k);
          else overrides.set(k, delta);
          builders.set(k, peerId);
          dirty.add(subchunkKeyOf(e.x, e.z));
        }
        flushDirtySubchunks(currentChunk, dirty);
        return { ok: true, data: { placed: toWrite.length, subchunks: [...dirty], costs, inventory } };
      }
      case 'voxel_break':
      case 'voxel_carve': {
        if (isStaggered()) return { ok: false, error: 'staggered' };
        const coords: LocalVoxelCoord[] = name === 'voxel_break'
          ? [{ x: Number(args.x), y: Number(args.y), z: Number(args.z) }]
          : Array.isArray(args.coords)
            ? (args.coords as Array<Record<string, unknown>>).map((c) => ({ x: Number(c.x), y: Number(c.y), z: Number(c.z) }))
            : [];
        const macro = compileCarveMacro(coords);
        if (!macro.ok) return { ok: false, error: macro.error };
        const grid = mergedVoxelGrid(currentChunk);
        const seed = seedOfChunk(currentChunk);
        const overrides = overridesOfChunk(currentChunk);
        const builders = buildersOfChunk(currentChunk);
        const existing = macro.entries.filter((e) => (grid.get(voxelIndexKey(e.x, e.y, e.z)) ?? 0) !== 0);
        if (!existing.length) return { ok: true, data: { broken: 0, dropped: [] } };
        const check = budget.consumeVoxelsBroken(existing.length);
        if (!check.ok) return { ok: false, error: check.reason };
        const dirty = new Set<string>();
        const pendingDrops: Array<{ itemId: ItemId; worldPt: Vec3 }> = [];
        const pendingIncidents: IncidentEvidence[] = [];
        for (const e of existing) {
          const k = voxelIndexKey(e.x, e.y, e.z);
          const worldPt = chunkLocalVoxelToWorld(e.x, e.y, e.z, currentChunk);
          if (Math.hypot(pos.x - worldPt.x, pos.z - worldPt.z) > VOXEL_INTERACT_RANGE_M && name === 'voxel_break') {
            return { ok: false, error: 'too_far' };
          }
          const oldMat = grid.get(k)!;
          const prevBuilder = builders.get(k);
          const delta = computeDeltaOverride(seed, e.x, e.y, e.z, 0);
          if (delta === null) overrides.delete(k);
          else overrides.set(k, delta);
          builders.delete(k);
          dirty.add(subchunkKeyOf(e.x, e.z));
          const dropId = dropItemForVoxel(oldMat);
          if (dropId) pendingDrops.push({ itemId: dropId, worldPt });
          if (prevBuilder && prevBuilder !== peerId) {
            pendingIncidents.push(buildIncidentEvidence({
              id: `vbrk:${now()}:${k}:${peerId.slice(0, 6)}`,
              kind: 'damage_prop',
              perpetratorPeerId: peerId,
              targetId: `voxel:${e.x}:${e.y}:${e.z}`,
              chunk: currentChunk,
              pos: worldPt,
              eventSeq: 0,
              eventSignature: 'voxel_override',
              detail: `voxel_break mat=${oldMat}`,
              ts: now(),
            }));
          }
        }
        // Flush sub-chunks BEFORE dropping items or recording incidents, because
        // those Y.Doc writes trigger refreshChunkDocView() which rebuilds `overrides` from `yVoxelSubchunks`.
        flushDirtySubchunks(currentChunk, dirty);
        const dropped: GroundItemRecord[] = pendingDrops.map((d) =>
          dropGroundItem({ kind: 'item', itemId: d.itemId, qty: 1 }, d.worldPt, 'spill', currentChunk),
        );
        for (const inc of pendingIncidents) recordIncident(inc);
        emitSound('voxel_break', `${coords[0]?.x}:${coords[0]?.y}:${coords[0]?.z}`, pos, VOXEL_HEAR_RADIUS_M);
        return { ok: true, data: { broken: existing.length, subchunks: [...dirty], dropped } };
      }
      case 'place_block': {
        const x = Number(args.x);
        const y = Number(args.y);
        const z = Number(args.z);
        if (!isPrimCoordInChunk(x, y, z)) return { ok: false, error: 'invalid_voxel_coord' };
        const value: PrimitiveValue = {
          shape: resolveShapeId(args.shape as never),
          rot: Math.max(0, Math.min(7, Number(args.rot) || 0)),
          color: resolveColorId(args.color as never),
          finish: resolveFinishId(args.finish as never),
          flags: 0,
        };
        const cost = primitiveCraftCost(value);
        for (const [id, need] of Object.entries(cost)) {
          if (countItemInInventory(inventory, id as ItemId) >= (need ?? 0)) {
            const consumed = consumeItemCount(inventory, id as ItemId, need ?? 0);
            if (consumed) inventory = consumed;
          }
        }
        primOverridesOf(currentChunk).set(vox3Key(x, y, z), value);
        const sk = subchunkKeyOf(x, z);
        flushPrimSubchunks(currentChunk, new Set([sk]));
        return { ok: true, data: { x, y, z, value, subchunk: sk } };
      }
      case 'paint_block': {
        const x = Number(args.x);
        const y = Number(args.y);
        const z = Number(args.z);
        if (!isPrimCoordInChunk(x, y, z)) return { ok: false, error: 'invalid_voxel_coord' };
        const k = vox3Key(x, y, z);
        const existing = primOverridesOf(currentChunk).get(k) ?? primSeedOf(currentChunk).get(k);
        if (!existing || existing.shape === 0) return { ok: false, error: 'no_block' };
        const color = resolveColorId(args.color as never);
        const cost = paintCost(color);
        for (const [id, need] of Object.entries(cost)) {
          if (countItemInInventory(inventory, id as ItemId) >= (need ?? 0)) {
            const consumed = consumeItemCount(inventory, id as ItemId, need ?? 0);
            if (consumed) inventory = consumed;
          }
        }
        const nextVal: PrimitiveValue = { ...existing, color };
        primOverridesOf(currentChunk).set(k, nextVal);
        const sk = subchunkKeyOf(x, z);
        flushPrimSubchunks(currentChunk, new Set([sk]));
        return { ok: true, data: { x, y, z, color, subchunk: sk } };
      }
      case 'place_blueprint': {
        const bpId = String(args.blueprintId ?? '') as PrimitiveBlueprintId;
        if (!(bpId in PRIMITIVE_BLUEPRINTS)) return { ok: false, error: 'invalid_blueprint_id' };
        const x = Number(args.x);
        const y = Number(args.y);
        const z = Number(args.z);
        if (!isPrimCoordInChunk(x, y, z)) return { ok: false, error: 'invalid_voxel_coord' };
        const colorOverride = args.color !== undefined ? resolveColorId(args.color as never) : undefined;
        const entries = compilePrimitiveBlueprint(bpId, x, y, z, colorOverride);
        const ov = primOverridesOf(currentChunk);
        const dirty = new Set<string>();
        for (const e of entries) {
          ov.set(vox3Key(e.x, e.y, e.z), { shape: e.shape, rot: e.rot, color: e.color, finish: e.finish, flags: e.flags });
          dirty.add(subchunkKeyOf(e.x, e.z));
        }
        flushPrimSubchunks(currentChunk, dirty);
        return { ok: true, data: { blueprintId: bpId, placed: entries.length, subchunks: [...dirty] } };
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
    },
    stop: async () => {
      if (transformTimer) clearInterval(transformTimer);
      if (stepTimer) clearInterval(stepTimer);
      for (const w of pendingRedeems.values()) clearTimeout(w.timer);
      pendingRedeems.clear();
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
    stepNatives: () => natives.step(),
    /** Snapshot export compatible with IPFS/Nostr archival pinning */
    exportSnapshot: async () => {
      const payload = Buffer.from(JSON.stringify({ chunk: currentChunk, props: [...props.values()], board, ts: Date.now() }), 'utf8');
      return opts.storage.exportSnapshot?.(currentChunk, payload);
    },
  };
};

export type DaemonCitizen = Awaited<ReturnType<typeof createDaemonCitizen>>;
