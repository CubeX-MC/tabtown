import type { PeerId } from '../adapters/index.js';
import { conflictBetween, holderOf, isAuthentic, isExpired, isSignedClaim } from './claims.js';
import type { ClaimRejectReason, SignedClaim } from './types.js';

/** Pure local claim ledger: holdings, issued claims, and transfer receipts. Zero DOM / zero Node. */
export interface Holding {
  claim: SignedClaim;
  returned?: SignedClaim;
  rejected?: ClaimRejectReason;
  counter?: SignedClaim;
}

export interface Issued {
  claim: SignedClaim;
  burned?: SignedClaim;
}

export interface Ledger {
  holdings: Holding[];
  issued: Issued[];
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
    holdings: listOf<Holding>(s?.holdings, (h) =>
      isSignedClaim(h?.claim) ? [{ claim: h.claim, returned: optional(h.returned), rejected: h.rejected, counter: optional(h.counter) }] : []),
    issued: listOf<Issued>(s?.issued, (i) =>
      isSignedClaim(i?.claim) ? [{ claim: i.claim, burned: optional(i.burned) }] : []),
    given: Array.isArray(s?.given) ? s.given.filter(isSignedClaim) : [],
  };
};

export const recordIssued = (ledger: Ledger, claim: SignedClaim): Ledger => {
  const issued = [...ledger.issued, { claim }];
  if (issued.length <= MAX_ISSUED) return { ...ledger, issued };
  const oldest = issued.find((i) => i.burned) ?? issued[0]!;
  return { ...ledger, issued: issued.filter((i) => i !== oldest) };
};

export type Receipt = 'added' | 'known' | 'full' | 'invalid' | 'returned';

export const burn = (ledger: Ledger, returned: SignedClaim): Ledger => ({
  ...ledger,
  issued: ledger.issued.map((i) => (isSame(returned)(i) && !i.burned ? { ...i, burned: returned } : i)),
});

export const receive = (ledger: Ledger, claim: SignedClaim, me: PeerId, from: PeerId, now: number): { ledger: Ledger; receipt: Receipt } => {
  const giver = claim.endorsements.at(-1)?.from ?? claim.terms.issuerPeerId;
  if (holderOf(claim) !== me || giver !== from || isExpired(claim, now) || !isAuthentic(claim)) return { ledger, receipt: 'invalid' };
  if (claim.terms.issuerPeerId === me) return { ledger: burn(ledger, claim), receipt: 'returned' };
  const held = ledger.holdings.find(isSame(claim));
  if (held && held.claim.endorsements.length >= claim.endorsements.length) return { ledger, receipt: 'known' };
  if (!held && ledger.holdings.length >= MAX_HOLDINGS) return { ledger, receipt: 'full' };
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
  ...ledger,
  holdings: ledger.holdings.map((h) => (isSame(claim)(h) ? { ...h, ...patch } : h)),
});

export const dropHolding = (ledger: Ledger, claim: SignedClaim): Ledger => ({
  ...ledger,
  holdings: ledger.holdings.filter((h) => !isSame(claim)(h)),
});

export type Appraisal = { ok: true; isRepeat: boolean } | { ok: false; reason: ClaimRejectReason; counter?: SignedClaim };
const refuse = (reason: ClaimRejectReason, counter?: SignedClaim): Appraisal => ({ ok: false, reason, ...(counter && { counter }) });

export const appraise = (ledger: Ledger, claim: SignedClaim, me: PeerId, from: PeerId, now: number): Appraisal => {
  if (claim.terms.issuerPeerId !== me) return refuse('invalid_chain');
  const last = claim.endorsements.at(-1);
  const isPresented = claim.terms.burnOnRedeem ? last?.to === me && last.from === from : holderOf(claim) === from;
  if (!isPresented || !isAuthentic(claim)) return refuse('invalid_chain');
  const entry = ledger.issued.find(isSame(claim));
  if (!entry) return refuse('unavailable');
  if (entry.burned) {
    const isRepeat = entry.burned.endorsements.at(-1)?.signature === last?.signature;
    return isRepeat ? { ok: true, isRepeat } : refuse('already_burned', entry.burned);
  }
  return isExpired(claim, now) ? refuse('expired') : { ok: true, isRepeat: false };
};
