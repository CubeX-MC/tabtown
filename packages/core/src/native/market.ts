import type { PeerId } from '../adapters/index.js';
import type { EnvelopeSigner } from '../crypto/signing.js';
import { issueCoreClaim, type CoreSignedClaim } from '../protocol/claims.js';
import { LEASE_STALE_MS, LEASE_WINDOW_MS, type NativeId, type NativeLeaseBidPayload, type NativeTickReceipt } from '../protocol/v2_2.js';
import { isReceiptAuthentic } from './commit.js';
import { sha256Hex } from './harness.js';
import { isSponsorClaimFor, type NativeRegistry } from './registry.js';

// ---------- Mind-Lease ----------

export const leaseBucketOf = (now: number): number => Math.floor(now / LEASE_WINDOW_MS);
export const leaseRank = (nativeId: NativeId, bucket: number, hostPeerId: PeerId): string => sha256Hex(`${nativeId}:${bucket}:${hostPeerId}`);

export interface SeenBid {
  bid: NativeLeaseBidPayload;
  seenAt: number;
}

/**
 * Deterministic host election: sponsor match, then model tier, then smallest hash.
 * A host that stopped re-bidding for LEASE_STALE_MS no longer counts, so the runner-up takes over.
 */
export const electLeaseHost = (
  nativeId: NativeId,
  bids: readonly SeenBid[],
  now: number,
  isLowQuality: (peer: PeerId) => boolean = () => false,
): PeerId | null => {
  const bucket = leaseBucketOf(now);
  const live = bids.filter(({ bid, seenAt }) =>
    bid.nativeId === nativeId && now - seenAt < LEASE_STALE_MS && Math.abs(bid.leaseBucket - bucket) <= 1 && !isLowQuality(bid.hostPeerId));
  const [best] = live.map(({ bid }) => ({ bid, rank: leaseRank(nativeId, bucket, bid.hostPeerId) }))
    .sort((a, b) => Number(b.bid.sponsorMatch) - Number(a.bid.sponsorMatch) || b.bid.modelTier - a.bid.modelTier || (a.rank < b.rank ? -1 : 1));
  return best?.bid.hostPeerId ?? null;
};

// ---------- Proof-of-Execution ----------

export interface RedemptionCheck {
  claim: CoreSignedClaim;
  receipt: NativeTickReceipt;
  /** who is asking to be paid */
  presenter: PeerId;
  issuer: PeerId;
  registry: Pick<NativeRegistry, 'hasAccepted'>;
  /** `${claimSignature}|${nativeId}|${version}` already honoured */
  redeemed: ReadonlySet<string>;
  now: number;
}

export const redemptionKey = (claim: CoreSignedClaim, receipt: NativeTickReceipt): string => `${claim.signature}|${receipt.nativeId}|${receipt.nextVersion}`;

export const verifyRedemption = ({ claim, receipt, presenter, issuer, registry, redeemed, now }: RedemptionCheck): { ok: true } | { ok: false; error: string } => {
  if (claim?.terms?.issuerPeerId !== issuer) return { ok: false, error: 'not_my_claim' };
  if (!isSponsorClaimFor(claim, receipt?.nativeId, now)) return { ok: false, error: 'invalid_claim' };
  if (!isReceiptAuthentic(receipt)) return { ok: false, error: 'invalid_receipt' };
  if (receipt.executorPeerId !== presenter) return { ok: false, error: 'not_executor' };
  if (presenter === issuer) return { ok: false, error: 'self_redeem' };
  if (receipt.ts < claim.terms.issuedAt) return { ok: false, error: 'tick_predates_claim' };
  if (!registry.hasAccepted(receipt.nativeId, receipt.nextVersion, receipt.nextStateHash)) return { ok: false, error: 'tick_not_accepted' };
  if (redeemed.has(redemptionKey(claim, receipt))) return { ok: false, error: 'already_redeemed' };
  const used = [...redeemed].filter((k) => k.startsWith(`${claim.signature}|`)).length;
  return used < Math.floor(claim.terms.priorityWeight ?? 0) ? { ok: true } : { ok: false, error: 'claim_exhausted' };
};

export const issueSponsorClaim = (
  signer: EnvelopeSigner,
  nativeId: NativeId,
  ticks: number,
  issuerName: string,
  claimId: string,
  now: number,
): CoreSignedClaim =>
  issueCoreClaim(signer, {
    claimId, issuerName, beneficiaryPeerId: nativeId, kind: 'proxy_inference', amount: 1,
    serviceKind: 'native_inference', priorityWeight: ticks,
    description: `native_inference x${ticks}`, transferable: false, burnOnRedeem: false, issuedAt: now,
  });
