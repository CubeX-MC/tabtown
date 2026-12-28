import { verifyDetached, type EnvelopeSigner } from '../crypto/signing';
import type { ClaimEndorsement, ClaimTerms, DisputeRecord, PeerId, SignedClaim } from '../types/protocol';
import { MAX_ENDORSEMENTS } from './claimShape';

/**
 * 承诺函：谁都能签发，凭它可向签发人兑付一次推理、若干建材，或双方写明的约定。
 * 小镇不规定它是什么：不可转让时像劳动券或人情，可转让时能在人与人之间流通。它值多少、收不收，由各人判断。
 *
 * 每一次转让都是上一位持有人的签名，并且咬住前一环，所以“同一张给了两个人”会留下两条互相矛盾的签名。
 * 一次性的函在兑付时要背书交还签发人，签发人因此握有“确已兑付”的凭据。
 */
const ISSUE_DOMAIN = 'tabtown-claim-v1';
const ENDORSE_DOMAIN = 'tabtown-endorse-v1';

const endorsementBody = (claim: SignedClaim, index: number, e: Pick<ClaimEndorsement, 'from' | 'to' | 'at'>) => ({
  claim: claim.signature, prev: claim.endorsements[index - 1]?.signature ?? '', from: e.from, to: e.to, at: e.at,
});

export const issueClaim = (signer: EnvelopeSigner, terms: Omit<ClaimTerms, 'issuerPeerId'>): SignedClaim => {
  const full: ClaimTerms = { ...terms, issuerPeerId: signer.peerId };
  return { terms: full, signature: signer.signDetached(ISSUE_DOMAIN, full), endorsements: [] };
};

export const endorseClaim = (signer: EnvelopeSigner, claim: SignedClaim, to: PeerId, at: number): SignedClaim => {
  const step = { from: signer.peerId, to, at };
  const signature = signer.signDetached(ENDORSE_DOMAIN, endorsementBody(claim, claim.endorsements.length, step));
  return { ...claim, endorsements: [...claim.endorsements, { ...step, signature }] };
};

/** 此刻的持有人；一次性的函交还签发人即为已兑付 */
export const holderOf = ({ terms, endorsements }: SignedClaim): PeerId => endorsements.at(-1)?.to ?? terms.beneficiaryPeerId;
export const isExpired = ({ terms }: SignedClaim, now: number): boolean => terms.expiresAt !== undefined && now >= terms.expiresAt;

/** 逐环验签。不可转让的函只允许交还签发人这一种背书；交还之后不能再转 */
export const isAuthentic = (claim: SignedClaim): boolean => {
  const { terms, signature, endorsements } = claim;
  if (endorsements.length > MAX_ENDORSEMENTS || !verifyDetached(ISSUE_DOMAIN, terms, signature, terms.issuerPeerId)) return false;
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
  /** 其中一份是交还签发人的：可能是签发人先拒兑、持有人才转给别人，单凭签名分不出是非 */
  isReturnInvolved: boolean;
}

/** 两份真实的函出自同一张、却在同一环交给了不同的人：返回重复转让者 */
export const conflictBetween = (a: SignedClaim, b: SignedClaim): Conflict | null => {
  if (a.signature !== b.signature) return null;
  const shared = Math.min(a.endorsements.length, b.endorsements.length);
  for (let i = 0; i < shared; i += 1) {
    const [x, y] = [a.endorsements[i]!, b.endorsements[i]!];
    if (x.to !== y.to) return { peerId: x.from, isReturnInvolved: [x.to, y.to].includes(a.terms.issuerPeerId) };
    if (x.signature !== y.signature) return null; // 同一次转让重签过，后续各环不可比
  }
  return null;
};

/** proven：签名足以定案；authentic：函件属实，违约与否是单方陈述；forged：证据站不住 */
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
