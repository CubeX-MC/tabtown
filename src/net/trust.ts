import type { PeerId } from '../types/protocol';

/** 去中心化信任网络：本地拉黑 + 区块内共识折叠。 */

const ISOLATE_MIN_VOTES = 3;
const FLAG_MIN_VOTES = 2;
const MAX_BALLOT_TARGETS = 500;

export interface ConsensusResult {
  votes: number;
  eligible: number;
  /** 过半且 ≥2 票：显示“社区标记”，仅提示 */
  isFlagged: boolean;
  /** 过半且至少 3 个其他节点投票：自动折叠隔离 */
  isIsolated: boolean;
}

/**
 * @param voters  广播过 mute_signal 的其他节点
 * @param active  当前区块内的其他活跃节点（不含自己）
 * @param muted   被我拉黑的节点，其投票不计入
 */
export const evaluateConsensus = (
  target: PeerId,
  voters: ReadonlySet<PeerId>,
  active: readonly PeerId[],
  muted: ReadonlySet<PeerId>,
): ConsensusResult => {
  const others = active.filter((id) => id !== target && !muted.has(id));
  const otherVotes = others.filter((id) => voters.has(id)).length;
  const votes = otherVotes + (muted.has(target) ? 1 : 0);
  const eligible = others.length + 1; // 自己也是区块内一员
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
  const overridden = new Set<PeerId>(); // 用户手动解除过的共识折叠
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
      if (!ballots.has(target) && (!isMuted || ballots.size >= MAX_BALLOT_TARGETS)) return; // 防止海量伪造目标占满内存
      const set = ballots.get(target) ?? new Set<PeerId>();
      if (isMuted) set.add(voter);
      else set.delete(voter);
      if (set.size) ballots.set(target, set);
      else ballots.delete(target);
    },
    consensus,
    /** isOpposed：我订阅的名单反对此人。手动解除过的人不再受任何名单影响 */
    isHidden: (id: PeerId, active: readonly PeerId[], useConsensus: boolean, isOpposed = false) =>
      muted.has(id) || (!overridden.has(id) && (isOpposed || (useConsensus && consensus(id, active).isIsolated))),
  };
};

export type TrustNetwork = ReturnType<typeof createTrustNetwork>;
