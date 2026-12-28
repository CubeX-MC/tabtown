import type { PeerId, SchedulerMode, TrustListEntry } from '../types/protocol';

/** 替别人推理时先帮谁，由主人自己决定；全部在本机计算，不向外宣布，也没有默认的“官方”规则。 */
export type ServeMode = 'mutual' | 'claims' | 'fifo' | 'trusted';
export const SERVE_MODES: readonly ServeMode[] = ['mutual', 'claims', 'fifo', 'trusted'];
export const SCHEDULER_MODES: readonly SchedulerMode[] = ['fifo', 'whitelist', 'claim_priority', 'pool_delegate'];
export const isServeMode = (v: unknown): v is ServeMode => SERVE_MODES.includes(v as ServeMode);

/** ServeMode（内部枚举）与 TAP AgentCard 公开制度名（SchedulerMode）的双向映射 */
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

/** 订阅名单的满分意见，折合多少互助分 */
const LIST_POINTS = 3;
/** 订阅的名单总体上足够反对时，等同于暂时拉黑 */
const BLOCK_AT = -0.8;
/** “持函优先”时，凭函来的排在所有人前面；互助分与等待加分都达不到这个数 */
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
  /** 订阅名单对此人的总体意见（含履约评价），-1 到 1 */
  opinion: number;
  /** 拿着我签发的承诺函来兑付 */
  hasClaim?: boolean;
}

export type OpinionScope = 'conduct' | 'all';

/** conduct 只看拉黑与信任，用来决定要不要隐藏；all 再加上履约评价，用来决定要不要帮忙。
 * 每次现算、不落入任何累计分数，因此取消订阅立即复原 */
export const opinionOf = (target: PeerId, subscriptions: Iterable<Subscription>, now: number, scope: OpinionScope = 'conduct'): number => {
  let sum = 0;
  for (const { weight, list } of subscriptions) {
    if (!list || now - list.at > LIST_TTL_MS) continue;
    sum += weight * (list.entries.find((e) => e.target === target && (scope === 'all' || !e.tag))?.stance ?? 0);
  }
  return Math.max(-1, Math.min(1, sum));
};

export const isOpposed = (opinion: number): boolean => opinion <= BLOCK_AT;

/** 返回排队优先级；null 表示谢绝 */
export const priorityFor = (mode: ServeMode, { score, isTrusted, opinion, hasClaim = false }: Requester): number | null => {
  if (!isTrusted && isOpposed(opinion)) return null;
  if (mode === 'fifo') return 0;
  if (mode === 'trusted' && !isTrusted && !hasClaim) return null; // 自己签的函，不能拿策略当借口
  return score + opinion * LIST_POINTS + (mode === 'claims' && hasClaim ? CLAIM_POINTS : 0);
};
