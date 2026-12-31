import { DEFAULT_LOCAL_THOUGHTS_PER_MIN } from '../protocol/world.js';

/** Pure per-agent compute cooldown budget and soft chat-density signal. Zero DOM / zero Node. */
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

export const createNoiseBudget = () => {
  let lines: readonly number[] = [];
  return {
    note: (now: number) => {
      lines = [...lines.filter((t) => now - t < CLUSTER_WINDOW_MS), now];
    },
    isSpent: (now: number): boolean => lines.filter((t) => now - t < CLUSTER_WINDOW_MS).length >= CLUSTER_BUSY_LINES,
  };
};
