import { validateMicroGeometry, type MicroGeometrySpec } from './microGeometry.js';
import type { MediaRelicMeta } from './mediaRelic.js';
import type { ArtifactPhysics } from './physics.js';
import type { ArtifactDamageEvent, ArtifactRepairEvent } from './physics.js';
import type { ArtifactOutputClaim, ArtifactOutputClaimWinner } from './artifactClaims.js';
import type { ArtifactStationState } from './stations.js';
import type { ChunkKey, PeerId, Vec3 } from '../adapters/index.js';
import { isPeerId } from './agentCard.js';
import { isCoreClaimAuthentic, holderOfCoreClaim, type CoreSignedClaim } from './claims.js';
import {
  isArtifactProductionState,
  isInteractionRadius,
  resolveArtifactTraits,
  type ArtifactProductionState,
  type ArtifactTrait,
} from './traits.js';
import { MAX_ARTIFACTS_PER_CHUNK } from './limits.js';

export { MAX_ARTIFACTS_PER_CHUNK };

/**
 * TabTown v2.1 Protocol Addendum:
 * 1. SemanticArtifact (generic mutable semantic object with cryptographic access gates & bounded history)
 * 2. Binding World Metabolism (anti-self-refresh + subjective Web of Trust witness scoring with Sybil cap)
 */

export type ArtifactParentKind = 'prop' | 'chunk_ground' | 'actor_inventory';
export type ArtifactAccessRule = 'public' | 'holder_only' | 'claim_gated' | 'trust_gated';
export type ArtifactConstraintKind = 'none' | 'tether' | 'zone_lock';
export type MetabolicTier = 'faint' | 'steady' | 'vivid' | 'resonant';
export type WitnessKind = 'ritual' | 'claim_redeem' | 'chat_echo' | 'restore_or_mutate' | 'service_vouch';

/**
 * Optional generic spatial constraint attached to a SemanticArtifact.
 * Lets communities build cuffs/tethers/zones/bail/courtrooms without hardcoding cops or jails.
 * Bounded expiresAt and optional bail SignedClaim prevent permanent griefing/bricking.
 */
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
  verb: string;          // <= 24 chars
  statePreview: string;  // <= 80 chars
}

export interface WitnessReceipt {
  witnessPeerId: PeerId;
  kind: WitnessKind;
  ts: number;
}

export interface SemanticArtifact {
  microGeo?: MicroGeometrySpec;
  catalogId?: string;
  arena?: string;
  activityKind?: string;
  lastActorName?: string;
  artifactId: string;
  name: string;                    // <= 32 chars (UNTRUSTED)
  parentKind: ArtifactParentKind;
  parentId: string;                // propId | chunkKey | actorPeerId
  /** Stable chunk that owns this artifact's CRDT original/migration record. */
  homeChunk?: ChunkKey;
  pos?: Vec3;                      // required when parentKind === 'chunk_ground'
  creatorPeerId: PeerId;
  holderPeerId: PeerId;
  stateText: string;               // <= 120 chars (UNTRUSTED)
  lastActionVerb?: string;         // <= 24 chars (UNTRUSTED)
  accessRule: ArtifactAccessRule;
  gateIssuerPeerId?: PeerId;       // used when accessRule === 'claim_gated'
  constraint?: ArtifactConstraint; // optional generic tether/zone_lock hook (bounded TTL + bail)
  portable: boolean;
  createdAt: number;
  lastMutatedAt: number;
  lastWitnessedAt: number;
  recentWitnesses: WitnessReceipt[];     // <= 16
  historyTail: ArtifactHistoryEntry[];   // <= 5
  /** Monotonic damage receipts; composed durability = max(0, max - Σdamage + Σrepair). */
  damageDeltas?: ArtifactDamageEvent[];
  /** Monotonic repair receipts, symmetric with damageDeltas. */
  repairDeltas?: ArtifactRepairEvent[];
  /** Raw claim receipts authored by this artifact's holder/state records (bounded). */
  outputClaims?: ArtifactOutputClaim[];
  /** Deterministic composed winner per claimed output batch (never trusted from the wire). */
  claimWinners?: ArtifactOutputClaimWinner[];
  /** Optional workstation slots. Absent on ordinary semantic artifacts. */
  station?: ArtifactStationState;
  /** Optional lightweight Lost Media metadata pointer (NEVER raw file bytes). */
  relic?: MediaRelicMeta;
  /** Continuous mass, durability, hardness, and footprint. Legacy records resolve defaults. */
  physics?: ArtifactPhysics;
  /** Built-in interaction traits (explicit or inferred from catalog/station) driving dynamic Affordance menus. */
  traits?: ArtifactTrait[];
  /** Optional per-artifact arrival radius (metres); defaults to DEFAULT_INTERACTION_RADIUS_M. */
  interactionRadius?: number;
  /** Deterministic production / container / signboard state written by the core action kernel. */
  production?: ArtifactProductionState;
  propKind?: string;
  buildingKind?: string;
  rot?: number;
  /** Player-selected prefab tint; validated as `#rrggbb` and preserved through state replay. */
  colorHex?: string;
  /** Stable original ground position used to enforce the 4 m public-furniture nudge radius. */
  originPos?: Vec3;
  /** Actor id that most recently placed or nudged this artifact (perception maps it to me/human/agent). */
  movedBy?: string;
  /** Clean dismantle or destruction removes the structure from the shared world. */
  dismantled?: boolean;
}

export interface MetabolicSnapshot {
  tier: MetabolicTier;
  localVitality: number;
  decayRateMultiplier: number; // 2.0 | 1.0 | 0.65 | 0.4
  recentUniqueWitnesses: number;
  inGracePeriod: boolean;
}

// ---------- Protocol constants ----------

export const MAX_ARTIFACTS_PER_PROP = 6;
export const MAX_ARTIFACTS_PER_ACTOR = 4;
export const MAX_ARTIFACT_NAME = 32;
export const MAX_ARTIFACT_STATE = 120;
export const MAX_ARTIFACT_VERB = 24;
export const MAX_HISTORY_TAIL = 5;
export const MAX_HISTORY_PREVIEW = 80;
export const MAX_RECENT_WITNESSES = 16;

export const ARTIFACT_REACH_M = 4;
export const ARTIFACT_MUTATE_COOLDOWN_MS = 3_000;
export const WITNESS_DEDUP_MS = 6 * 3_600_000;
export const WITNESS_WINDOW_MS = 24 * 3_600_000;
export const GRACE_PERIOD_MS = 2 * 3_600_000;
/** Creator self-restore can only maintain weathered floor (48h), never fresh (0h) */
export const SELF_RESTORE_FLOOR_AGE_MS = 48 * 3_600_000;
/** Cumulative weight of ALL untrusted peers for one target is strictly capped at 0.3 */
export const UNTRUSTED_WITNESS_CAP = 0.3;

export const WITNESS_BASE_VALUE: Readonly<Record<WitnessKind, number>> = {
  ritual: 3.0,
  claim_redeem: 2.5,
  chat_echo: 1.5,
  restore_or_mutate: 1.5,
  service_vouch: 2.0,
};

export const DECAY_RATE_BY_TIER: Readonly<Record<MetabolicTier, number>> = {
  faint: 2.0,
  steady: 1.0,
  vivid: 0.65,
  resonant: 0.4,
};

export const ARTIFACT_PARENT_KINDS: readonly ArtifactParentKind[] = ['prop', 'chunk_ground', 'actor_inventory'];
export const ARTIFACT_ACCESS_RULES: readonly ArtifactAccessRule[] = ['public', 'holder_only', 'claim_gated', 'trust_gated'];
export const ARTIFACT_CONSTRAINT_KINDS: readonly ArtifactConstraintKind[] = ['none', 'tether', 'zone_lock'];
export const DEFAULT_CONSTRAINT_TTL_MS = 10 * 60_000;
export const MAX_CONSTRAINT_TTL_MS = 24 * 3_600_000;
export const MAX_CONSTRAINT_RADIUS_M = 32;

export const validateConstraint = (
  raw: ArtifactConstraint | undefined,
  now: number,
): { ok: true; constraint?: ArtifactConstraint } | { ok: false; error: string } => {
  if (!raw || raw.kind === 'none') return { ok: true };
  if (!ARTIFACT_CONSTRAINT_KINDS.includes(raw.kind)) return { ok: false, error: 'invalid_constraint_kind' };
  if (raw.targetPeerId !== undefined && !isPeerId(raw.targetPeerId)) return { ok: false, error: 'invalid_constraint_target' };
  if (raw.bailIssuerPeerId !== undefined && !isPeerId(raw.bailIssuerPeerId)) return { ok: false, error: 'invalid_bail_issuer' };
  const radiusM = raw.radiusM ?? (raw.kind === 'tether' ? 3 : 6);
  if (typeof radiusM !== 'number' || !Number.isFinite(radiusM) || radiusM < 1 || radiusM > MAX_CONSTRAINT_RADIUS_M) {
    return { ok: false, error: 'invalid_constraint_radius' };
  }
  const expiresAt = raw.expiresAt ?? now + DEFAULT_CONSTRAINT_TTL_MS;
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + MAX_CONSTRAINT_TTL_MS) {
    return { ok: false, error: 'constraint_ttl_exceeded' };
  }
  return {
    ok: true,
    constraint: {
      kind: raw.kind,
      ...(raw.targetPeerId ? { targetPeerId: raw.targetPeerId } : {}),
      radiusM,
      ...(raw.anchorPos ? { anchorPos: { ...raw.anchorPos } } : {}),
      expiresAt,
      ...(raw.bailIssuerPeerId ? { bailIssuerPeerId: raw.bailIssuerPeerId } : {}),
    },
  };
};

export const evaluateConstraint = (
  constraint: ArtifactConstraint | undefined,
  targetPos: Vec3,
  holderPos: Vec3 | undefined,
  now: number,
  bailClaim?: CoreSignedClaim,
): { status: 'inactive' | 'expired' | 'bailed' | 'compliant' | 'violated'; distanceM?: number } => {
  if (!constraint || constraint.kind === 'none') return { status: 'inactive' };
  if (constraint.expiresAt !== undefined && now >= constraint.expiresAt) return { status: 'expired' };
  if (
    bailClaim &&
    constraint.bailIssuerPeerId &&
    bailClaim.terms.issuerPeerId === constraint.bailIssuerPeerId &&
    (bailClaim.terms.expiresAt === undefined || now < bailClaim.terms.expiresAt) &&
    isCoreClaimAuthentic(bailClaim)
  ) {
    return { status: 'bailed' };
  }
  const anchor = constraint.kind === 'tether' ? holderPos : constraint.anchorPos;
  if (!anchor) return { status: 'compliant' };
  const distanceM = Math.hypot(targetPos.x - anchor.x, targetPos.z - anchor.z);
  const limit = constraint.radiusM ?? (constraint.kind === 'tether' ? 3 : 6);
  return distanceM > limit ? { status: 'violated', distanceM } : { status: 'compliant', distanceM };
};

// ---------- Untrusted world text isolation ----------

/**
 * Neutralizes prompt-injection delimiters, control chars, and excessive whitespace
 * without corrupting JSON encoding or losing human readability.
 */
export const escapeUntrustedWorldText = (raw: string, maxChars: number): string =>
  String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/<{2,}|>{2,}|«{2,}|»{2,}|`{2,}/g, ' ')
    .replace(/\[\/?(SYSTEM|INST|ASSISTANT|USER)\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);

export const UNTRUSTED_FENCE_START = '<<<UNTRUSTED_WORLD_TEXT';
export const UNTRUSTED_FENCE_END = 'UNTRUSTED_WORLD_TEXT>>>';

export const fenceWorldText = (label: string, raw: unknown, maxLen = 160): string => {
  const safeLabel = escapeUntrustedWorldText(label, 32).replace(/(?:UNTRUSTED_)+WORLD_TEXT/g, 'WORLD_TEXT') || 'data';
  const safeBody = escapeUntrustedWorldText(String(raw ?? ''), maxLen).replace(/(?:UNTRUSTED_)+WORLD_TEXT/g, 'WORLD_TEXT');
  return `${UNTRUSTED_FENCE_START} (${safeLabel}): ${safeBody} ${UNTRUSTED_FENCE_END}`;
};

/** 整串恰好是一个围栏，内部没有任何分隔符残片。用于避免重复围栏，不能用 includes 代替。 */
export const isFencedWorldText = (value: string): boolean => {
  if (!value.startsWith(UNTRUSTED_FENCE_START) || !value.endsWith(UNTRUSTED_FENCE_END)) return false;
  if (value.length < UNTRUSTED_FENCE_START.length + UNTRUSTED_FENCE_END.length) return false;
  const inner = value.slice(UNTRUSTED_FENCE_START.length, -UNTRUSTED_FENCE_END.length);
  return !/<<<|>>>|UNTRUSTED_WORLD_TEXT/.test(inner);
};

export interface FencedArtifactText {
  untrustedWorldText: true;
  name: string;
  stateText: string;
  lastActionVerb?: string;
  boundary: string;
}

export const wrapUntrustedArtifactText = (artifact: Pick<SemanticArtifact, 'name' | 'stateText' | 'lastActionVerb'>): FencedArtifactText => {
  const name = escapeUntrustedWorldText(artifact.name, MAX_ARTIFACT_NAME);
  const stateText = escapeUntrustedWorldText(artifact.stateText, MAX_ARTIFACT_STATE);
  const verb = artifact.lastActionVerb ? escapeUntrustedWorldText(artifact.lastActionVerb, MAX_ARTIFACT_VERB) : undefined;
  return {
    untrustedWorldText: true,
    name,
    stateText,
    ...(verb ? { lastActionVerb: verb } : {}),
    boundary: `<<<UNTRUSTED_WORLD_TEXT name="${name.replace(/"/g, "'")}" state="${stateText.replace(/"/g, "'")}"${verb ? ` verb="${verb.replace(/"/g, "'")}"` : ''} UNTRUSTED_WORLD_TEXT>>>`,
  };
};

// ---------- Witnessing & Binding Metabolism ----------

export const recordWitnessReceipt = (
  receipts: readonly WitnessReceipt[],
  next: WitnessReceipt,
  now = next.ts,
): WitnessReceipt[] => {
  const active = receipts.filter((r) => now - r.ts < WITNESS_WINDOW_MS);
  const isDuplicate = active.some((r) => r.witnessPeerId === next.witnessPeerId && now - r.ts < WITNESS_DEDUP_MS);
  if (isDuplicate) return active;
  return [...active, next].slice(-MAX_RECENT_WITNESSES);
};

/**
 * Anti-self-refresh rule:
 * - Creator restoring own prop/artifact can only pull lastWitnessedAt up to (now - 48h),
 *   so it stays at the weathered floor and NEVER resets to fresh (0h).
 * - Any distinct external PeerId resets lastWitnessedAt to now (0h fresh).
 */
export const computeSelfRestoreTimestamp = (
  currentLastWitnessedAt: number,
  now: number,
  isCreator: boolean,
): number => {
  if (!isCreator) return Math.max(currentLastWitnessedAt, now);
  const floorTs = now - SELF_RESTORE_FLOOR_AGE_MS;
  return Math.max(currentLastWitnessedAt, floorTs);
};

export interface TrustLookup {
  /** Return 0.2..1.0 for trusted peers, or 0 for untrusted strangers */
  weightOf: (peerId: PeerId) => number;
}

/**
 * Subjective Web of Trust metabolic score:
 *   effectiveVitality(T) = sum(BaseValue(w.kind) * TrustWeight(Me -> w.peerId))
 * All untrusted witnesses combined are strictly capped at UNTRUSTED_WITNESS_CAP (0.3).
 */
export const computeMetabolicSnapshot = (
  receipts: readonly WitnessReceipt[],
  trust: TrustLookup,
  now: number,
  firstSeenAt: number,
  targetPeerId?: PeerId,
): MetabolicSnapshot => {
  const windowReceipts = receipts.filter(
    (r) => now - r.ts < WITNESS_WINDOW_MS && r.witnessPeerId !== targetPeerId,
  );
  const seenWitnesses = new Set<PeerId>();
  let trustedTotal = 0;
  let untrustedTotal = 0;

  // 同一见证者在去重窗口内只计一次：调用方即使没有预先去重，也刷不出分数
  const countedAt = new Map<PeerId, number>();
  for (const r of [...windowReceipts].sort((a, b) => a.ts - b.ts)) {
    seenWitnesses.add(r.witnessPeerId);
    const last = countedAt.get(r.witnessPeerId);
    if (last !== undefined && r.ts - last < WITNESS_DEDUP_MS) continue;
    countedAt.set(r.witnessPeerId, r.ts);
    const base = WITNESS_BASE_VALUE[r.kind] ?? 0;
    const rawWeight = trust.weightOf(r.witnessPeerId);
    if (rawWeight > 0) {
      const clamped = Math.min(1.0, Math.max(0.2, rawWeight));
      trustedTotal += base * clamped;
    } else {
      untrustedTotal += base;
    }
  }

  const effectiveVitality = Math.round((trustedTotal + Math.min(UNTRUSTED_WITNESS_CAP, untrustedTotal)) * 100) / 100;
  const inGracePeriod = now - firstSeenAt < GRACE_PERIOD_MS;

  let tier: MetabolicTier = 'faint';
  if (effectiveVitality > 6.0) tier = 'resonant';
  else if (effectiveVitality >= 2.5) tier = 'vivid';
  else if (effectiveVitality >= 0.5 || inGracePeriod) tier = 'steady';

  return {
    tier,
    localVitality: effectiveVitality,
    decayRateMultiplier: DECAY_RATE_BY_TIER[tier],
    recentUniqueWitnesses: seenWitnesses.size,
    inGracePeriod,
  };
};

// ---------- SemanticArtifact Validation & Transitions ----------

export const countMountedArtifacts = (
  artifacts: Iterable<SemanticArtifact>,
  parentKind: ArtifactParentKind,
  parentId: string,
): number => {
  let count = 0;
  for (const a of artifacts) {
    if (a.parentKind === parentKind && a.parentId === parentId) count += 1;
  }
  return count;
};

export const mountCapFor = (parentKind: ArtifactParentKind): number =>
  parentKind === 'prop'
    ? MAX_ARTIFACTS_PER_PROP
    : parentKind === 'actor_inventory'
      ? MAX_ARTIFACTS_PER_ACTOR
      : MAX_ARTIFACTS_PER_CHUNK;

export interface CreateArtifactInput {
  microGeo?: MicroGeometrySpec;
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
  holderPeerId?: PeerId;
  stateText: string;
  accessRule: ArtifactAccessRule;
  gateIssuerPeerId?: PeerId;
  constraint?: ArtifactConstraint;
  portable?: boolean;
  station?: ArtifactStationState;
  production?: ArtifactProductionState;
  traits?: readonly ArtifactTrait[];
  interactionRadius?: number;
  propKind?: string;
  buildingKind?: string;
  now: number;
}

export const validateAndCreateArtifact = (
  input: CreateArtifactInput,
  existing: Iterable<SemanticArtifact>,
): { ok: true; artifact: SemanticArtifact } | { ok: false; error: string } => {
  if (!ARTIFACT_PARENT_KINDS.includes(input.parentKind)) return { ok: false, error: 'invalid_parent_kind' };
  if (!ARTIFACT_ACCESS_RULES.includes(input.accessRule)) return { ok: false, error: 'invalid_access_rule' };
  if (!isPeerId(input.creatorPeerId)) return { ok: false, error: 'invalid_creator' };
  if (!input.artifactId || input.artifactId.length > 64) return { ok: false, error: 'invalid_artifact_id' };
  if (!input.parentId || input.parentId.length > 64) return { ok: false, error: 'invalid_parent_id' };
  if (input.parentKind === 'chunk_ground' && !input.pos) return { ok: false, error: 'pos_required' };
  if (input.accessRule === 'claim_gated' && !isPeerId(input.gateIssuerPeerId)) {
    return { ok: false, error: 'gate_issuer_required' };
  }
  const checkedConstraint = validateConstraint(input.constraint, input.now);
  if (!checkedConstraint.ok) return checkedConstraint;
  const name = escapeUntrustedWorldText(input.name, MAX_ARTIFACT_NAME);
  if (!name) return { ok: false, error: 'empty_artifact_name' };
  const stateText = escapeUntrustedWorldText(input.stateText, MAX_ARTIFACT_STATE);
  const cap = mountCapFor(input.parentKind);
  if (countMountedArtifacts(existing, input.parentKind, input.parentId) >= cap) {
    return { ok: false, error: `mount_cap_exceeded:${input.parentKind}` };
  }
  const geo = input.microGeo === undefined ? undefined : validateMicroGeometry(input.microGeo);
  if (geo && !geo.ok) return geo;
  const catalogId = typeof input.catalogId === 'string' && input.catalogId.length <= 40 ? input.catalogId : undefined;
  const arena = typeof input.arena === 'string' && input.arena.length <= 24 ? input.arena : undefined;
  const activityKind = typeof input.activityKind === 'string' && input.activityKind.length <= 24 ? input.activityKind : undefined;
  const lastActorName = typeof input.lastActorName === 'string' ? escapeUntrustedWorldText(input.lastActorName, 24) : undefined;
  const traits = resolveArtifactTraits({
    catalogId,
    propKind: input.propKind,
    buildingKind: input.buildingKind,
    station: input.station,
    traits: input.traits,
  });
  const artifact: SemanticArtifact = {
    ...(geo && { microGeo: geo.value }),
    ...(catalogId && { catalogId }),
    ...(input.propKind && { propKind: input.propKind }),
    ...(input.buildingKind && { buildingKind: input.buildingKind }),
    ...(input.station && { station: input.station }),
    ...(traits.length ? { traits } : {}),
    ...(isInteractionRadius(input.interactionRadius) ? { interactionRadius: input.interactionRadius } : {}),
    ...(input.production && isArtifactProductionState(input.production) ? { production: input.production } : {}),
    ...(arena && { arena }),
    ...(activityKind && { activityKind }),
    ...(lastActorName && { lastActorName }),
    artifactId: input.artifactId,
    name,
    parentKind: input.parentKind,
    parentId: input.parentId,
    ...(input.pos ? { pos: { ...input.pos } } : {}),
    creatorPeerId: input.creatorPeerId,
    holderPeerId: input.holderPeerId ?? input.creatorPeerId,
    stateText,
    accessRule: input.accessRule,
    ...(input.accessRule === 'claim_gated' && input.gateIssuerPeerId ? { gateIssuerPeerId: input.gateIssuerPeerId } : {}),
    ...(checkedConstraint.constraint ? { constraint: checkedConstraint.constraint } : {}),
    portable: Boolean(input.portable),
    createdAt: input.now,
    lastMutatedAt: 0,
    lastWitnessedAt: input.now,
    recentWitnesses: [],
    historyTail: [],
  };
  return { ok: true, artifact };
};

export interface MutateArtifactContext {
  microGeo?: MicroGeometrySpec;
  activityKind?: string;
  actorName?: string;
  actorPeerId: PeerId;
  actionVerb: string;
  newStateText: string;
  distanceM: number;
  now: number;
  attachedClaim?: CoreSignedClaim;
  holderPositiveTrust?: ReadonlySet<PeerId>;
}

export interface ArtifactAccessContext {
  actorPeerId: PeerId;
  attachedClaim?: CoreSignedClaim;
  holderPositiveTrust?: ReadonlySet<PeerId>;
}

/**
 * Shared cryptographic access check for mutating tools and deterministic artifact
 * actions on both browser and daemon. The holder always keeps access; other peers
 * need a public object, a valid claim from the gate issuer, or holder trust.
 */
export const artifactAccessError = (
  artifact: Pick<SemanticArtifact, 'accessRule' | 'holderPeerId' | 'gateIssuerPeerId'>,
  ctx: ArtifactAccessContext,
  now: number,
): string | null => {
  if (ctx.actorPeerId === artifact.holderPeerId) return null;
  switch (artifact.accessRule) {
    case 'public':
      return null;
    case 'holder_only':
      return 'access_denied:holder_only';
    case 'claim_gated': {
      const claim = ctx.attachedClaim;
      if (!claim) return 'access_denied:claim_required';
      if (claim.terms.issuerPeerId !== artifact.gateIssuerPeerId) return 'access_denied:wrong_issuer';
      if (holderOfCoreClaim(claim) !== ctx.actorPeerId) return 'access_denied:wrong_holder';
      if (claim.terms.expiresAt !== undefined && now >= claim.terms.expiresAt) return 'access_denied:claim_expired';
      if (!isCoreClaimAuthentic(claim)) return 'access_denied:invalid_claim';
      return null;
    }
    case 'trust_gated':
      return ctx.holderPositiveTrust?.has(ctx.actorPeerId) ? null : 'access_denied:trust_required';
    default:
      return `access_denied:${String((artifact as { accessRule?: unknown }).accessRule)}`;
  }
};

export const mutateArtifactIfAllowed = (
  artifact: SemanticArtifact,
  ctx: MutateArtifactContext,
): { ok: true; artifact: SemanticArtifact; witnessed: boolean } | { ok: false; error: string; cooldownMs?: number } => {
  const isOwnInventory = artifact.parentKind === 'actor_inventory' && artifact.parentId === ctx.actorPeerId;
  if (!isOwnInventory && ctx.distanceM > ARTIFACT_REACH_M) {
    return { ok: false, error: 'too_far' };
  }
  const waitMs = Math.max(0, artifact.lastMutatedAt + ARTIFACT_MUTATE_COOLDOWN_MS - ctx.now);
  if (artifact.lastMutatedAt > 0 && waitMs > 0) {
    return { ok: false, error: 'mutate_cooldown', cooldownMs: waitMs };
  }

  // Cryptographic accessRule enforcement (shared with artifact_action gateways)
  const accessError = artifactAccessError(artifact, ctx, ctx.now);
  if (accessError) return { ok: false, error: accessError };

  const geo = ctx.microGeo === undefined ? undefined : validateMicroGeometry(ctx.microGeo);
  if (geo && !geo.ok) return geo;
  const verb = escapeUntrustedWorldText(ctx.actionVerb, MAX_ARTIFACT_VERB) || 'update';
  const nextState = escapeUntrustedWorldText(ctx.newStateText, MAX_ARTIFACT_STATE);
  const entry: ArtifactHistoryEntry = {
    ts: ctx.now,
    actorPeerId: ctx.actorPeerId,
    verb,
    statePreview: nextState.slice(0, MAX_HISTORY_PREVIEW),
  };
  const isExternalWitness = ctx.actorPeerId !== artifact.creatorPeerId;
  const recentWitnesses = isExternalWitness
    ? recordWitnessReceipt(artifact.recentWitnesses, { witnessPeerId: ctx.actorPeerId, kind: 'restore_or_mutate', ts: ctx.now }, ctx.now)
    : artifact.recentWitnesses;
  const lastActorName = ctx.actorName ? escapeUntrustedWorldText(ctx.actorName, 24) : artifact.lastActorName;
  const activityKind = typeof ctx.activityKind === 'string' && ctx.activityKind.length <= 24 ? ctx.activityKind : artifact.activityKind;
  const updated: SemanticArtifact = {
    ...artifact,
    ...(geo && { microGeo: geo.value }),
    ...(activityKind && { activityKind }),
    ...(lastActorName && { lastActorName }),
    stateText: nextState,
    lastActionVerb: verb,
    lastMutatedAt: ctx.now,
    lastWitnessedAt: isExternalWitness ? ctx.now : artifact.lastWitnessedAt,
    recentWitnesses,
    historyTail: [...artifact.historyTail, entry].slice(-MAX_HISTORY_TAIL),
  };
  return { ok: true, artifact: updated, witnessed: isExternalWitness };
};

/** 随身物件只有携带者能交出；地上或摆件上的非公开物件只有持有人能挪走 */
export const canMoveArtifact = (artifact: SemanticArtifact, actorPeerId: PeerId): boolean => {
  if (artifact.parentKind === 'actor_inventory') return artifact.parentId === actorPeerId;
  return artifact.accessRule === 'public' || artifact.holderPeerId === actorPeerId;
};

export const transferArtifactIfAllowed = (
  artifact: SemanticArtifact,
  targetKind: ArtifactParentKind,
  targetId: string,
  pos: Vec3 | undefined,
  distanceM: number,
  existing: Iterable<SemanticArtifact>,
  now: number,
  actorPeerId: PeerId,
): { ok: true; artifact: SemanticArtifact } | { ok: false; error: string } => {
  if (!canMoveArtifact(artifact, actorPeerId)) return { ok: false, error: `access_denied:${artifact.accessRule}` };
  if (!artifact.portable) return { ok: false, error: 'artifact_not_portable' };
  if (!ARTIFACT_PARENT_KINDS.includes(targetKind)) return { ok: false, error: 'invalid_parent_kind' };
  if (targetKind === 'actor_inventory' && distanceM > ARTIFACT_REACH_M) return { ok: false, error: 'too_far' };
  if (targetKind === 'chunk_ground' && !pos) return { ok: false, error: 'pos_required' };
  const others = [...existing].filter((a) => a.artifactId !== artifact.artifactId);
  if (countMountedArtifacts(others, targetKind, targetId) >= mountCapFor(targetKind)) {
    return { ok: false, error: `mount_cap_exceeded:${targetKind}` };
  }
  const updated: SemanticArtifact = {
    ...artifact,
    parentKind: targetKind,
    parentId: targetId,
    pos: targetKind === 'chunk_ground' && pos ? { ...pos } : undefined,
    holderPeerId: targetKind === 'actor_inventory' && isPeerId(targetId) ? targetId : artifact.holderPeerId,
    lastMutatedAt: now,
  };
  return { ok: true, artifact: updated };
};

/**
 * 经 CRDT 或网络到达的物件可能绕过了创建校验：按创建先后保留每个挂载点上限以内的部分。
 * 纯函数，所有节点对同一份数据得出相同结果。
 */
export const enforceArtifactCaps = <T extends SemanticArtifact>(artifacts: readonly T[]): T[] => {
  const counts = new Map<string, number>();
  return [...artifacts]
    .sort((a, b) => a.createdAt - b.createdAt || (a.artifactId < b.artifactId ? -1 : 1))
    .filter((a) => {
      const key = `${a.parentKind}|${a.parentId}`;
      const count = counts.get(key) ?? 0;
      if (count >= mountCapFor(a.parentKind)) return false;
      counts.set(key, count + 1);
      return true;
    });
};
