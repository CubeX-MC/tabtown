import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  createHaulLease,
  evaluateHaulLease,
  HAUL_LEASE_TTL_MS,
  renewHaulLeaseOnReceipt,
} from '../packages/core/src/protocol/haulLease';

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

describe('P0-3 haul lease resilience wiring', () => {
  test('browser and daemon renew leases from local receipt time and sweep on a 500ms timer', () => {
    const town = read('src/app/townClient.ts');
    const daemon = read('packages/daemon/src/daemon.ts');
    expect(town).toContain('renewHaulLeaseOnReceipt');
    expect(town).toMatch(/setInterval\(\(\) => \{\s*sweepHauls\(\);/);
    expect(town).toContain('dropPeerHauls(link.peerId)');
    expect(town).toContain('id.endsWith(\':self\') && session.leaderId === actor.ownerPeerId');
    expect(town).toContain('if (verdict.renewOnly)');
    expect(daemon).toContain('renewHaulLeaseOnReceipt');
    expect(daemon).toContain('haulSweepTimer = setInterval(() => sweepDaemonHauls(), 500)');
    expect(daemon).toContain('dropPeerDaemonHauls(remotePeerId)');
    expect(daemon).toContain("case 'actor_leave'");
    expect(daemon).toContain('if (verdict.renewOnly)');
  });

  test('expired same-session pose resumes without moving coordinates; active pose may move', () => {
    const wireLease = createHaulLease('resume-haul', A, 500_000);
    const localNow = 10_000; // receiver clock is far behind sender clock
    const sessionLease = renewHaulLeaseOnReceipt(wireLease, localNow);
    const session = { leaderId: A, haulLease: sessionLease };
    expect(evaluateHaulLease({
      kind: 'haul_pose', sender: A, now: localNow + 10, session, lease: wireLease, announcedLeaderId: A,
    })).toEqual({ ok: true });
    expect(evaluateHaulLease({
      kind: 'haul_pose', sender: A, now: localNow + HAUL_LEASE_TTL_MS, session, lease: wireLease, announcedLeaderId: A,
    })).toEqual({ ok: true, renewOnly: true });
    // G after expiry attempts a start_haul takeover rather than a stale assist.
    expect(evaluateHaulLease({
      kind: 'start_haul', sender: B, now: localNow + HAUL_LEASE_TTL_MS, session, lease: createHaulLease('takeover', B, localNow),
    })).toEqual({ ok: true });
  });
});
