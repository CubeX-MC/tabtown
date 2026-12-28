/**
 * Tit-for-Tat 推理队列：信誉高者先得；同分先到先得。
 * 等待会缓慢加分，信誉为 0 的新人不会被永远饿死。
 */
const MAX_QUEUE = 12;
const TTL_MS = 45_000;
const AGING_MS = 15_000;

export const createProxyQueue = <T>() => {
  let items: { value: T; priority: number; at: number }[] = [];
  const rank = (i: { priority: number; at: number }, now: number) => i.priority + (now - i.at) / AGING_MS;
  const sorted = (now: number) => [...items].sort((a, b) => rank(b, now) - rank(a, now) || a.at - b.at);
  return {
    push: (value: T, priority: number, now: number) => {
      items = [...items, { value, priority, at: now }];
      if (items.length > MAX_QUEUE) items = sorted(now).slice(0, MAX_QUEUE);
    },
    take: (now: number): T | null => {
      items = items.filter((i) => now - i.at < TTL_MS);
      const next = sorted(now)[0];
      if (!next) return null;
      items = items.filter((i) => i !== next);
      return next.value;
    },
    size: () => items.length,
  };
};
