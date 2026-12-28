import { conflictBetween, holderOf, isAuthentic, isExpired } from '../net/claims';
import { isSignedClaim } from '../net/claimShape';
import type { ClaimRejectReason, PeerId, SignedClaim } from '../types/protocol';

/** 账簿：我持有的、我签发的、我转出的承诺函。全是纯函数，只存在本机。 */
export interface Holding {
  claim: SignedClaim;
  /** 已背书交还签发人、正等回音的那一份；再次兑付时原样重发，签发人据此认出是同一次 */
  returned?: SignedClaim;
  rejected?: ClaimRejectReason;
  /** 签发人或他人拿出的、与我这份矛盾的另一份 */
  counter?: SignedClaim;
}
export interface Issued {
  claim: SignedClaim;
  /** 收回时的那一份；有它即已兑付，再来的一律不认 */
  burned?: SignedClaim;
}
export interface Ledger {
  holdings: Holding[];
  issued: Issued[];
  /** 转给别人的，留底以便对方没收到时重发 */
  given: SignedClaim[];
}
export const EMPTY_LEDGER: Ledger = { holdings: [], issued: [], given: [] };

export const MAX_HOLDINGS = 100;
const MAX_ISSUED = 300;
const MAX_GIVEN = 50;

export const idOf = (claim: SignedClaim): string => claim.signature;
const isSame = (claim: SignedClaim) => (other: { claim: SignedClaim }): boolean => idOf(other.claim) === idOf(claim);
const optional = (v: unknown): SignedClaim | undefined => (isSignedClaim(v) ? v : undefined);
const listOf = <T>(v: unknown, read: (item: Partial<T> | null) => T[]): T[] => (Array.isArray(v) ? v.flatMap(read) : []);

export const parseLedger = (raw: unknown): Ledger => {
  const s = raw as Partial<Ledger> | null | undefined;
  return {
    holdings: listOf<Holding>(s?.holdings, (h) => (isSignedClaim(h?.claim) ? [{ claim: h.claim, returned: optional(h.returned), rejected: h.rejected, counter: optional(h.counter) }] : [])),
    issued: listOf<Issued>(s?.issued, (i) => (isSignedClaim(i?.claim) ? [{ claim: i.claim, burned: optional(i.burned) }] : [])),
    given: Array.isArray(s?.given) ? s.given.filter(isSignedClaim) : [],
  };
};

export const recordIssued = (ledger: Ledger, claim: SignedClaim): Ledger => {
  const issued = [...ledger.issued, { claim }];
  if (issued.length <= MAX_ISSUED) return { ...ledger, issued };
  // 优先忘掉已了结的；忘掉之后有人再来兑付会被谢绝，不会重复支付
  const oldest = issued.find((i) => i.burned) ?? issued[0]!;
  return { ...ledger, issued: issued.filter((i) => i !== oldest) };
};

export type Receipt = 'added' | 'known' | 'full' | 'invalid' | 'returned';

/** 收下别人交来的函：必须是真的、确实归我、并且由上一位持有人亲手交来 */
export const receive = (ledger: Ledger, claim: SignedClaim, me: PeerId, from: PeerId, now: number): { ledger: Ledger; receipt: Receipt } => {
  const giver = claim.endorsements.at(-1)?.from ?? claim.terms.issuerPeerId;
  if (holderOf(claim) !== me || giver !== from || isExpired(claim, now) || !isAuthentic(claim)) return { ledger, receipt: 'invalid' };
  if (claim.terms.issuerPeerId === me) return { ledger: burn(ledger, claim), receipt: 'returned' };
  const held = ledger.holdings.find(isSame(claim));
  if (held && held.claim.endorsements.length >= claim.endorsements.length) return { ledger, receipt: 'known' };
  if (!held && ledger.holdings.length >= MAX_HOLDINGS) return { ledger, receipt: 'full' };
  // 转出去又转回来的，以更长的那条为准；与留底矛盾说明有人一券两转
  const counter = [...ledger.given, ...(held ? [held.claim] : [])].find((g) => conflictBetween(g, claim));
  return {
    ledger: { ...ledger, holdings: [...ledger.holdings.filter((h) => h !== held), { claim, ...(counter && { counter }) }] },
    receipt: 'added',
  };
};

export const give = (ledger: Ledger, endorsed: SignedClaim): Ledger => ({
  ...ledger,
  holdings: ledger.holdings.filter((h) => !isSame(endorsed)(h)),
  given: [...ledger.given.filter((g) => idOf(g) !== idOf(endorsed)), endorsed].slice(-MAX_GIVEN),
});

export const patchHolding = (ledger: Ledger, claim: SignedClaim, patch: Partial<Holding>): Ledger => ({
  ...ledger, holdings: ledger.holdings.map((h) => (isSame(claim)(h) ? { ...h, ...patch } : h)),
});
export const dropHolding = (ledger: Ledger, claim: SignedClaim): Ledger => ({ ...ledger, holdings: ledger.holdings.filter((h) => !isSame(claim)(h)) });
export const burn = (ledger: Ledger, returned: SignedClaim): Ledger => ({
  ...ledger, issued: ledger.issued.map((i) => (isSame(returned)(i) && !i.burned ? { ...i, burned: returned } : i)),
});

export type Appraisal = { ok: true; isRepeat: boolean } | { ok: false; reason: ClaimRejectReason; counter?: SignedClaim };
const refuse = (reason: ClaimRejectReason, counter?: SignedClaim): Appraisal => ({ ok: false, reason, ...(counter && { counter }) });

/** 签发人验收：真伪、归属、期限，以及是否已经兑付过 */
export const appraise = (ledger: Ledger, claim: SignedClaim, me: PeerId, from: PeerId, now: number): Appraisal => {
  if (claim.terms.issuerPeerId !== me) return refuse('invalid_chain');
  const last = claim.endorsements.at(-1);
  // 一次性的函要背书交还给我；长期的函出示即可
  const isPresented = claim.terms.burnOnRedeem ? last?.to === me && last.from === from : holderOf(claim) === from;
  if (!isPresented || !isAuthentic(claim)) return refuse('invalid_chain');
  const entry = ledger.issued.find(isSame(claim));
  if (!entry) return refuse('unavailable'); // 不是这台设备签发的，或年代太久已经忘了
  if (entry.burned) {
    const isRepeat = entry.burned.endorsements.at(-1)?.signature === last?.signature;
    return isRepeat ? { ok: true, isRepeat } : refuse('already_burned', entry.burned);
  }
  return isExpired(claim, now) ? refuse('expired') : { ok: true, isRepeat: false };
};
