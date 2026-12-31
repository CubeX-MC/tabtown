/** 自适应性能档位：在用户画质档位之上叠加的运行时降载阶梯（不重建画布）。 */
export interface PerfRuntime {
  reduction: number;
  labelBudgetScale: number;
  lodScale: number;
  dprScale: number;
  decor: boolean;
}

export const MAX_PERF_REDUCTION = 6;
export const PERF_MIN_DPR = 0.65;

const LADDER: ReadonlyArray<Omit<PerfRuntime, 'reduction'>> = [
  { labelBudgetScale: 1, lodScale: 1, dprScale: 1, decor: true },
  { labelBudgetScale: 0.6, lodScale: 1, dprScale: 1, decor: true },
  { labelBudgetScale: 0.45, lodScale: 0.65, dprScale: 1, decor: true },
  { labelBudgetScale: 0.35, lodScale: 0.6, dprScale: 0.85, decor: true },
  { labelBudgetScale: 0.3, lodScale: 0.5, dprScale: 0.72, decor: true },
  { labelBudgetScale: 0.25, lodScale: 0.4, dprScale: 0.65, decor: false },
  { labelBudgetScale: 0.18, lodScale: 0.3, dprScale: 0.65, decor: false },
];

export const perfRuntimeAt = (reduction: number): PerfRuntime => {
  const level = Math.max(0, Math.min(MAX_PERF_REDUCTION, Math.round(Number.isFinite(reduction) ? reduction : 0)));
  return { reduction: level, ...LADDER[level]! };
};

export const initialPerfRuntime = (): PerfRuntime => perfRuntimeAt(0);