import type { PeerId } from '../adapters/index.js';

/**
 * Claim-by-Receipt receipts for mutually exclusive outputs (Phase P1.2).
 *
 * A claim is a tiny immutable record `{ batchId, actorId, ts, claimId }` persisted in
 * `artifactStates`. `composeArtifacts` deterministically elects one winner per batchId
 * using the total order `(ts, actorId, claimId)`. Effects (adding items to a backpack)
 * NEVER travel on the wire; only the winning actor's own runtime redeems the batch.
 */
export interface ArtifactOutputClaim {
  batchId: string;
  actorId: PeerId;
  ts: number;
  claimId: string;
}

export interface ArtifactOutputClaimWinner {
  batchId: string;
  claimedBy: PeerId;
  claimId: string;
  actorId: PeerId;
  ts: number;
}

export const MAX_BATCH_ID_LENGTH = 160;
export const MAX_CLAIM_ID_LENGTH = 128;

const isNonEmptyString = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length >= 1 && v.length <= max;

export const isArtifactOutputClaim = (v: unknown): v is ArtifactOutputClaim => {
  const c = v as Partial<ArtifactOutputClaim> | null;
  return !!c && typeof c === 'object' &&
    isNonEmptyString(c.batchId, MAX_BATCH_ID_LENGTH) &&
    isNonEmptyString(c.actorId, 64) &&
    isNonEmptyString(c.claimId, MAX_CLAIM_ID_LENGTH) &&
    typeof c.ts === 'number' && Number.isFinite(c.ts);
};

export const isArtifactOutputClaimWinner = (v: unknown): v is ArtifactOutputClaimWinner => {
  const w = v as Partial<ArtifactOutputClaimWinner> | null;
  return !!w && typeof w === 'object' &&
    isNonEmptyString(w.batchId, MAX_BATCH_ID_LENGTH) &&
    isNonEmptyString(w.claimedBy, 64) &&
    isNonEmptyString(w.claimId, MAX_CLAIM_ID_LENGTH) &&
    isNonEmptyString(w.actorId, 64) &&
    typeof w.ts === 'number' && Number.isFinite(w.ts);
};

/** Deterministic total order: earliest timestamp, then actor id, then claim id. */
export const compareOutputClaims = (a: ArtifactOutputClaim, b: ArtifactOutputClaim): number =>
  a.ts - b.ts
  || (a.actorId < b.actorId ? -1 : a.actorId > b.actorId ? 1 : 0)
  || (a.claimId < b.claimId ? -1 : a.claimId > b.claimId ? 1 : 0);

/** One unique winner per batch id, independent of wire arrival order. */
export const resolveOutputClaimWinners = (
  claims: readonly ArtifactOutputClaim[],
): ArtifactOutputClaimWinner[] => {
  const best = new Map<string, ArtifactOutputClaim>();
  for (const claim of claims) {
    if (!isArtifactOutputClaim(claim)) continue;
    const current = best.get(claim.batchId);
    if (!current || compareOutputClaims(claim, current) < 0) best.set(claim.batchId, claim);
  }
  return [...best.values()]
    .sort((a, b) => (a.batchId < b.batchId ? -1 : a.batchId > b.batchId ? 1 : 0))
    .map((c) => ({ batchId: c.batchId, claimedBy: c.actorId, claimId: c.claimId, actorId: c.actorId, ts: c.ts }));
};

export const outputClaimWinnerFor = (
  artifact: { claimWinners?: readonly ArtifactOutputClaimWinner[] },
  batchId: string,
): ArtifactOutputClaimWinner | undefined =>
  artifact.claimWinners?.find((w) => w.batchId === batchId);

let claimCounter = 0;

/** Unique receipt id for a new claim; two claims from the same actor at the same ms still differ. */
export const makeOutputClaimId = (actorId: PeerId, now: number): string => {
  claimCounter = (claimCounter + 1) % 0xffffff;
  const rand = Math.floor(Math.random() * 0xffffffff).toString(36);
  return `${actorId.slice(0, 12)}:${now.toString(36)}:${claimCounter.toString(36)}:${rand}`.slice(0, MAX_CLAIM_ID_LENGTH);
};

export const createOutputClaim = (
  actorId: PeerId,
  batchId: string,
  now: number,
  claimId?: string,
): ArtifactOutputClaim => ({
  batchId,
  actorId,
  ts: now,
  claimId: claimId ?? makeOutputClaimId(actorId, now),
});

/** Stable identity of a claimable output batch (derived from production completion, never from arrival order). */
export const makeOutputBatchId = (artifactId: string, anchor: string | number): string =>
  `out:${artifactId}:${String(anchor)}`.slice(0, MAX_BATCH_ID_LENGTH);
