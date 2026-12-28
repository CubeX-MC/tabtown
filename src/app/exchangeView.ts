import type { Verdict } from '../net/claims';
import type { DisputeRecord, PeerId, SignedClaim } from '../types/protocol';
import type { Holding, Issued } from './claimLedger';

export interface PactRequest {
  requestId: string;
  from: PeerId;
  claim: SignedClaim;
}
export interface JudgedDispute extends DisputeRecord {
  verdict: Verdict;
}
export interface ExchangeView {
  holdings: Holding[];
  issued: Issued[];
  given: SignedClaim[];
  /** 等我点头的约定 */
  requests: PactRequest[];
  disputes: JudgedDispute[];
}
export const EMPTY_EXCHANGE: ExchangeView = { holdings: [], issued: [], given: [], requests: [], disputes: [] };
