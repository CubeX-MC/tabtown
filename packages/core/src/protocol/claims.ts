import type { PeerId } from '../adapters/index.js';
import { isPeerId, SIGNATURE_RE, verifyDetached, type EnvelopeSigner } from '../crypto/signing.js';
import type { ClaimEndorsement, ClaimKind, ClaimTerms, DisputeReason, DisputeRecord, SignedClaim } from './types.js';
import { MAX_NAME_LENGTH } from './world.js';

export const CLAIM_DOMAIN = 'tabtown-claim-v1';
export const ENDORSE_DOMAIN = 'tabtown-endorse-v1';

export const MAX_ENDORSEMENTS = 12;
export const MAX_CLAIM_TEXT = 120;
export const MAX_DISPUTE_NOTE = 200;
export const MAX_CLAIM_BLOCKS = 512;
export const CLAIM_KINDS: readonly ClaimKind[] = ['proxy_inference', 'materials', 'custom_pact'];
export const REJECT_REASONS = ['already_burned', 'expired', 'invalid_chain', 'insufficient', 'unavailable', 'declined'] as const;
const DISPUTE_REASONS: readonly DisputeReason[] = ['double_spend', 'refused_redeem', 'breach_of_pact'];

const isText = (v: unknown, max: number, min = 0): boolean => typeof v === 'string' && v.length >= min && v.length <= max;
const isTime = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) > 0;
const isSignature = (v: unknown): boolean => typeof v === 'string' && SIGNATURE_RE.test(v);

const isNativeBeneficiary = (v: unknown): boolean => typeof v === 'string' && /^native:[0-9a-f]{16}$/.test(v);

const isTerms = (v: unknown): v is ClaimTerms => {
  const t = v as Partial<ClaimTerms> | null;
  const hasValidBeneficiary = !!t && (isPeerId(t.beneficiaryPeerId) || (t.serviceKind === 'native_inference' && isNativeBeneficiary(t.beneficiaryPeerId)));
  return !!t &&
    isText(t.claimId, 64, 1) &&
    isPeerId(t.issuerPeerId) &&
    hasValidBeneficiary &&
    t.issuerPeerId !== t.beneficiaryPeerId &&
    isText(t.issuerName, MAX_NAME_LENGTH, 1) &&
    CLAIM_KINDS.includes(t.kind!) &&
    (t.serviceKind === undefined || isText(t.serviceKind, 48, 1)) &&
    (t.priorityWeight === undefined || (typeof t.priorityWeight === 'number' && Number.isFinite(t.priorityWeight) && t.priorityWeight > 0 && t.priorityWeight <= 1000)) &&
    Number.isInteger(t.amount) && t.amount! >= 1 && t.amount! <= (t.kind === 'materials' ? MAX_CLAIM_BLOCKS : 1) &&
    isText(t.description, MAX_CLAIM_TEXT) &&
    typeof t.transferable === 'boolean' &&
    typeof t.burnOnRedeem === 'boolean' &&
    (t.burnOnRedeem || t.kind === 'proxy_inference') &&
    isTime(t.issuedAt) &&
    (t.expiresAt === undefined || (isTime(t.expiresAt) && t.expiresAt > t.issuedAt!));
};

const isEndorsement = (v: unknown): v is ClaimEndorsement => {
  const e = v as Partial<ClaimEndorsement> | null;
  return !!e && isPeerId(e.from) && isPeerId(e.to) && isTime(e.at) && isSignature(e.signature);
};

export const isSignedClaim = (v: unknown): v is SignedClaim => {
  const c = v as Partial<SignedClaim> | null;
  return !!c && isTerms(c.terms) && isSignature(c.signature) && Array.isArray(c.endorsements) &&
    c.endorsements.length <= MAX_ENDORSEMENTS && c.endorsements.every(isEndorsement);
};

export const isDisputeRecord = (v: unknown): v is DisputeRecord => {
  const d = v as Partial<DisputeRecord> | null;
  return !!d && isText(d.id, 64, 1) && isPeerId(d.complainantPeerId) && isText(d.complainantName, MAX_NAME_LENGTH, 1) &&
    isPeerId(d.accusedPeerId) && d.accusedPeerId !== d.complainantPeerId && DISPUTE_REASONS.includes(d.reason!) &&
    isSignedClaim(d.claim) && (d.counter === undefined || isSignedClaim(d.counter)) && isText(d.note, MAX_DISPUTE_NOTE) && isTime(d.createdAt);
};

const endorsementBody = (claim: SignedClaim, index: number, e: Pick<ClaimEndorsement, 'from' | 'to' | 'at'>) => ({
  claim: claim.signature,
  prev: claim.endorsements[index - 1]?.signature ?? '',
  from: e.from,
  to: e.to,
  at: e.at,
});

export const issueClaim = (signer: EnvelopeSigner, terms: Omit<ClaimTerms, 'issuerPeerId'>): SignedClaim => {
  const full: ClaimTerms = { ...terms, issuerPeerId: signer.peerId };
  return { terms: full, signature: signer.signDetached(CLAIM_DOMAIN, full), endorsements: [] };
};

export const endorseClaim = (signer: EnvelopeSigner, claim: SignedClaim, to: PeerId, at: number): SignedClaim => {
  const step = { from: signer.peerId, to, at };
  const signature = signer.signDetached(ENDORSE_DOMAIN, endorsementBody(claim, claim.endorsements.length, step));
  return { ...claim, endorsements: [...claim.endorsements, { ...step, signature }] };
};

export const holderOf = ({ terms, endorsements }: SignedClaim): PeerId =>
  endorsements.at(-1)?.to ?? terms.beneficiaryPeerId;

export const isExpired = ({ terms }: SignedClaim, now: number): boolean =>
  terms.expiresAt !== undefined && now >= terms.expiresAt;

/** Verifies claim signature and endorsement chain, enforcing MAX_ENDORSEMENTS. */
export const isAuthentic = (claim: SignedClaim): boolean => {
  const { terms, signature, endorsements } = claim;
  if (endorsements.length > MAX_ENDORSEMENTS || !verifyDetached(CLAIM_DOMAIN, terms, signature, terms.issuerPeerId)) return false;
  let holder = terms.beneficiaryPeerId;
  return endorsements.every((e, i) => {
    const isReturn = e.to === terms.issuerPeerId;
    const isAllowed = e.from === holder && e.to !== e.from && (terms.transferable || isReturn) && (!isReturn || i === endorsements.length - 1);
    holder = e.to;
    return isAllowed && verifyDetached(ENDORSE_DOMAIN, endorsementBody(claim, i, e), e.signature, e.from);
  });
};

export interface Conflict {
  peerId: PeerId;
  isReturnInvolved: boolean;
}

export const conflictBetween = (a: SignedClaim, b: SignedClaim): Conflict | null => {
  if (a.signature !== b.signature) return null;
  const shared = Math.min(a.endorsements.length, b.endorsements.length);
  for (let i = 0; i < shared; i += 1) {
    const [x, y] = [a.endorsements[i]!, b.endorsements[i]!];
    if (x.to !== y.to) return { peerId: x.from, isReturnInvolved: [x.to, y.to].includes(a.terms.issuerPeerId) };
    if (x.signature !== y.signature) return null;
  }
  return null;
};

export type Verdict = 'proven' | 'authentic' | 'forged';

export const judge = ({ claim, counter, reason, accusedPeerId }: DisputeRecord): Verdict => {
  if (!isAuthentic(claim)) return 'forged';
  if (reason === 'double_spend') {
    if (!counter || !isAuthentic(counter)) return 'forged';
    const conflict = conflictBetween(claim, counter);
    if (conflict?.peerId !== accusedPeerId) return 'forged';
    return conflict.isReturnInvolved ? 'authentic' : 'proven';
  }
  const isParty = claim.terms.issuerPeerId === accusedPeerId || claim.endorsements.some((e) => e.from === accusedPeerId);
  return isParty ? 'authentic' : 'forged';
};

// Backward-compatible core aliases pointing to the single canonical claim contract
export type CoreClaimTerms = ClaimTerms;
export type CoreClaimEndorsement = ClaimEndorsement;
export type CoreSignedClaim = SignedClaim;

export type CoreClaimIssueInput = Omit<ClaimTerms, 'issuerPeerId' | 'kind' | 'amount'> & Partial<Pick<ClaimTerms, 'kind' | 'amount'>>;

export const issueCoreClaim = (signer: EnvelopeSigner, terms: CoreClaimIssueInput): SignedClaim =>
  issueClaim(signer, { ...terms, kind: terms.kind ?? 'proxy_inference', amount: terms.amount ?? 1 });

export const endorseCoreClaim = endorseClaim;
export const holderOfCoreClaim = holderOf;
export const isCoreClaimAuthentic = isAuthentic;
export const findCoreClaimConflict = conflictBetween;
