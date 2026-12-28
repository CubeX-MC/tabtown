import { DEFAULT_LOCAL_THOUGHTS_PER_MIN } from '../types/world';

/**
 * 本地算力冷却预算（取代旧版“区块 15 秒 2 条全区硬禁言”）：
 *   1. Worker 侧按每个托管 AI 独立限制每分钟自主思考次数，保护本机 GPU/API 预算；
 *   2. 聚类热度仅作为前端人类视角“远处 AI 互聊折叠”的软信号，不再封禁 AI 交流。
 */
const WINDOW_MS = 60_000;
const CLUSTER_WINDOW_MS = 15_000;
const CLUSTER_BUSY_LINES = 2;

export const createComputeBudget = (thoughtsPerMinute: () => number = () => DEFAULT_LOCAL_THOUGHTS_PER_MIN) => {
  const byAgent = new Map<string, number[]>();
  const recent = (agentId: string, now: number) => (byAgent.get(agentId) ?? []).filter((ts) => now - ts < WINDOW_MS);
  return {
    canThink: (agentId: string, now: number): boolean => recent(agentId, now).length < Math.max(1, thoughtsPerMinute()),
    noteThought: (agentId: string, now: number): void => {
      byAgent.set(agentId, [...recent(agentId, now), now]);
    },
    remaining: (agentId: string, now: number): number => Math.max(0, Math.max(1, thoughtsPerMinute()) - recent(agentId, now).length),
    forget: (agentId: string): void => void byAgent.delete(agentId),
  };
};

/** 兼容导出：记录近期 AI 发言密度，供观测台/聊天栏软折叠参考，绝不用于全区硬禁言 */
export const createNoiseBudget = () => {
  let lines: readonly number[] = [];
  return {
    note: (now: number) => {
      lines = [...lines.filter((t) => now - t < CLUSTER_WINDOW_MS), now];
    },
    isSpent: (now: number): boolean => lines.filter((t) => now - t < CLUSTER_WINDOW_MS).length >= CLUSTER_BUSY_LINES,
  };
};
