/** Progress toward a budget line, derived from integer minor units (#346). */
export interface BudgetProgress {
  /** Whole percent of the available amount that is spent, 0 or more. */
  percent: number;
  /** True when spending passed the available amount. */
  over: boolean;
}

export function budgetProgress(spent: string, available: string): BudgetProgress {
  const s = BigInt(spent);
  const a = BigInt(available);
  if (a <= 0n) return { percent: s > 0n ? 100 : 0, over: s > 0n };
  return { percent: Number((s * 100n) / a), over: s > a }; // float-ok: percent after integer BigInt division
}
