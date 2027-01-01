import type { PeerId, SignedEnvelope } from '../adapters/index.js';
import { verifyEnvelope } from '../crypto/signing.js';
import { createOutputClaim, isArtifactOutputClaim, type ArtifactOutputClaim } from './artifactClaims.js';
import { isArtifactStateRecord, toClaimReceiptRecord, toStateRecord, type ArtifactStateRecord } from './artifactSync.js';
import { artifactMutatePayload, type ArtifactMutatePayload } from './artifactMutate.js';
import type { ActorInventory } from './items.js';
import { withResolvedPhysics } from './physics.js';
import { applyArtifactAction, claimableOutputOf, type ProductionCopy } from './production.js';
import type { ChunkKey } from './types.js';
import type { SemanticArtifact } from './v2_1.js';

type StateMapEntries = Iterable<readonly [string, unknown]>;

const payloadOf = (raw: unknown): Partial<ArtifactStateRecord> | undefined =>
  (raw as { payload?: Partial<ArtifactStateRecord> } | null)?.payload;

/**
 * This actor's earliest valid claim receipt for one artifact batch (ts ascending, then claimId).
 * Only envelopes actually signed by the actor count, so a forged payload can never be reused.
 */
export const existingOutputClaimOf = (
  existing: StateMapEntries,
  artifactId: string,
  actorId: PeerId,
  batchId: string,
): ArtifactOutputClaim | null => {
  const matches: ArtifactOutputClaim[] = [];
  for (const [key, raw] of existing) {
    const env = raw as Partial<SignedEnvelope<unknown>> | null;
    if (!env || env.senderPeerId !== actorId) continue;
    const payload = env.payload as ArtifactStateRecord | undefined;
    const claim = payload?.claimOutput;
    if (!claim || !isArtifactOutputClaim(claim)) continue;
    if (key !== payload?.id || !isArtifactStateRecord(payload)) continue;
    if (payload.artifactId !== artifactId || claim.actorId !== actorId || claim.batchId !== batchId) continue;
    if (!verifyEnvelope(raw as SignedEnvelope<unknown>)) continue;
    matches.push(claim);
  }
  matches.sort((a, b) => a.ts - b.ts || (a.claimId < b.claimId ? -1 : a.claimId > b.claimId ? 1 : 0));
  return matches[0] ?? null;
};

/** Existing claim receipts by this actor for the same artifact batch (to replace before write). */
export const outputClaimReceiptKeysToReplace = (
  existing: StateMapEntries,
  artifactId: string,
  actorId: PeerId,
  batchId: string,
): string[] => {
  const stale: string[] = [];
  for (const [key, raw] of existing) {
    const payload = payloadOf(raw);
    if (payload?.claimOutput && payload.artifactId === artifactId &&
      payload.actorPeerId === actorId && payload.claimOutput.batchId === batchId) {
      stale.push(key);
    }
  }
  return stale;
};

/** All claim receipt keys for an artifact (to prune after a redemption). */
export const outputClaimReceiptKeysToPrune = (
  existing: StateMapEntries,
  artifactId: string,
): string[] => {
  const doomed: string[] = [];
  for (const [key, raw] of existing) {
    const payload = payloadOf(raw);
    if (payload?.claimOutput && payload.artifactId === artifactId) doomed.push(key);
  }
  return doomed;
};

export interface OutputClaimReceiptInput {
  artifact: SemanticArtifact;
  actorId: PeerId;
  batchId: string;
  now: number;
  claimId?: string;
  existing?: StateMapEntries;
}

export interface OutputClaimReceiptPlan {
  claim: ArtifactOutputClaim;
  record: ArtifactStateRecord;
  staleKeys: string[];
}

/** Plan a claim-only receipt write: create the claim, build its record, and locate stale duplicates. */
export const planOutputClaimReceipt = (input: OutputClaimReceiptInput): OutputClaimReceiptPlan => {
  const claim = createOutputClaim(input.actorId, input.batchId, input.now, input.claimId);
  return {
    claim,
    record: toClaimReceiptRecord(input.artifact, claim),
    staleKeys: outputClaimReceiptKeysToReplace(
      input.existing ?? [],
      input.artifact.artifactId,
      input.actorId,
      input.batchId,
    ),
  };
};

export interface RedeemOutputClaimInput {
  artifact: SemanticArtifact;
  inventory: ActorInventory;
  actorId: PeerId;
  actorName?: string;
  batchId: string;
  chunk: ChunkKey;
  now: number;
  copy?: ProductionCopy;
}

export interface OutputClaimRedemption {
  artifact: SemanticArtifact;
  inventory: ActorInventory;
  batchId: string;
  receipt?: string;
  stateRecord: ArtifactStateRecord;
  event: ArtifactMutatePayload;
}

/**
 * Second-stage redemption assembly after a claim wins: validate the exact batch,
 * apply `take_output`, and produce the durable state record plus canonical event.
 */
export const redeemOutputClaim = (input: RedeemOutputClaimInput): OutputClaimRedemption | null => {
  const base = withResolvedPhysics(input.artifact);
  if (claimableOutputOf(base, input.now)?.batchId !== input.batchId) return null;
  const result = applyArtifactAction(base, input.inventory, 'take_output', input.now, {
    actorPeerId: input.actorId,
    ...(input.actorName !== undefined ? { actorName: input.actorName } : {}),
    batchId: input.batchId,
    ...(input.copy ? { copy: input.copy } : {}),
  });
  if (!result.ok || !result.changed) return null;
  return {
    artifact: result.artifact,
    inventory: result.inventory,
    batchId: input.batchId,
    ...(result.receipt !== undefined ? { receipt: result.receipt } : {}),
    stateRecord: toStateRecord(result.artifact, input.actorId),
    event: artifactMutatePayload(result.artifact, input.chunk, {
      actionVerb: result.artifact.lastActionVerb ?? 'take',
      ...(input.actorName !== undefined ? { lastActorName: input.actorName } : {}),
    }),
  };
};
