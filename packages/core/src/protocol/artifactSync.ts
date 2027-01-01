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
import { isSemanticArtifact } from './validator.js';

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
  dismantled?: boolean;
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
  ...(a.dismantled && { dismantled: true }),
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
  historyTail: [],
  claimOutput: claim,
});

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
  // Delta-Record durability: union receipts by eventId across every node's record, then sum.
  const damageDeltas = mergeDamageEvents(current.damageDeltas, record.damageDeltas);
  const repairDeltas = mergeRepairEvents(current.repairDeltas, record.repairDeltas);
  const hasLedger = damageDeltas.length > 0 || repairDeltas.length > 0;
  const mergedPhysics = record.physics ? { ...(current.physics ?? {}), ...record.physics } : current.physics;
  let physics: SemanticArtifact['physics'];
  let depleted = false;
  if (hasLedger) {
    const resolved = resolveArtifactPhysics({ ...current, ...(mergedPhysics ? { physics: mergedPhysics } : {}) });
    const durability = composeArtifactDurability(resolved.maxDurability, damageDeltas, repairDeltas);
    physics = { ...resolved, durability };
    depleted = durability <= 0;
  } else if (record.physics) {
    // Legacy records without a ledger keep their absolute physics snapshot.
    physics = { ...record.physics };
  }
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
    ...(physics ? { physics } : {}),
    ...(record.traits?.length && { traits: record.traits }),
    ...(record.interactionRadius !== undefined && { interactionRadius: record.interactionRadius }),
    ...(record.production && { production: record.production }),
    ...(record.propKind && { propKind: record.propKind }),
    ...(record.buildingKind && { buildingKind: record.buildingKind }),
    ...(record.rot !== undefined && { rot: record.rot }),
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
  for (const s of ordered) {
    if (s.claimOutput) {
      claimsByArtifact.set(s.artifactId, [...(claimsByArtifact.get(s.artifactId) ?? []), s.claimOutput]);
      continue;
    }
    byArtifact.set(s.artifactId, [...(byArtifact.get(s.artifactId) ?? []), s]);
  }
  const own = originals.map((a) => ({
    ...a, recentWitnesses: [], historyTail: a.historyTail.filter((h) => h.actorPeerId === a.creatorPeerId),
  }));
  const touched = seeds.filter((s) => byArtifact.has(s.artifactId) && !own.some((a) => a.artifactId === s.artifactId));
  const composed = [...own, ...touched].map((base) => {
    const folded = (byArtifact.get(base.artifactId) ?? [])
      .reduce((acc, record) => (isAllowed(acc, record, trustedBy) ? apply(acc, record) : acc), base as SemanticArtifact);
    const winners: ArtifactOutputClaimWinner[] = resolveOutputClaimWinners(claimsByArtifact.get(base.artifactId) ?? []);
    return winners.length ? { ...folded, claimWinners: winners } : folded;
  });
  return enforceArtifactCaps(composed);
};
