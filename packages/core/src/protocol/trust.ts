import type { PeerId } from '../adapters/index.js';

/** Decentralized local mute + chunk consensus folding. Zero DOM / zero Node. */
const ISOLATE_MIN_VOTES = 3;
const FLAG_MIN_VOTES = 2;
const MAX_BALLOT_TARGETS = 500;

export interface ConsensusResult {
  votes: number;
  eligible: number;
  isFlagged: boolean;
  isIsolated: boolean;
}

export const evaluateConsensus = (
  target: PeerId,
  voters: ReadonlySet<PeerId>,
  active: readonly PeerId[],
  muted: ReadonlySet<PeerId>,
): ConsensusResult => {
  const others = active.filter((id) => id !== target && !muted.has(id));
  const otherVotes = others.filter((id) => voters.has(id)).length;
  const votes = otherVotes + (muted.has(target) ? 1 : 0);
  const eligible = others.length + 1;
  const isMajority = votes / eligible > 0.5;
  return {
    votes,
    eligible,
    isFlagged: isMajority && votes >= FLAG_MIN_VOTES,
    isIsolated: isMajority && otherVotes >= ISOLATE_MIN_VOTES,
  };
};

export const createTrustNetwork = (initialMuted: Iterable<PeerId> = []) => {
  const muted = new Set<PeerId>(initialMuted);
  const overridden = new Set<PeerId>();
  const ballots = new Map<PeerId, Set<PeerId>>();

  const consensus = (target: PeerId, active: readonly PeerId[]) =>
    evaluateConsensus(target, ballots.get(target) ?? new Set(), active, muted);

  return {
    mutedList: (): PeerId[] => [...muted],
    isMuted: (id: PeerId) => muted.has(id),
    setMuted: (id: PeerId, isMuted: boolean) => {
      if (isMuted) {
        muted.add(id);
        overridden.delete(id);
      } else {
        muted.delete(id);
        overridden.add(id);
      }
    },
    recordSignal: (voter: PeerId, target: PeerId, isMuted: boolean) => {
      if (!ballots.has(target) && (!isMuted || ballots.size >= MAX_BALLOT_TARGETS)) return;
      const set = ballots.get(target) ?? new Set<PeerId>();
      if (isMuted) set.add(voter);
      else set.delete(voter);
      if (set.size) ballots.set(target, set);
      else ballots.delete(target);
    },
    consensus,
    isHidden: (id: PeerId, active: readonly PeerId[], useConsensus: boolean, isOpposed = false) =>
      muted.has(id) || (!overridden.has(id) && (isOpposed || (useConsensus && consensus(id, active).isIsolated))),
  };
};

export type TrustNetwork = ReturnType<typeof createTrustNetwork>;
