import { holderOf, isAuthentic, isSignedClaim } from './claims.js';
import type { ArtifactHistoryEntry, PeerId, SemanticArtifact, SignedClaim } from './types.js';
import type { ArtifactDamageEvent, ArtifactRepairEvent } from './physics.js';
import { composeArtifactDurability, mergeDamageEvents, mergeRepairEvents, resolveArtifactPhysics } from './physics.js';
import {
  isArtifactOutputClaim,
  resolveOutputClaimWinners,
  type ArtifactOutputClaim,
  type ArtifactOutputClaimWinner,
} from './artifactClaims.js';
import { enforceArtifactCaps, recordWitnessReceipt } from './v2_1.js';
import { MAX_ARTIFACTS_PER_AUTHOR, MAX_ARTIFACTS_PER_CHUNK, MAX_ARTIFACT_STATES_PER_AUTHOR } from './limits.js';
import { takeFairShare } from './readCaps.js';
import { isSemanticArtifact } from './validator.js';
import { chunkAt, isChunkKey } from './world.js';
import { normalizeSeedBuildingRot } from './townWorldSeeds.js';
import type { ChunkKey } from './types.js';

/**
 * Pure CRDT artifact state-record codec and deterministic replay composer.
 * Shared identically by browser (`src/state/artifactSync.ts`) and headless daemon.
 */
export interface ArtifactStateRecord {
  id: string;
  artifactId: string;
  actorPeerId: PeerId;
  createdAt: number;
  stateText: string;
  lastActionVerb?: string;
  holderPeerId: PeerId;
  parentKind: SemanticArtifact['parentKind'];
  parentId: string;
  microGeo?: SemanticArtifact['microGeo'];
  catalogId?: string;
  arena?: string;
  activityKind?: SemanticArtifact['activityKind'];
  lastActorName?: string;
  pos?: SemanticArtifact['pos'];
  historyTail: ArtifactHistoryEntry[];
  attachedClaim?: SignedClaim;
  station?: SemanticArtifact['station'];
  relic?: SemanticArtifact['relic'];
  physics?: SemanticArtifact['physics'];
  traits?: SemanticArtifact['traits'];
  interactionRadius?: SemanticArtifact['interactionRadius'];
  production?: SemanticArtifact['production'];
  propKind?: string;
  buildingKind?: string;
  rot?: number;
  colorHex?: SemanticArtifact['colorHex'];
  originPos?: SemanticArtifact['originPos'];
  movedBy?: SemanticArtifact['movedBy'];
  dismantled?: boolean;
  /** Stable owning chunk of the artifact; carried through every state update. */
  homeChunk?: ChunkKey;
  /** Origin-side migration marker (the artifact moved to another chunk). */
  migratedTo?: ChunkKey;
  /** Full signed snapshot used as the base artifact when migrating across chunks. */
  migratedArtifact?: SemanticArtifact;
  /** Own-authored monotonic damage receipts (Delta-Record model, P1.1). */
  damageDeltas?: ArtifactDamageEvent[];
  /** Own-authored monotonic repair receipts. */
  repairDeltas?: ArtifactRepairEvent[];
  /**
   * Present iff this artifactStates entry is a claim-by-receipt receipt
   * (`claim_output`): it carries ONLY the claim and never a state snapshot.
   */
  claimOutput?: ArtifactOutputClaim;
}

export type ArtifactRecord = SemanticArtifact & { id: string };

/**
 * Unique home-chunk resolver shared by browser/daemon state writers.
 * `homeChunk` is authoritative once assigned; persisted originals and seeds
 * fall back to their ground parent or world position.
 */
export const homeChunkOf = (
  artifact: Pick<SemanticArtifact, 'homeChunk' | 'parentKind' | 'parentId' | 'pos'>,
): ChunkKey => {
  if (isChunkKey(artifact.homeChunk)) return artifact.homeChunk;
  if (artifact.parentKind === 'chunk_ground' && isChunkKey(artifact.parentId)) return artifact.parentId;
  if (artifact.pos) return chunkAt(artifact.pos);
  return '0_0';
};

export const artifactStateId = (artifactId: string, actor: PeerId): string => `${artifactId}:${actor.slice(0, 12)}`;

/** Claim receipts live under their own immutable key so they can never overwrite state snapshots. */
export const artifactClaimReceiptId = (artifactId: string, claimId: string): string =>
  `${artifactId}:claim:${claimId}`;

export const toStateRecord = (a: SemanticArtifact, actor: PeerId, attachedClaim?: SignedClaim): ArtifactStateRecord => ({
  id: artifactStateId(a.artifactId, actor),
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
  historyTail: a.historyTail.filter((h) => h.actorPeerId === actor).slice(-5),
  ...(attachedClaim && { attachedClaim }),
  ...(a.station && { station: a.station }),
  ...(a.relic && { relic: a.relic }),
  ...(a.physics && { physics: a.physics }),
  ...(a.traits?.length && { traits: a.traits }),
  ...(a.interactionRadius !== undefined && { interactionRadius: a.interactionRadius }),
  ...(a.production && { production: a.production }),
  ...(a.propKind && { propKind: a.propKind }),
  ...(a.buildingKind && { buildingKind: a.buildingKind }),
  ...(a.rot !== undefined && { rot: a.rot }),
  ...(a.colorHex && { colorHex: a.colorHex }),
  ...(a.originPos && { originPos: a.originPos }),
  ...(a.movedBy && { movedBy: a.movedBy }),
  ...(a.dismantled && { dismantled: true }),
  ...(a.homeChunk && { homeChunk: a.homeChunk }),
  ...(a.damageDeltas?.some((e) => e.actorId === actor) && {
    damageDeltas: a.damageDeltas.filter((e) => e.actorId === actor),
  }),
  ...(a.repairDeltas?.some((e) => e.actorId === actor) && {
    repairDeltas: a.repairDeltas.filter((e) => e.actorId === actor),
  }),
});

/**
 * Build a claim-only (`claim_output`) state record: `{ batchId, actorId, ts, claimId }`.
 * The snapshot fields exist only so the record remains shape-compatible with artifactStates;
 * composeArtifacts never applies them over a live artifact.
 */
export const toClaimReceiptRecord = (
  artifact: SemanticArtifact,
  claim: ArtifactOutputClaim,
): ArtifactStateRecord => ({
  id: artifactClaimReceiptId(artifact.artifactId, claim.claimId),
  artifactId: artifact.artifactId,
  actorPeerId: claim.actorId,
  createdAt: claim.ts,
  stateText: artifact.stateText,
  holderPeerId: artifact.holderPeerId,
  parentKind: artifact.parentKind,
  parentId: artifact.parentId,
  ...(artifact.homeChunk && { homeChunk: artifact.homeChunk }),
  historyTail: [],
  claimOutput: claim,
});

/** Complete signed snapshot written into the destination chunk when an artifact migrates. */
export const toMigrationSnapshotRecord = (
  artifact: SemanticArtifact,
  targetChunk: ChunkKey,
  actor: PeerId,
  now = Date.now(),
): ArtifactStateRecord => {
  const snapshot: SemanticArtifact = {
    ...artifact,
    parentKind: 'chunk_ground',
    parentId: targetChunk,
    homeChunk: targetChunk,
    lastMutatedAt: Math.max(now, artifact.lastMutatedAt),
  };
  return {
    ...toStateRecord(snapshot, actor),
    homeChunk: targetChunk,
    migratedArtifact: snapshot,
  };
};

/**
 * State write for an actor whose own record is the migration snapshot. The snapshot is the
 * only base this chunk has, so it must be refreshed rather than replaced by a plain record.
 */
export const toMigratedStateRecord = (
  artifact: SemanticArtifact,
  actor: PeerId,
  attachedClaim?: SignedClaim,
): ArtifactStateRecord => ({ ...toStateRecord(artifact, actor, attachedClaim), migratedArtifact: artifact });

/** Does this chunk know the artifact through a migration snapshot (not through an original)? */
export const migrationSnapshotOwners = (states: Iterable<unknown>, artifactId: string): PeerId[] => {
  const owners: PeerId[] = [];
  for (const raw of states) {
    const record = (raw as { payload?: Partial<ArtifactStateRecord> } | null)?.payload;
    if (record?.artifactId === artifactId && record.migratedArtifact && record.actorPeerId) owners.push(record.actorPeerId);
  }
  return owners;
};

/** A real dismantle is final; only a `migratedTo` marker may be undone by moving back. */
export const isFinalDismantle = (record: Pick<ArtifactStateRecord, 'dismantled' | 'migratedTo'>): boolean =>
  record.dismantled === true && record.migratedTo === undefined;

/** Origin-side marker left after a cross-chunk move so the old copy can never resurrect. */
export const toMigrationMarkerRecord = (
  artifact: SemanticArtifact,
  targetChunk: ChunkKey,
  actor: PeerId,
  now = Date.now(),
): ArtifactStateRecord => {
  const origin = homeChunkOf(artifact);
  return {
    ...toStateRecord({
      ...artifact,
      parentKind: 'chunk_ground',
      parentId: targetChunk,
      homeChunk: origin,
      lastMutatedAt: Math.max(now, artifact.lastMutatedAt),
      dismantled: true,
    }, actor),
    homeChunk: origin,
    migratedTo: targetChunk,
  };
};

export const isArtifactStateRecord = (v: unknown): v is ArtifactStateRecord => {
  const r = v as Partial<ArtifactStateRecord> | null;
  if (!r || typeof r.artifactId !== 'string' || typeof r.actorPeerId !== 'string') return false;
  if (r.claimOutput !== undefined) {
    if (!isArtifactOutputClaim(r.claimOutput)) return false;
    if (r.claimOutput.actorId !== r.actorPeerId) return false;
    if (r.id !== artifactClaimReceiptId(r.artifactId, r.claimOutput.claimId)) return false;
    if (r.createdAt !== r.claimOutput.ts) return false;
  } else if (r.id !== artifactStateId(r.artifactId, r.actorPeerId)) {
    return false;
  }
  if (r.homeChunk !== undefined && !isChunkKey(r.homeChunk)) return false;
  if (r.migratedTo !== undefined && !isChunkKey(r.migratedTo)) return false;
  if (r.migratedArtifact !== undefined) {
    if (!isSemanticArtifact(r.migratedArtifact) || r.migratedArtifact.artifactId !== r.artifactId) return false;
  }
  if (r.attachedClaim !== undefined && !isSignedClaim(r.attachedClaim)) return false;
  return isSemanticArtifact({
    ...r, name: '·', creatorPeerId: r.actorPeerId, accessRule: 'public', portable: false,
    lastMutatedAt: r.createdAt, lastWitnessedAt: r.createdAt, recentWitnesses: [],
  });
};

const holdsValidClaim = (base: SemanticArtifact, record: ArtifactStateRecord): boolean => {
  const claim = record.attachedClaim;
  return !!claim && claim.terms.issuerPeerId === base.gateIssuerPeerId && holderOf(claim) === record.actorPeerId &&
    (claim.terms.expiresAt === undefined || record.createdAt < claim.terms.expiresAt) && isAuthentic(claim);
};

const isAllowed = (
  base: SemanticArtifact,
  record: ArtifactStateRecord,
  trustedBy?: (holder: PeerId) => ReadonlySet<PeerId> | undefined,
): boolean => {
  const actor = record.actorPeerId;
  if (base.parentKind === 'actor_inventory') return actor === base.parentId;
  const isMoved = record.parentKind !== base.parentKind || record.parentId !== base.parentId;
  if (isMoved && !base.portable) return false;
  if (base.accessRule === 'public' || actor === base.holderPeerId) return true;
  if (base.accessRule === 'claim_gated') return !isMoved && holdsValidClaim(base, record);
  if (base.accessRule === 'trust_gated') return !isMoved && !!trustedBy?.(base.holderPeerId)?.has(actor);
  return false;
};

const apply = (current: SemanticArtifact, record: ArtifactStateRecord): SemanticArtifact => {
  const actor = record.actorPeerId;
  const isExternal = actor !== current.creatorPeerId;
  const history = [...current.historyTail, ...record.historyTail.filter((h) => h.actorPeerId === actor)];
  const unique = [...new Map(history.map((h) => [`${h.ts}:${h.actorPeerId}`, h])).values()].sort((a, b) => a.ts - b.ts).slice(-5);
  // Delta-Record durability is the only source of truth: union receipts by eventId across every
  // node's record, then derive durability from maxDurability - Σdamage + Σrepair. Absolute
  // durability snapshots (legacy physics without a ledger) are never trusted.
  const damageDeltas = mergeDamageEvents(current.damageDeltas, record.damageDeltas);
  const repairDeltas = mergeRepairEvents(current.repairDeltas, record.repairDeltas);
  const mergedPhysics = record.physics ? { ...(current.physics ?? {}), ...record.physics } : current.physics;
  const resolved = resolveArtifactPhysics({ ...current, ...(mergedPhysics ? { physics: mergedPhysics } : {}) });
  const durability = composeArtifactDurability(resolved.maxDurability, damageDeltas, repairDeltas);
  const physics: SemanticArtifact['physics'] = { ...resolved, durability };
  const depleted = durability <= 0;
  const dismantled = Boolean(current.dismantled || record.dismantled || depleted);
  return {
    ...current,
    stateText: record.stateText,
    ...(record.microGeo && { microGeo: record.microGeo }),
    ...(record.catalogId && { catalogId: record.catalogId }),
    ...(record.arena && { arena: record.arena }),
    ...(record.activityKind && { activityKind: record.activityKind }),
    ...(record.lastActorName && { lastActorName: record.lastActorName }),
    ...(record.lastActionVerb && { lastActionVerb: record.lastActionVerb }),
    holderPeerId: record.holderPeerId,
    parentKind: record.parentKind,
    parentId: record.parentId,
    pos: record.pos,
    lastMutatedAt: record.createdAt,
    lastWitnessedAt: isExternal ? Math.max(current.lastWitnessedAt, record.createdAt) : current.lastWitnessedAt,
    recentWitnesses: isExternal
      ? recordWitnessReceipt(current.recentWitnesses, { witnessPeerId: actor, kind: 'restore_or_mutate', ts: record.createdAt }, record.createdAt)
      : current.recentWitnesses,
    historyTail: unique,
    ...(record.station && { station: record.station }),
    ...(record.relic && { relic: record.relic }),
    physics,
    ...(record.traits?.length && { traits: record.traits }),
    ...(record.interactionRadius !== undefined && { interactionRadius: record.interactionRadius }),
    ...(record.production && { production: record.production }),
    ...(record.propKind && { propKind: record.propKind }),
    ...(record.buildingKind && { buildingKind: record.buildingKind }),
    ...(record.rot !== undefined && { rot: record.rot }),
    ...(record.colorHex && { colorHex: record.colorHex }),
    ...(record.originPos && { originPos: record.originPos }),
    ...(record.movedBy && { movedBy: record.movedBy }),
    ...(record.homeChunk && { homeChunk: record.homeChunk }),
    ...(damageDeltas.length ? { damageDeltas } : {}),
    ...(repairDeltas.length ? { repairDeltas } : {}),
    ...(dismantled && { dismantled: true }),
  };
};

/** Clock skew tolerated for an artifact state record's own `createdAt` (shared by browser, daemon, firewall). */
export const ARTIFACT_RECORD_MAX_FUTURE_MS = 10 * 60_000;

/** True when `createdAt` is beyond `now + tolerance` (exactly at the tolerance is still accepted). */
export const isArtifactRecordFromFuture = (
  createdAt: number,
  now = Date.now(),
  maxFutureMs = ARTIFACT_RECORD_MAX_FUTURE_MS,
): boolean => !Number.isFinite(createdAt) || createdAt > now + maxFutureMs;

export interface ComposeArtifactsClock {
  now?: number;
  maxFutureMs?: number;
}

/**
 * Final live caps, applied after replay so an unauthorized tombstone cannot buy extra slots.
 * Dismantled artifacts and touched seeds always stay (dropping them would revive a seed) and
 * never use a slot. `slotKeyOf` names the verified signer who put the artifact in this chunk.
 */
const capComposedArtifacts = (
  composed: readonly SemanticArtifact[],
  slotKeyOf: (artifactId: string) => { key: string; max: number } | null,
): SemanticArtifact[] => {
  const byAge = (a: SemanticArtifact, b: SemanticArtifact) => a.createdAt - b.createdAt || (a.artifactId < b.artifactId ? -1 : 1);
  const exempt: SemanticArtifact[] = [];
  const groups = new Map<string, SemanticArtifact[]>();
  for (const artifact of [...composed].sort(byAge).reverse()) {
    const slot = artifact.dismantled ? null : slotKeyOf(artifact.artifactId);
    if (!slot) {
      exempt.push(artifact);
      continue;
    }
    const own = groups.get(slot.key) ?? [];
    if (own.length < slot.max) groups.set(slot.key, [...own, artifact]);
  }
  const ordered = [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, own]) => own);
  const kept = [...exempt, ...takeFairShare(ordered, MAX_ARTIFACTS_PER_CHUNK)];
  const isFree = (a: SemanticArtifact) => a.dismantled === true || a.parentKind === 'chunk_ground';
  return [...kept.filter(isFree), ...enforceArtifactCaps(kept.filter((a) => !isFree(a)))].sort(byAge);
};

export const composeArtifacts = (
  originals: readonly ArtifactRecord[],
  states: readonly ArtifactStateRecord[],
  seeds: readonly SemanticArtifact[] = [],
  trustedBy?: (holder: PeerId) => ReadonlySet<PeerId> | undefined,
  clock: ComposeArtifactsClock = {},
): SemanticArtifact[] => {
  const nowMs = clock.now ?? Date.now();
  // Records dated beyond the shared tolerance never take part in ordering or replay.
  const ordered = states
    .filter((s) => !isArtifactRecordFromFuture(s.createdAt, nowMs, clock.maxFutureMs))
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  const byArtifact = new Map<string, ArtifactStateRecord[]>();
  const claimsByArtifact = new Map<string, ArtifactOutputClaim[]>();
  const latestMigration = new Map<string, ArtifactStateRecord>();
  for (const s of ordered) {
    if (s.claimOutput) {
      claimsByArtifact.set(s.artifactId, [...(claimsByArtifact.get(s.artifactId) ?? []), s.claimOutput]);
      continue;
    }
    byArtifact.set(s.artifactId, [...(byArtifact.get(s.artifactId) ?? []), s]);
    if (s.migratedArtifact) {
      const prev = latestMigration.get(s.artifactId);
      if (!prev || s.createdAt > prev.createdAt || (s.createdAt === prev.createdAt && s.id > prev.id)) {
        latestMigration.set(s.artifactId, s);
      }
    }
  }
  const own = originals.map((a) => ({
    ...a, recentWitnesses: [], historyTail: a.historyTail.filter((h) => h.actorPeerId === a.creatorPeerId),
  }));
  const ownIds = new Set(own.map((a) => a.artifactId));
  const touched = seeds.filter((s) => (byArtifact.has(s.artifactId) || latestMigration.has(s.artifactId)) && !ownIds.has(s.artifactId));
  const bases = new Map<string, { base: SemanticArtifact; since: number }>();
  for (const base of own) bases.set(base.artifactId, { base, since: -Infinity });
  for (const base of touched) bases.set(base.artifactId, { base, since: -Infinity });
  for (const [artifactId, migration] of latestMigration) {
    const snapshot = migration.migratedArtifact!;
    const existing = bases.get(artifactId);
    // A migration may only replace an existing original/seed with the same stable identity;
    // otherwise it is a candidate base only for a chunk that did not already own the artifact.
    if (existing && (existing.base.creatorPeerId !== snapshot.creatorPeerId || existing.base.createdAt !== snapshot.createdAt)) {
      continue;
    }
    bases.set(artifactId, { base: snapshot, since: migration.createdAt });
  }
  const composed = [...bases.values()].map(({ base, since }) => {
    const folded = (byArtifact.get(base.artifactId) ?? [])
      .filter((record) => !record.migratedArtifact && (record.createdAt >= since || isFinalDismantle(record)))
      .reduce((acc, record) => (isAllowed(acc, record, trustedBy) ? apply(acc, record) : acc), base as SemanticArtifact);
    const oriented = normalizeSeedBuildingRot(folded);
    const winners: ArtifactOutputClaimWinner[] = resolveOutputClaimWinners(claimsByArtifact.get(base.artifactId) ?? []);
    return winners.length ? { ...oriented, claimWinners: winners } : oriented;
  });
  const ownCreator = new Map(own.map((a) => [a.artifactId, a.creatorPeerId] as const));
  const seedIds = new Set(touched.map((a) => a.artifactId));
  return capComposedArtifacts(composed, (artifactId) => {
    const creator = ownCreator.get(artifactId);
    if (creator) return { key: `${creator}|own`, max: MAX_ARTIFACTS_PER_AUTHOR };
    if (seedIds.has(artifactId)) return null;
    const mover = latestMigration.get(artifactId)?.actorPeerId ?? '';
    return { key: `${mover}|moved`, max: MAX_ARTIFACT_STATES_PER_AUTHOR };
  });
};
