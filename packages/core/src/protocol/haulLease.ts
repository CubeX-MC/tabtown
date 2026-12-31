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

export const isHaulLeaseActive = (lease: HaulLease | undefined | null, now: number): boolean =>
  !!lease && isHaulLease(lease) && now < lease.expiresAt;

export type HaulLeaseAction = 'start_haul' | 'assist_haul' | 'leave_haul' | 'finish_haul' | 'haul_pose';

export interface HaulLeaseContext {
  kind: HaulLeaseAction;
  sender: PeerId;
  now: number;
  /** Receiver's current session for this artifact (absent when none started). */
  session?: { leaderId: PeerId; haulLease?: HaulLease } | null;
  /** Lease carried by the incoming packet, when present. */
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

export type HaulLeaseVerdict = { ok: true } | { ok: false; reason: HaulLeaseRejection };

export const evaluateHaulLease = (input: HaulLeaseContext): HaulLeaseVerdict => {
  const session = input.session ?? null;
  const sessionLease = session?.haulLease;
  const sessionActive = !!session && isHaulLeaseActive(sessionLease, input.now);
  // Old sessions created before leases existed carry no lease at all; only those may omit it.
  const legacySession = !!session && !sessionLease;
  const lease = input.lease ?? undefined;
  if (lease !== undefined && !isHaulLease(lease)) return { ok: false, reason: 'lease_mismatch' };

  if (input.kind === 'start_haul') {
    // A new haul request must not overwrite an unexpired lease; takeover waits for expiry.
    if (session && sessionActive) return { ok: false, reason: 'lease_active' };
    return { ok: true };
  }
  if (!session) return { ok: false, reason: 'no_session' };

  const leaseCompatible = !lease || (
    lease.leaderId === session.leaderId &&
    (!sessionLease || lease.sessionId === sessionLease.sessionId)
  );
  // Anti-downgrade: once a session owns a lease, haul_pose / finish_haul MUST carry it.
  // Packets that omit `haulLease` are rejected (legacy lease-less sessions stay compatible).
  const leasePresentAndMatches = lease
    ? lease.leaderId === session.leaderId && (!sessionLease || lease.sessionId === sessionLease.sessionId)
    : !sessionLease;

  if (input.kind === 'haul_pose') {
    if (input.announcedLeaderId !== input.sender || session.leaderId !== input.sender) {
      return { ok: false, reason: 'not_leader' };
    }
    if (!leasePresentAndMatches) return { ok: false, reason: 'lease_mismatch' };
    if (!sessionActive && !legacySession) return { ok: false, reason: 'lease_expired' };
    if (lease && input.now >= lease.expiresAt) return { ok: false, reason: 'lease_expired' };
    return { ok: true };
  }

  if (input.kind === 'finish_haul') {
    if (session.leaderId !== input.sender) return { ok: false, reason: 'not_leader' };
    if (!leasePresentAndMatches) return { ok: false, reason: 'lease_mismatch' };
    if (!sessionActive && !legacySession) return { ok: false, reason: 'lease_expired' };
    if (lease && input.now >= lease.expiresAt) return { ok: false, reason: 'lease_expired' };
    return { ok: true };
  }

  if (input.kind === 'assist_haul') {
    // Helpers may join any live session; only the leader's own packets are lease-gated.
    return { ok: true };
  }

  // leave_haul: the leader may end the session; helpers may always drop themselves.
  if (session.leaderId === input.sender) {
    // Leave stays backward compatible for legacy leaders, but a present lease must still match.
    if (!leaseCompatible) return { ok: false, reason: 'lease_mismatch' };
    return { ok: true };
  }
  return { ok: true };
};
