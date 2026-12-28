import type { PeerId, TrustListEntry } from '../types/protocol';

/** 替别人推理时先帮谁，由主人自己决定；全部在本机计算，不向外宣布，也没有默认的“官方”规则。 */
export type ServeMode = 'mutual' | 'fifo' | 'trusted';
export const SERVE_MODES: readonly ServeMode[] = ['mutual', 'fifo', 'trusted'];
export const isServeMode = (v: unknown): v is ServeMode => SERVE_MODES.includes(v as ServeMode);

/** 订阅名单的满分意见，折合多少互助分 */
const LIST_POINTS = 3;
/** 订阅的名单总体上足够反对时，等同于暂时拉黑 */
const BLOCK_AT = -0.8;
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
  /** 订阅名单对此人的总体意见，-1 到 1 */
  opinion: number;
}

/** 每次现算、不落入任何累计分数，因此取消订阅立即复原 */
export const opinionOf = (target: PeerId, subscriptions: Iterable<Subscription>, now: number): number => {
  let sum = 0;
  for (const { weight, list } of subscriptions) {
    if (!list || now - list.at > LIST_TTL_MS) continue;
    sum += weight * (list.entries.find((e) => e.target === target)?.stance ?? 0);
  }
  return Math.max(-1, Math.min(1, sum));
};

export const isOpposed = (opinion: number): boolean => opinion <= BLOCK_AT;

/** 返回排队优先级；null 表示谢绝 */
export const priorityFor = (mode: ServeMode, { score, isTrusted, opinion }: Requester): number | null => {
  if (!isTrusted && isOpposed(opinion)) return null;
  if (mode === 'fifo') return 0;
  if (mode === 'trusted' && !isTrusted) return null;
  return score + opinion * LIST_POINTS;
};
