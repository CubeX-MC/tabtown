import type { PeerId } from '../adapters/index.js';
import type { HaulLease } from './types.js';

/**
 * Haul lease (Phase P1.3): a short-lived, leader-owned lease bound to one haul session.
 * Only the current, unexpired leader may send `haul_pose` / `finish_haul`; a fresh
 * `start_haul` is rejected while a lease is still active. Pure TypeScript helper shared
 * by the validator, browser client and Daemon.
 */
export const HAUL_LEASE_TTL_MS = 5_000;
export const MAX_HAUL_LEASE_SESSION_ID = 96;

export const isHaulLease = (v: unknown): v is HaulLease => {
  const l = v as Partial<HaulLease> | null;
  return !!l && typeof l === 'object' &&
    typeof l.sessionId === 'string' && l.sessionId.length >= 1 && l.sessionId.length <= MAX_HAUL_LEASE_SESSION_ID &&
    typeof l.leaderId === 'string' && /^[0-9a-f]{64}$/.test(l.leaderId) &&
    typeof l.expiresAt === 'number' && Number.isFinite(l.expiresAt) && l.expiresAt > 0;
};

export const createHaulLease = (
  sessionId: string,
  leaderId: PeerId,
  now: number,
  ttlMs: number = HAUL_LEASE_TTL_MS,
): HaulLease => ({
  sessionId: sessionId.slice(0, MAX_HAUL_LEASE_SESSION_ID),
  leaderId,
  expiresAt: now + Math.max(1, ttlMs),
});

export const refreshHaulLease = (
  lease: HaulLease,
  now: number,
  ttlMs: number = HAUL_LEASE_TTL_MS,
): HaulLease => ({ ...lease, expiresAt: now + Math.max(1, ttlMs) });

/**
 * Receiver-side renewal: lease expiry is measured from the local receipt time,
 * never from the sender's wall clock. This makes hauling immune to clock skew.
 */
export const renewHaulLeaseOnReceipt = (
  lease: HaulLease,
  receivedAt: number,
  ttlMs: number = HAUL_LEASE_TTL_MS,
): HaulLease => ({ ...lease, expiresAt: receivedAt + Math.max(1, ttlMs) });

export const isHaulLeaseActive = (lease: HaulLease | undefined | null, now: number): boolean =>
  !!lease && isHaulLease(lease) && now < lease.expiresAt;

export type HaulLeaseAction = 'start_haul' | 'assist_haul' | 'leave_haul' | 'finish_haul' | 'haul_pose';

export interface HaulLeaseContext {
  kind: HaulLeaseAction;
  sender: PeerId;
  now: number;
  /** Receiver's current session for this artifact (absent when none started). */
  session?: { leaderId: PeerId; haulLease: HaulLease } | null;
  /** Lease carried by the incoming packet (required by the wire contract for every haul action). */
  lease?: HaulLease | null;
  /** For `haul_pose`: the leaderId announced in the payload. */
  announcedLeaderId?: PeerId;
}

export type HaulLeaseRejection =
  | 'no_session'
  | 'lease_active'
  | 'not_leader'
  | 'lease_expired'
  | 'lease_mismatch';

export type HaulLeaseVerdict =
  | { ok: true; renewOnly?: boolean }
  | { ok: false; reason: HaulLeaseRejection };

export const evaluateHaulLease = (input: HaulLeaseContext): HaulLeaseVerdict => {
  const session = input.session ?? null;
  const lease = input.lease ?? null;

  if (input.kind === 'start_haul') {
    // A new haul request must not overwrite an unexpired lease; takeover waits for expiry.
    if (session && isHaulLease(session.haulLease) && isHaulLeaseActive(session.haulLease, input.now)) {
      return { ok: false, reason: 'lease_active' };
    }
    return { ok: true };
  }
  if (!session) {
    // Another peer's session may already have expired and been cleaned up locally.
    // A valid leader's finish is still accepted so the artifact never gets stuck in limbo.
    if (input.kind === 'finish_haul') {
      if (!lease || !isHaulLease(lease)) return { ok: false, reason: 'no_session' };
      if (lease.leaderId !== input.sender) return { ok: false, reason: 'not_leader' };
      return { ok: true };
    }
    return { ok: false, reason: 'no_session' };
  }
  if (input.kind === 'haul_pose' && (input.announcedLeaderId !== input.sender || session.leaderId !== input.sender)) {
    return { ok: false, reason: 'not_leader' };
  }
  if (input.kind === 'finish_haul' && session.leaderId !== input.sender) {
    return { ok: false, reason: 'not_leader' };
  }
  const sessionLease = session.haulLease;
  // P5 clean break: every haul session owns a lease and every haul packet must carry the
  // matching lease. Missing/malformed leases and lease-less sessions are rejected outright.
  if (!sessionLease || !isHaulLease(sessionLease)) return { ok: false, reason: 'lease_mismatch' };
  if (!lease || !isHaulLease(lease)) return { ok: false, reason: 'lease_mismatch' };
  if (lease.leaderId !== session.leaderId || lease.sessionId !== sessionLease.sessionId) {
    return { ok: false, reason: 'lease_mismatch' };
  }
  const sessionActive = isHaulLeaseActive(sessionLease, input.now);

  if (input.kind === 'haul_pose') {
    // Same sessionId + leader may resume after a short stall. The resuming pose only
    // renews the receiver-local lease; another in-lease pose is needed before moving.
    if (!sessionActive) return { ok: true, renewOnly: true };
    return { ok: true };
  }

  if (input.kind === 'finish_haul') {
    // Finishing is idempotent and safe even after the lease lapsed or was swept locally.
    return { ok: true };
  }

  if (input.kind === 'assist_haul') {
    // Helpers may join any leased session; the matching lease is already verified above.
    return { ok: true };
  }

  // leave_haul: the leader may end the session; helpers may always drop themselves.
  return { ok: true };
};
