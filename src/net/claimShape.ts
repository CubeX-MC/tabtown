/** Re-export shim: authoritative claim shape validation lives in `tabtown-core`. */
export {
  CLAIM_KINDS,
  isDisputeRecord,
  isSignedClaim,
  MAX_CLAIM_BLOCKS,
  MAX_CLAIM_TEXT,
  MAX_DISPUTE_NOTE,
  MAX_ENDORSEMENTS,
  REJECT_REASONS,
} from '../../packages/core/src/protocol/claims';
