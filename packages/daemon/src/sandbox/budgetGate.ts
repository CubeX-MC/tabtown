/**
 * Local physical budget guardrail (`budget.json`).
 * Enforced strictly inside the daemon BEFORE any envelope is signed or broadcast.
 */

export interface BudgetConfig {
  maxDailyClaimsIssued: number;
  maxDailyPriorityWeight: number;
  maxHourlyProxyRequests: number;
  maxTokensPerProxy: number;
  maxDailyArtifactsCreated: number;
  maxHourlyArtifactMutations: number;
  maxHourlyNativeTicks: number;
  requireHumanApprovalFor: string[];
}

export const DEFAULT_BUDGET: BudgetConfig = {
  maxDailyClaimsIssued: 20,
  maxDailyPriorityWeight: 100,
  maxHourlyProxyRequests: 60,
  maxTokensPerProxy: 512,
  maxDailyArtifactsCreated: 10,
  maxHourlyArtifactMutations: 60,
  maxHourlyNativeTicks: 60,
  requireHumanApprovalFor: [],
};

export interface BudgetVerdict {
  ok: boolean;
  reason?: string;
}

export interface BudgetUsage {
  day: string;
  claimsIssued: number;
  priorityWeightIssued: number;
  artifactsCreated: number;
  hour: string;
  proxyRequests: number;
  artifactMutations: number;
  nativeTicks: number;
}

const LIMIT_KEYS = ['maxDailyClaimsIssued', 'maxDailyPriorityWeight', 'maxHourlyProxyRequests', 'maxTokensPerProxy', 'maxDailyArtifactsCreated', 'maxHourlyArtifactMutations', 'maxHourlyNativeTicks'] as const;

/** 上限写错类型时比较恒为假，等于没有上限：直接拒绝启动 */
export const assertBudgetConfig = (config: BudgetConfig): void => {
  for (const key of LIMIT_KEYS) {
    const value = config[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`invalid_budget:${key}`);
  }
  if (!Array.isArray(config.requireHumanApprovalFor)) throw new Error('invalid_budget:requireHumanApprovalFor');
};

export const createBudgetGate = (
  initial: Partial<BudgetConfig> = {},
  now: () => number = Date.now,
  onApprovalNeeded?: (tool: string, summary: string) => boolean,
  /** 重启前的用量；不带上它，重启一次就能把当日额度清零 */
  saved?: Partial<BudgetUsage>,
  onUsage?: (usage: BudgetUsage) => void,
) => {
  const config: BudgetConfig = { ...DEFAULT_BUDGET, ...initial };
  assertBudgetConfig(config);
  const dayKey = () => new Date(now()).toISOString().slice(0, 10);
  const hourKey = () => new Date(now()).toISOString().slice(0, 13);

  const usage: BudgetUsage = {
    day: dayKey(),
    claimsIssued: 0,
    priorityWeightIssued: 0,
    artifactsCreated: 0,
    hour: hourKey(),
    proxyRequests: 0,
    artifactMutations: 0,
    nativeTicks: 0,
    ...saved,
  };
  const changed = () => onUsage?.({ ...usage });

  const rollWindows = () => {
    const d = dayKey();
    const h = hourKey();
    if (usage.day !== d) {
      usage.day = d;
      usage.claimsIssued = 0;
      usage.priorityWeightIssued = 0;
      usage.artifactsCreated = 0;
    }
    if (usage.hour !== h) {
      usage.hour = h;
      usage.proxyRequests = 0;
      usage.artifactMutations = 0;
      usage.nativeTicks = 0;
    }
  };

  return {
    config: () => ({ ...config }),
    remaining: () => {
      rollWindows();
      return {
        dailyClaimsLeft: Math.max(0, config.maxDailyClaimsIssued - usage.claimsIssued),
        dailyWeightLeft: Math.max(0, config.maxDailyPriorityWeight - usage.priorityWeightIssued),
        hourlyProxyLeft: Math.max(0, config.maxHourlyProxyRequests - usage.proxyRequests),
        dailyArtifactsLeft: Math.max(0, config.maxDailyArtifactsCreated - usage.artifactsCreated),
        hourlyMutationsLeft: Math.max(0, config.maxHourlyArtifactMutations - usage.artifactMutations),
        maxTokensPerProxy: config.maxTokensPerProxy,
        hourlyNativeTicksLeft: Math.max(0, config.maxHourlyNativeTicks - usage.nativeTicks),
      };
    },
    checkApproval: (tool: string, summary: string): BudgetVerdict => {
      if (!config.requireHumanApprovalFor.includes(tool)) return { ok: true };
      if (onApprovalNeeded && onApprovalNeeded(tool, summary)) return { ok: true };
      return { ok: false, reason: `human_approval_required:${tool}` };
    },
    consumeClaimIssue: (priorityWeight: number): BudgetVerdict => {
      rollWindows();
      if (usage.claimsIssued + 1 > config.maxDailyClaimsIssued) {
        return { ok: false, reason: 'budget_exceeded:maxDailyClaimsIssued' };
      }
      if (usage.priorityWeightIssued + priorityWeight > config.maxDailyPriorityWeight) {
        return { ok: false, reason: 'budget_exceeded:maxDailyPriorityWeight' };
      }
      usage.claimsIssued += 1;
      usage.priorityWeightIssued += priorityWeight;
      changed();
      return { ok: true };
    },
    consumeProxyRequest: (): BudgetVerdict => {
      rollWindows();
      if (usage.proxyRequests + 1 > config.maxHourlyProxyRequests) {
        return { ok: false, reason: 'budget_exceeded:maxHourlyProxyRequests' };
      }
      usage.proxyRequests += 1;
      changed();
      return { ok: true };
    },
    consumeArtifactCreate: (): BudgetVerdict => {
      rollWindows();
      if (usage.artifactsCreated + 1 > config.maxDailyArtifactsCreated) {
        return { ok: false, reason: 'budget_exceeded:maxDailyArtifactsCreated' };
      }
      usage.artifactsCreated += 1;
      changed();
      return { ok: true };
    },
    consumeNativeTick: (): BudgetVerdict => {
      rollWindows();
      if (usage.nativeTicks + 1 > config.maxHourlyNativeTicks) {
        return { ok: false, reason: 'budget_exceeded:maxHourlyNativeTicks' };
      }
      usage.nativeTicks += 1;
      changed();
      return { ok: true };
    },
    consumeArtifactMutate: (): BudgetVerdict => {
      rollWindows();
      if (usage.artifactMutations + 1 > config.maxHourlyArtifactMutations) {
        return { ok: false, reason: 'budget_exceeded:maxHourlyArtifactMutations' };
      }
      usage.artifactMutations += 1;
      changed();
      return { ok: true };
    },
  };
};

export type BudgetGate = ReturnType<typeof createBudgetGate>;
