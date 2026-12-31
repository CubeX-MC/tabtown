import type { PeerId } from '../adapters/index.js';
import type { SchedulerMode, TrustListEntry } from './types.js';

/** Subjective inference scheduling policy shared by browser and daemon. Zero DOM / zero Node. */
export type ServeMode = 'mutual' | 'claims' | 'fifo' | 'trusted';
export const SERVE_MODES: readonly ServeMode[] = ['mutual', 'claims', 'fifo', 'trusted'];
export const SCHEDULER_MODES: readonly SchedulerMode[] = ['fifo', 'whitelist', 'claim_priority', 'pool_delegate'];
export const isServeMode = (v: unknown): v is ServeMode => SERVE_MODES.includes(v as ServeMode);

export const serveModeToScheduler = (mode: ServeMode): SchedulerMode => {
  switch (mode) {
    case 'fifo': return 'fifo';
    case 'trusted': return 'whitelist';
    case 'claims': return 'claim_priority';
    case 'mutual': return 'pool_delegate';
  }
};

export const schedulerToServeMode = (mode: SchedulerMode): ServeMode => {
  switch (mode) {
    case 'fifo': return 'fifo';
    case 'whitelist': return 'trusted';
    case 'claim_priority': return 'claims';
    case 'pool_delegate': return 'mutual';
  }
};

const LIST_POINTS = 3;
const BLOCK_AT = -0.8;
const CLAIM_POINTS = 1_000;
const LIST_TTL_MS = 30 * 24 * 3_600_000;

export interface TrustList {
  name: string;
  entries: TrustListEntry[];
  at: number;
}

export interface Subscription {
  weight: number;
  list: TrustList | null;
}

export interface Requester {
  score: number;
  isTrusted: boolean;
  opinion: number;
  hasClaim?: boolean;
}

export type OpinionScope = 'conduct' | 'all';

export const opinionOf = (target: PeerId, subscriptions: Iterable<Subscription>, now: number, scope: OpinionScope = 'conduct'): number => {
  let sum = 0;
  for (const { weight, list } of subscriptions) {
    if (!list || now - list.at > LIST_TTL_MS) continue;
    sum += weight * (list.entries.find((e) => e.target === target && (scope === 'all' || !e.tag))?.stance ?? 0);
  }
  return Math.max(-1, Math.min(1, sum));
};

export const isOpposed = (opinion: number): boolean => opinion <= BLOCK_AT;

export const priorityFor = (mode: ServeMode, { score, isTrusted, opinion, hasClaim = false }: Requester): number | null => {
  if (!isTrusted && isOpposed(opinion)) return null;
  if (mode === 'fifo') return 0;
  if (mode === 'trusted' && !isTrusted && !hasClaim) return null;
  return score + opinion * LIST_POINTS + (mode === 'claims' && hasClaim ? CLAIM_POINTS : 0);
};
