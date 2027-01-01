/**
 * P1-7：2.5D 目标评分的纯函数。
 * - 每个候选按「距离 ÷ 半径」归一化评分，半径大的物件不会再被小物件或 4m 地标压住；
 * - 当前高亮目标享有 0.3m 滞回（等效距离减 0.3m），不会在边界来回跳；
 * - 也可以按评分顺序列出全部够得着的候选，供 Tab 键切换。
 */
export const REACH_HYSTERESIS_M = 0.3;

export interface ReachCandidate<K extends string = string> {
  key: K;
  id: string | null;
  distance: number;
  radius: number;
  /** 分数完全相同时的次序（越小越优先）。 */
  priority?: number;
}

export interface CurrentReachTarget<K extends string = string> {
  key: K;
  id: string | null;
}

export const normalizedReachScore = (distance: number, radius: number): number =>
  distance / Math.max(0.05, radius);

export const sameReachTarget = <K extends string>(a: CurrentReachTarget<K> | null | undefined, b: CurrentReachTarget<K>): boolean =>
  !!a && a.key === b.key && (a.id ?? null) === (b.id ?? null);

const isCurrent = <K extends string>(candidate: ReachCandidate<K>, current: CurrentReachTarget<K> | null | undefined): boolean =>
  sameReachTarget(current, candidate);

/** 候选是否够得着（当前目标多给 0.3m 滞回）。 */
export const isReachCandidateEligible = <K extends string>(
  candidate: ReachCandidate<K>,
  current?: CurrentReachTarget<K> | null,
  hysteresisM = REACH_HYSTERESIS_M,
): boolean => candidate.distance <= candidate.radius + (isCurrent(candidate, current) ? hysteresisM : 0);

/** 带滞回的归一化评分：当前目标等效距离减 0.3m。 */
export const candidateReachScore = <K extends string>(
  candidate: ReachCandidate<K>,
  current?: CurrentReachTarget<K> | null,
  hysteresisM = REACH_HYSTERESIS_M,
): number => {
  const effective = isCurrent(candidate, current) ? Math.max(0, candidate.distance - Math.max(0, hysteresisM)) : candidate.distance;
  return normalizedReachScore(effective, candidate.radius);
};

/** 全部够得着的候选，按归一化评分从近到远（同分时按 priority、原次序）。 */
export const rankReachCandidates = <K extends string>(
  candidates: readonly ReachCandidate<K>[],
  current?: CurrentReachTarget<K> | null,
  hysteresisM = REACH_HYSTERESIS_M,
): ReachCandidate<K>[] =>
  candidates
    .filter((c) => isReachCandidateEligible(c, current, hysteresisM))
    .map((c, index) => ({ c, index, score: normalizedReachScore(c.distance, c.radius) }))
    .sort((a, b) => a.score - b.score || (a.c.priority ?? 0) - (b.c.priority ?? 0) || a.index - b.index)
    .map((x) => x.c);

/** 选出一个目标：归一化评分最小；当前目标享 0.3m 滞回。 */
export const pickReachCandidate = <K extends string>(
  candidates: readonly ReachCandidate<K>[],
  current?: CurrentReachTarget<K> | null,
  hysteresisM = REACH_HYSTERESIS_M,
): ReachCandidate<K> | null => {
  let best: { c: ReachCandidate<K>; score: number; priority: number; index: number } | null = null;
  for (let index = 0; index < candidates.length; index += 1) {
    const c = candidates[index]!;
    if (!isReachCandidateEligible(c, current, hysteresisM)) continue;
    const score = candidateReachScore(c, current, hysteresisM);
    const priority = c.priority ?? 0;
    if (
      !best
      || score < best.score - 1e-9
      || (Math.abs(score - best.score) <= 1e-9 && (priority < best.priority || (priority === best.priority && index < best.index)))
    ) {
      best = { c, score, priority, index };
    }
  }
  return best?.c ?? null;
};

/**
 * 目标切换：按未加权的归一化评分排序，返回当前目标之后的下一个（循环）。
 * 没有当前目标时返回评分最高的一个。
 */
export const nextReachCandidate = <K extends string>(
  candidates: readonly ReachCandidate<K>[],
  current?: CurrentReachTarget<K> | null,
  hysteresisM = REACH_HYSTERESIS_M,
): ReachCandidate<K> | null => {
  const ranked = rankReachCandidates(candidates, current, hysteresisM);
  if (ranked.length === 0) return null;
  const idx = ranked.findIndex((c) => isCurrent(c, current));
  return ranked[(idx + 1 + ranked.length) % ranked.length] ?? null;
};
