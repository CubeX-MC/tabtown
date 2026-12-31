/**
 * Shared concurrency + priority queue for LLM inference across browser Worker and Node daemon.
 * Lower numeric priority executes first (`humanDirect: 1` preempts `autonomous: 4`).
 * Ties are broken by higher `boost`, then strict FIFO insertion order.
 */
export const INFERENCE_PRIORITY = {
  humanDirect: 1,
  proxyService: 2,
  activeDialogue: 3,
  autonomous: 4,
  reflection: 5,
} as const;

export type InferencePriority = (typeof INFERENCE_PRIORITY)[keyof typeof INFERENCE_PRIORITY] | number;

export interface PriorityRunOptions {
  priority?: InferencePriority;
  boost?: number;
}

export interface PriorityQueue {
  run: <T>(fn: () => Promise<T>, opts?: PriorityRunOptions) => Promise<T>;
  active: () => number;
  pending: () => number;
  maxActiveObserved: () => number;
}

interface Waiter {
  priority: number;
  boost: number;
  at: number;
  seq: number;
  wake: () => void;
}

const AGING_STEP_MS = 30_000;

export const createPriorityQueue = (maxConcurrent = 1): PriorityQueue => {
  const limit = Math.max(1, Math.floor(maxConcurrent));
  let running = 0;
  let peak = 0;
  let nextSeq = 0;
  const waiters: Waiter[] = [];

  const rankOf = (w: Waiter, now: number): number =>
    w.priority * 100 - Math.min(50, w.boost) - Math.min(30, Math.floor((now - w.at) / AGING_STEP_MS) * 10);

  const pickNext = (): Waiter | undefined => {
    if (!waiters.length) return undefined;
    const now = Date.now();
    let bestIdx = 0;
    let bestRank = rankOf(waiters[0]!, now);
    for (let i = 1; i < waiters.length; i += 1) {
      const candidate = waiters[i]!;
      const r = rankOf(candidate, now);
      if (r < bestRank || (r === bestRank && candidate.seq < waiters[bestIdx]!.seq)) {
        bestIdx = i;
        bestRank = r;
      }
    }
    return waiters.splice(bestIdx, 1)[0];
  };

  const acquire = async (priority: number, boost: number): Promise<void> => {
    if (running < limit) {
      running += 1;
      if (running > peak) peak = running;
      return;
    }
    await new Promise<void>((resolve) => {
      waiters.push({ priority, boost, at: Date.now(), seq: nextSeq++, wake: resolve });
    });
    running += 1;
    if (running > peak) peak = running;
  };

  const release = (): void => {
    running = Math.max(0, running - 1);
    const next = pickNext();
    if (next) next.wake();
  };

  return {
    run: async <T>(fn: () => Promise<T>, opts?: PriorityRunOptions): Promise<T> => {
      const priority = opts?.priority ?? INFERENCE_PRIORITY.autonomous;
      const boost = opts?.boost ?? 0;
      await acquire(priority, boost);
      try {
        return await fn();
      } finally {
        release();
      }
    },
    active: () => running,
    pending: () => waiters.length,
    maxActiveObserved: () => peak,
  };
};
