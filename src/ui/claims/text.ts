import { isExpired } from '../../net/claims';
import type { ClaimKind, SignedClaim } from '../../types/protocol';

export const KIND_LABEL: Record<ClaimKind, string> = { proxy_inference: '一次推理', materials: '建材', custom_pact: '约定' };

export const titleOf = ({ terms }: SignedClaim): string =>
  terms.kind === 'materials' ? `建材 ${terms.amount} 份` : KIND_LABEL[terms.kind];

const dateOf = (at: number): string => new Date(at).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
export const termsOf = (claim: SignedClaim, now = Date.now()): string => {
  const { terms, endorsements } = claim;
  const due = terms.expiresAt === undefined ? '不设期限' : isExpired(claim, now) ? `已于 ${dateOf(terms.expiresAt)} 过期` : `${dateOf(terms.expiresAt)} 前有效`;
  return [terms.transferable ? '可转让' : '不可转让', terms.burnOnRedeem ? '兑付一次即作废' : '期限内可反复兑付', due, ...(endorsements.length ? [`转手 ${endorsements.length} 次`] : [])].join(' · ');
};
