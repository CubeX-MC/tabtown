/** 区块级 AI 噪音预算：近 15 秒内，非人类的自主闲聊达到 2 条就进入静默观察 */
const WINDOW_MS = 15_000;
const MAX_LINES = 2;

export const createNoiseBudget = () => {
  let lines: readonly number[] = [];
  return {
    note: (now: number) => {
      lines = [...lines.filter((t) => now - t < WINDOW_MS), now];
    },
    isSpent: (now: number): boolean => lines.filter((t) => now - t < WINDOW_MS).length >= MAX_LINES,
  };
};
