/**
 * Zero-server Commit-Reveal protocol for secret ballots (zero DOM, WebCrypto SHA-256).
 *
 * Commitment format:
 *   commitHash = sha256Hex("tabtown:commit:v1|" + topicId + "|" + masterId + "|" + choice + "|" + salt)
 */
import type { PeerId } from '../adapters/index.js';
import { isPeerId } from './agentCard.js';
import type { PowStamp } from './pow.js';

export type BallotPhase = 'open_commit' | 'open_reveal' | 'tallied';

export interface BallotPoll {
  pollId: string;
  question: string;
  options: string[];
  creatorMasterId: PeerId;
  createdAt: number;
  commitDeadline: number;
  revealDeadline: number;
  pow?: PowStamp;
}

export interface BallotCommit {
  pollId: string;
  masterId: PeerId;
  commitHash: string;
  ts: number;
  pow?: PowStamp;
}

export interface BallotReveal {
  pollId: string;
  masterId: PeerId;
  choice: number;
  salt: string;
  ts: number;
}

export interface BallotTally {
  pollId: string;
  phase: BallotPhase;
  sealedCount: number;
  revealedCount: number;
  rejectedCount: number;
  counts: number[];
  winners: number[];
}

const HEX_64_RE = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();

const bytesToHex = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i]!.toString(16).padStart(2, '0');
  return out;
};

/** Compute lowercase hex SHA-256 digest via WebCrypto (`globalThis.crypto.subtle`). */
export const sha256HexWebCrypto = async (input: string): Promise<string> => {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto subtle SHA-256 unavailable');
  const digest = await subtle.digest('SHA-256', encoder.encode(input));
  return bytesToHex(digest);
};

/** Generate cryptographically random hex salt. */
export const generateSaltHex = (byteLength = 16): string => {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
};

/** Exact deterministic commitment digest for TabTown secret ballots. */
export const computeCommitHash = (
  topicId: string,
  masterId: PeerId,
  choice: number | string,
  salt: string,
): Promise<string> => sha256HexWebCrypto(`tabtown:commit:v1|${topicId}|${masterId}|${choice}|${salt}`);

export const BALLOT_CLOCK_GRACE_MS = 15_000;

export const canAcceptBallotCommit = (
  poll: Pick<BallotPoll, 'commitDeadline'> | undefined,
  commit: Pick<BallotCommit, 'ts'>,
  existing: Pick<BallotCommit, 'ts'> | undefined,
  now = Date.now(),
): boolean => {
  if (!poll) return false;
  const cutoff = poll.commitDeadline + BALLOT_CLOCK_GRACE_MS;
  if (now > cutoff || commit.ts > cutoff) return false;
  // Earliest commit wins so voters cannot overwrite their sealed choice late.
  if (existing && existing.ts <= commit.ts) return false;
  return true;
};

export const canAcceptBallotReveal = (
  poll: Pick<BallotPoll, 'commitDeadline' | 'revealDeadline'> | undefined,
  reveal: Pick<BallotReveal, 'ts'>,
  now = Date.now(),
): boolean => {
  if (!poll) return false;
  const openAt = poll.commitDeadline - BALLOT_CLOCK_GRACE_MS;
  const closeAt = poll.revealDeadline + BALLOT_CLOCK_GRACE_MS;
  return now >= openAt && now <= closeAt && reveal.ts <= closeAt;
};

export const ballotPhaseAt = (
  poll: Pick<BallotPoll, 'commitDeadline' | 'revealDeadline'>,
  now = Date.now(),
): BallotPhase => {
  if (now < poll.commitDeadline) return 'open_commit';
  if (now < poll.revealDeadline) return 'open_reveal';
  return 'tallied';
};

export const isBallotPollShape = (v: unknown): v is BallotPoll => {
  if (!v || typeof v !== 'object') return false;
  const p = v as Partial<BallotPoll>;
  return (
    typeof p.pollId === 'string' &&
    p.pollId.length >= 1 &&
    p.pollId.length <= 64 &&
    typeof p.question === 'string' &&
    p.question.trim().length >= 1 &&
    p.question.length <= 120 &&
    Array.isArray(p.options) &&
    p.options.length >= 2 &&
    p.options.length <= 5 &&
    p.options.every((o) => typeof o === 'string' && o.trim().length >= 1 && o.length <= 48) &&
    isPeerId(p.creatorMasterId) &&
    Number.isSafeInteger(p.createdAt) &&
    Number.isSafeInteger(p.commitDeadline) &&
    Number.isSafeInteger(p.revealDeadline) &&
    (p.revealDeadline as number) > (p.commitDeadline as number)
  );
};

export const isBallotCommitShape = (v: unknown): v is BallotCommit => {
  if (!v || typeof v !== 'object') return false;
  const c = v as Partial<BallotCommit>;
  return (
    typeof c.pollId === 'string' &&
    c.pollId.length >= 1 &&
    c.pollId.length <= 64 &&
    isPeerId(c.masterId) &&
    typeof c.commitHash === 'string' &&
    HEX_64_RE.test(c.commitHash) &&
    Number.isSafeInteger(c.ts)
  );
};

export const isBallotRevealShape = (v: unknown): v is BallotReveal => {
  if (!v || typeof v !== 'object') return false;
  const r = v as Partial<BallotReveal>;
  return (
    typeof r.pollId === 'string' &&
    r.pollId.length >= 1 &&
    r.pollId.length <= 64 &&
    isPeerId(r.masterId) &&
    Number.isInteger(r.choice) &&
    (r.choice as number) >= 0 &&
    (r.choice as number) < 5 &&
    typeof r.salt === 'string' &&
    r.salt.length >= 8 &&
    r.salt.length <= 128 &&
    Number.isSafeInteger(r.ts)
  );
};

/** Independently verify a reveal against the voter's sealed commitment hash. */
export const verifyBallotReveal = async (
  commit: Pick<BallotCommit, 'pollId' | 'masterId' | 'commitHash'>,
  reveal: Pick<BallotReveal, 'pollId' | 'masterId' | 'choice' | 'salt'>,
): Promise<boolean> => {
  if (commit.pollId !== reveal.pollId || commit.masterId !== reveal.masterId) return false;
  const expected = await computeCommitHash(commit.pollId, commit.masterId, reveal.choice, reveal.salt);
  return expected === commit.commitHash;
};

/**
 * Deterministically tally a secret ballot across any set of peers.
 * Deduplicates commits/reveals by `masterId` (earliest valid commit wins) and rejects tampered reveals.
 */
export const tallyBallot = async (
  poll: BallotPoll,
  commits: readonly BallotCommit[],
  reveals: readonly BallotReveal[],
  now = Date.now(),
): Promise<BallotTally> => {
  const phase = ballotPhaseAt(poll, now);
  const byVoterCommit = new Map<PeerId, BallotCommit>();
  for (const c of [...commits].sort((a, b) => a.ts - b.ts || a.masterId.localeCompare(b.masterId))) {
    if (c.pollId !== poll.pollId || byVoterCommit.has(c.masterId)) continue;
    byVoterCommit.set(c.masterId, c);
  }

  const byVoterReveal = new Map<PeerId, BallotReveal>();
  for (const r of [...reveals].sort((a, b) => a.ts - b.ts || a.masterId.localeCompare(b.masterId))) {
    if (r.pollId !== poll.pollId || byVoterReveal.has(r.masterId)) continue;
    byVoterReveal.set(r.masterId, r);
  }

  const counts = poll.options.map(() => 0);
  let revealedCount = 0;
  let rejectedCount = 0;

  // Always verify reveals deterministically when provided (during reveal or tallied phase).
  if (phase !== 'open_commit') {
    for (const [masterId, commit] of byVoterCommit.entries()) {
      const reveal = byVoterReveal.get(masterId);
      if (!reveal) continue;
      if (reveal.choice < 0 || reveal.choice >= poll.options.length) {
        rejectedCount += 1;
        continue;
      }
      const ok = await verifyBallotReveal(commit, reveal);
      if (ok) {
        counts[reveal.choice]! += 1;
        revealedCount += 1;
      } else {
        rejectedCount += 1;
      }
    }
  }

  const maxCount = Math.max(0, ...counts);
  const winners = maxCount > 0
    ? counts.map((v, i) => (v === maxCount ? i : -1)).filter((i) => i >= 0)
    : [];

  return {
    pollId: poll.pollId,
    phase,
    sealedCount: byVoterCommit.size,
    revealedCount,
    rejectedCount,
    counts,
    winners,
  };
};
