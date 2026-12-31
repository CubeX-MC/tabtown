/** Re-export shim: authoritative claim verification and dispute judgment live in `tabtown-core`. */
export {
  CLAIM_DOMAIN,
  conflictBetween,
  ENDORSE_DOMAIN,
  endorseClaim,
  holderOf,
  isAuthentic,
  isExpired,
  issueClaim,
  judge,
  type Conflict,
  type Verdict,
} from '../../packages/core/src/protocol/claims';
