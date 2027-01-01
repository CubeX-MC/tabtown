import { describe, expect, test } from 'vitest';
import {
  createHaulLease,
  evaluateHaulLease,
  HAUL_LEASE_TTL_MS,
  isHaulLease,
  isHaulLeaseActive,
  refreshHaulLease,
  renewHaulLeaseOnReceipt,
} from '../packages/core/src/protocol/haulLease';
import { isLinkPayload } from '../packages/core/src/protocol/validator';
import type { HaulLease } from '../packages/core/src/protocol/types';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);
const NOW = 100_000;

const makeSession = () => {
  const lease = createHaulLease('haul-1', A, NOW);
  return { leaderId: A, haulLease: lease, lease };
};

describe('P1.3 haul lease shape & wire validation', () => {
  test('lease helper validates shape, activity and refresh', () => {
    const lease = createHaulLease('haul-1', A, NOW);
    expect(lease).toEqual({ sessionId: 'haul-1', leaderId: A, expiresAt: NOW + HAUL_LEASE_TTL_MS });
    expect(isHaulLease(lease)).toBe(true);
    expect(isHaulLeaseActive(lease, NOW)).toBe(true);
    expect(isHaulLeaseActive(lease, NOW + HAUL_LEASE_TTL_MS)).toBe(false);
    expect(isHaulLeaseActive(undefined, NOW)).toBe(false);
    expect(isHaulLease({ ...lease, expiresAt: Number.NaN })).toBe(false);
    expect(isHaulLease({ ...lease, leaderId: 'not-a-peer' })).toBe(false);
    expect(isHaulLease({ ...lease, sessionId: '' })).toBe(false);
    expect(refreshHaulLease(lease, NOW + 1_000)).toEqual({ ...lease, expiresAt: NOW + 1_000 + HAUL_LEASE_TTL_MS });
  });

  test('validator requires haulLease on every haul packet and rejects missing/forged/malformed ones', () => {
    const lease = createHaulLease('haul-1', A, NOW);
    expect(isLinkPayload({ type: 'start_haul', chunk: '0_0', artifactId: 'bench', haulLease: lease }, A)).toBe(true);
    // A start_haul lease must name the sender as leader.
    expect(isLinkPayload({ type: 'start_haul', chunk: '0_0', artifactId: 'bench', haulLease: { ...lease, leaderId: B } }, A)).toBe(false);
    expect(isLinkPayload({ type: 'start_haul', chunk: '0_0', artifactId: 'bench', haulLease: { ...lease, expiresAt: 'never' } }, A)).toBe(false);
    expect(isLinkPayload({
      type: 'haul_pose', artifactId: 'bench', leaderId: A, helperIds: [], x: 1, z: 2, rot: 0, strain01: 0.2, haulLease: lease,
    }, A)).toBe(true);
    // A pose whose lease names a different leader than the payload/sender is malformed.
    expect(isLinkPayload({
      type: 'haul_pose', artifactId: 'bench', leaderId: A, helperIds: [], x: 1, z: 2, rot: 0, strain01: 0.2,
      haulLease: { ...lease, leaderId: B },
    }, A)).toBe(false);
    expect(isLinkPayload({
      type: 'finish_haul', chunk: '0_0', artifactId: 'bench', x: 1, z: 2, rot: 0, haulLease: lease,
    }, A)).toBe(true);
    expect(isLinkPayload({
      type: 'finish_haul', chunk: '0_0', artifactId: 'bench', x: 1, z: 2, rot: 0, haulLease: { sessionId: 'x' },
    }, A)).toBe(false);
    // Clean break: packets without a lease are rejected on every haul action.
    expect(isLinkPayload({ type: 'start_haul', chunk: '0_0', artifactId: 'bench' }, A)).toBe(false);
    expect(isLinkPayload({ type: 'assist_haul', chunk: '0_0', artifactId: 'bench' }, A)).toBe(false);
    expect(isLinkPayload({ type: 'leave_haul', chunk: '0_0', artifactId: 'bench' }, A)).toBe(false);
    expect(isLinkPayload({ type: 'finish_haul', chunk: '0_0', artifactId: 'bench', x: 1, z: 2, rot: 0 }, A)).toBe(false);
    expect(isLinkPayload({
      type: 'haul_pose', artifactId: 'bench', leaderId: A, helperIds: [], x: 1, z: 2, rot: 0, strain01: 0.2,
    }, A)).toBe(false);
    expect(isLinkPayload({ type: 'assist_haul', chunk: '0_0', artifactId: 'bench', haulLease: lease }, A)).toBe(true);
    expect(isLinkPayload({ type: 'leave_haul', chunk: '0_0', artifactId: 'bench', haulLease: lease }, A)).toBe(true);
    expect(isLinkPayload({ type: 'assist_haul', chunk: '0_0', artifactId: 'bench', haulLease: { sessionId: 'x' } }, A)).toBe(false);
  });
});

describe('P1.3 lease authority for haul_pose / finish_haul / start_haul', () => {
  test('non-leader haul_pose and finish_haul are rejected even with a self-issued lease', () => {
    const { leaderId, haulLease } = makeSession();
    const session = { leaderId, haulLease };
    const ownLease = createHaulLease('haul-1', B, NOW);
    expect(evaluateHaulLease({
      kind: 'haul_pose', sender: B, now: NOW, session, lease: ownLease, announcedLeaderId: B,
    })).toEqual({ ok: false, reason: 'not_leader' });
    // Even without a lease, B cannot drive A's session.
    expect(evaluateHaulLease({
      kind: 'haul_pose', sender: B, now: NOW, session, announcedLeaderId: B,
    })).toEqual({ ok: false, reason: 'not_leader' });
    // finish_haul from a non-leader is ignored regardless of lease.
    expect(evaluateHaulLease({
      kind: 'finish_haul', sender: B, now: NOW, session, lease: ownLease,
    })).toEqual({ ok: false, reason: 'not_leader' });
    expect(evaluateHaulLease({ kind: 'finish_haul', sender: B, now: NOW, session })).toEqual({ ok: false, reason: 'not_leader' });
    // The current leader with an active lease is accepted.
    expect(evaluateHaulLease({
      kind: 'haul_pose', sender: A, now: NOW, session, lease: haulLease, announcedLeaderId: A,
    })).toEqual({ ok: true });
    expect(evaluateHaulLease({ kind: 'finish_haul', sender: A, now: NOW, session, lease: haulLease })).toEqual({ ok: true });
  });

  test('expired same-session leader pose resumes with renewOnly and finish stays acceptable', () => {
    const { leaderId, haulLease } = makeSession();
    const session = { leaderId, haulLease };
    const expiredAt = NOW + HAUL_LEASE_TTL_MS;
    expect(evaluateHaulLease({
      kind: 'haul_pose', sender: A, now: expiredAt, session, lease: haulLease, announcedLeaderId: A,
    })).toEqual({ ok: true, renewOnly: true });
    expect(evaluateHaulLease({ kind: 'finish_haul', sender: A, now: expiredAt, session, lease: haulLease })).toEqual({ ok: true });
    // Refresh from a valid in-window pose keeps leadership alive.
    const refreshed = refreshHaulLease(haulLease, NOW + 1_000);
    expect(evaluateHaulLease({
      kind: 'haul_pose', sender: A, now: NOW + 1_000, session: { leaderId, haulLease: refreshed }, lease: refreshed, announcedLeaderId: A,
    })).toEqual({ ok: true });
    expect(evaluateHaulLease({
      kind: 'finish_haul', sender: A, now: expiredAt - 1, session: { leaderId, haulLease: refreshed }, lease: refreshed,
    })).toEqual({ ok: true });
    // A lease bound to another session or leader is a mismatch.
    expect(evaluateHaulLease({
      kind: 'haul_pose', sender: A, now: NOW, session, lease: { ...haulLease, sessionId: 'other-session' }, announcedLeaderId: A,
    })).toEqual({ ok: false, reason: 'lease_mismatch' });
    expect(evaluateHaulLease({
      kind: 'haul_pose', sender: A, now: NOW, session, lease: { ...haulLease, leaderId: B }, announcedLeaderId: A,
    })).toEqual({ ok: false, reason: 'lease_mismatch' });
  });

  test('receiver-local receipt time governs expiry regardless of sender/receiver clock skew', () => {
    const senderLease = createHaulLease('skewed-haul', A, 1_000);
    // Sender clock is far behind the receiver; the wire expiresAt already looks ancient locally.
    const receivedAt = 1_000_000;
    const localLease = renewHaulLeaseOnReceipt(senderLease, receivedAt);
    expect(localLease.expiresAt).toBe(receivedAt + HAUL_LEASE_TTL_MS);
    const session = { leaderId: A, haulLease: localLease };
    expect(evaluateHaulLease({
      kind: 'haul_pose', sender: A, now: receivedAt + 100, session, lease: senderLease, announcedLeaderId: A,
    })).toEqual({ ok: true });
    // After the receiver-local TTL lapses, the same session/leader may resume (renewOnly),
    // and finish is accepted without needing an updated session.
    expect(evaluateHaulLease({
      kind: 'haul_pose', sender: A, now: receivedAt + HAUL_LEASE_TTL_MS + 1, session, lease: senderLease, announcedLeaderId: A,
    })).toEqual({ ok: true, renewOnly: true });
    expect(evaluateHaulLease({ kind: 'finish_haul', sender: A, now: receivedAt + HAUL_LEASE_TTL_MS + 1, session, lease: senderLease }))
      .toEqual({ ok: true });
    // A fresh receiver-local renewal restores active poses.
    const renewed = renewHaulLeaseOnReceipt(localLease, receivedAt + HAUL_LEASE_TTL_MS + 1);
    expect(evaluateHaulLease({
      kind: 'haul_pose', sender: A, now: receivedAt + HAUL_LEASE_TTL_MS + 2,
      session: { leaderId: A, haulLease: renewed }, lease: senderLease, announcedLeaderId: A,
    })).toEqual({ ok: true });
    // A valid leader finish is accepted even after the receiver swept the session.
    expect(evaluateHaulLease({
      kind: 'finish_haul', sender: A, now: receivedAt + HAUL_LEASE_TTL_MS + 2,
      session: null, lease: senderLease,
    })).toEqual({ ok: true });
    // ...but an unrelated peer cannot finish using the leader's lease.
    expect(evaluateHaulLease({
      kind: 'finish_haul', sender: B, now: receivedAt + HAUL_LEASE_TTL_MS + 2,
      session: null, lease: senderLease,
    })).toEqual({ ok: false, reason: 'not_leader' });
  });

  test('a new start_haul cannot overwrite an unexpired lease; takeover succeeds after expiry', () => {
    const { leaderId, haulLease } = makeSession();
    const session = { leaderId, haulLease };
    expect(evaluateHaulLease({
      kind: 'start_haul', sender: B, now: NOW + 100, session, lease: createHaulLease('b-haul', B, NOW + 100),
    })).toEqual({ ok: false, reason: 'lease_active' });
    expect(evaluateHaulLease({ kind: 'start_haul', sender: B, now: NOW + 100, session })).toEqual({ ok: false, reason: 'lease_active' });
    // After the lease expires a new leader can take over.
    expect(evaluateHaulLease({
      kind: 'start_haul', sender: B, now: NOW + HAUL_LEASE_TTL_MS, session, lease: createHaulLease('b-haul', B, NOW + HAUL_LEASE_TTL_MS),
    })).toEqual({ ok: true });
    // Fresh artifact without a session always accepts the first request.
    expect(evaluateHaulLease({ kind: 'start_haul', sender: A, now: NOW, session: null })).toEqual({ ok: true });
  });

  test('helpers may join a live session and leave; packets without a session are ignored', () => {
    const { leaderId, haulLease } = makeSession();
    const session = { leaderId, haulLease };
    expect(evaluateHaulLease({ kind: 'assist_haul', sender: C, now: NOW, session, lease: haulLease })).toEqual({ ok: true });
    expect(evaluateHaulLease({ kind: 'leave_haul', sender: C, now: NOW, session, lease: haulLease })).toEqual({ ok: true });
    expect(evaluateHaulLease({ kind: 'leave_haul', sender: A, now: NOW, session, lease: haulLease })).toEqual({ ok: true });
    // Missing/mismatched lease on helper packets is rejected as well.
    expect(evaluateHaulLease({ kind: 'assist_haul', sender: C, now: NOW, session })).toEqual({ ok: false, reason: 'lease_mismatch' });
    expect(evaluateHaulLease({ kind: 'leave_haul', sender: C, now: NOW, session })).toEqual({ ok: false, reason: 'lease_mismatch' });
    expect(evaluateHaulLease({ kind: 'haul_pose', sender: A, now: NOW, session: null })).toEqual({ ok: false, reason: 'no_session' });
    expect(evaluateHaulLease({ kind: 'finish_haul', sender: A, now: NOW, session: null })).toEqual({ ok: false, reason: 'no_session' });
  });

  test('clean break: lease-less sessions and lease-less packets are rejected on every action', () => {
    const { leaderId, haulLease } = makeSession();
    const session = { leaderId, haulLease };
    // Active lease exists → missing lease field is now rejected, even from the leader.
    expect(evaluateHaulLease({ kind: 'haul_pose', sender: A, now: NOW, session, announcedLeaderId: A }))
      .toEqual({ ok: false, reason: 'lease_mismatch' });
    expect(evaluateHaulLease({ kind: 'finish_haul', sender: A, now: NOW, session }))
      .toEqual({ ok: false, reason: 'lease_mismatch' });
    // A session without a lease is no longer accepted, even with a matching leader packet.
    const leaseLess = { leaderId: A } as unknown as { leaderId: string; haulLease: HaulLease };
    expect(evaluateHaulLease({ kind: 'haul_pose', sender: A, now: NOW, session: leaseLess, lease: haulLease, announcedLeaderId: A }))
      .toEqual({ ok: false, reason: 'lease_mismatch' });
    expect(evaluateHaulLease({ kind: 'finish_haul', sender: A, now: NOW, session: leaseLess, lease: haulLease }))
      .toEqual({ ok: false, reason: 'lease_mismatch' });
    expect(evaluateHaulLease({ kind: 'assist_haul', sender: B, now: NOW, session: leaseLess, lease: haulLease }))
      .toEqual({ ok: false, reason: 'lease_mismatch' });
    // Replayed old-session lease does not match the new session id.
    expect(evaluateHaulLease({
      kind: 'haul_pose', sender: A, now: NOW, session, lease: { ...haulLease, sessionId: 'older-session' }, announcedLeaderId: A,
    })).toEqual({ ok: false, reason: 'lease_mismatch' });
  });

  test('session sequence simulation: forged packets never move or finish the haul', () => {
    const lease = createHaulLease('haul-seq', A, NOW);
    let session: { leaderId: string; haulLease: HaulLease } | null = { leaderId: A, haulLease: lease };
    const accepted: HaulLease[] = [];
    const offer = (kind: Parameters<typeof evaluateHaulLease>[0]) => {
      const verdict = evaluateHaulLease(kind);
      if (verdict.ok && kind.lease && (kind.kind === 'haul_pose' || kind.kind === 'finish_haul')) accepted.push(kind.lease);
      if (verdict.ok && kind.kind === 'start_haul') {
        session = { leaderId: kind.sender, haulLease: kind.lease ?? createHaulLease('s', kind.sender, kind.now) };
      }
      if (verdict.ok && kind.kind === 'finish_haul') session = null;
      return verdict;
    };
    expect(offer({ kind: 'haul_pose', sender: B, now: NOW + 10, session, lease: createHaulLease('haul-seq', B, NOW + 10), announcedLeaderId: B })).toMatchObject({ ok: false });
    expect(offer({ kind: 'finish_haul', sender: B, now: NOW + 20, session, lease: createHaulLease('haul-seq', B, NOW + 20) })).toMatchObject({ ok: false });
    expect(offer({ kind: 'start_haul', sender: B, now: NOW + 30, session, lease: createHaulLease('b-take', B, NOW + 30) })).toMatchObject({ ok: false });
    // Real leader pose and finish within the lease window succeed.
    expect(offer({ kind: 'haul_pose', sender: A, now: NOW + 40, session, lease, announcedLeaderId: A })).toEqual({ ok: true });
    expect(offer({ kind: 'finish_haul', sender: A, now: NOW + 50, session, lease })).toEqual({ ok: true });
    expect(accepted).toHaveLength(2);
    expect(session).toBeNull();
  });
});
