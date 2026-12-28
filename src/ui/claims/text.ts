import { isExpired } from '../../net/claims';
import type { ClaimKind, SignedClaim } from '../../types/protocol';
import { LOCALE, t } from '../../i18n';

export const KIND_LABEL: Record<ClaimKind, string> = { proxy_inference: t('一次推理'), materials: t('建材'), custom_pact: t('约定') };

export const titleOf = ({ terms }: SignedClaim): string =>
  terms.kind === 'materials' ? t('建材 {0} 份', terms.amount) : KIND_LABEL[terms.kind];

const dateOf = (at: number): string => new Date(at).toLocaleDateString(LOCALE, { month: 'numeric', day: 'numeric' });
export const termsOf = (claim: SignedClaim, now = Date.now()): string => {
  const { terms, endorsements } = claim;
  const due = terms.expiresAt === undefined ? t('不设期限') : isExpired(claim, now) ? t('已于 {0} 过期', dateOf(terms.expiresAt)) : t('{0} 前有效', dateOf(terms.expiresAt));
  return [terms.transferable ? t('可转让') : t('不可转让'), terms.burnOnRedeem ? t('兑付一次即作废') : t('期限内可反复兑付'), due, ...(endorsements.length ? [t('转手 {0} 次', endorsements.length)] : [])].join(' · ');
};
