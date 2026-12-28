import { isPeerId } from '../crypto/signing';
import type { ClaimEndorsement, ClaimKind, ClaimTerms, DisputeReason, DisputeRecord, SignedClaim } from '../types/protocol';
import { MAX_NAME_LENGTH } from '../types/world';

/** 承诺函的形状校验。只看结构，真伪由 claims.ts 验签判断 */
export const MAX_ENDORSEMENTS = 12;
export const MAX_CLAIM_TEXT = 120;
export const MAX_DISPUTE_NOTE = 200;
/** 单张函至多兑付的建材，等于一人能存放的一半 */
export const MAX_CLAIM_BLOCKS = 512;
export const CLAIM_KINDS: readonly ClaimKind[] = ['proxy_inference', 'materials', 'custom_pact'];
export const REJECT_REASONS = ['already_burned', 'expired', 'invalid_chain', 'insufficient', 'unavailable', 'declined'] as const;
const DISPUTE_REASONS: readonly DisputeReason[] = ['double_spend', 'refused_redeem', 'breach_of_pact'];
const SIGNATURE = /^[0-9a-f]{128}$/;

const isText = (v: unknown, max: number, min = 0): boolean => typeof v === 'string' && v.length >= min && v.length <= max;
const isTime = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) > 0;
const isSignature = (v: unknown): boolean => typeof v === 'string' && SIGNATURE.test(v);

const isTerms = (v: unknown): v is ClaimTerms => {
  const t = v as Partial<ClaimTerms> | null;
  return !!t && isText(t.claimId, 64, 1) && isPeerId(t.issuerPeerId) && isPeerId(t.beneficiaryPeerId) && t.issuerPeerId !== t.beneficiaryPeerId &&
    isText(t.issuerName, MAX_NAME_LENGTH, 1) && CLAIM_KINDS.includes(t.kind!) &&
    (t.serviceKind === undefined || isText(t.serviceKind, 48, 1)) &&
    (t.priorityWeight === undefined || (typeof t.priorityWeight === 'number' && Number.isFinite(t.priorityWeight) && t.priorityWeight > 0 && t.priorityWeight <= 1000)) &&
    Number.isInteger(t.amount) && t.amount! >= 1 && t.amount! <= (t.kind === 'materials' ? MAX_CLAIM_BLOCKS : 1) &&
    isText(t.description, MAX_CLAIM_TEXT) && typeof t.transferable === 'boolean' && typeof t.burnOnRedeem === 'boolean' &&
    // 能反复兑付的建材或约定等于无底洞，只有推理可以长期有效
    (t.burnOnRedeem || t.kind === 'proxy_inference') &&
    isTime(t.issuedAt) && (t.expiresAt === undefined || (isTime(t.expiresAt) && t.expiresAt > t.issuedAt!));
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
