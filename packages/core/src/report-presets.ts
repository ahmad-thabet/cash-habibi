import { addMonths, type DateStr } from './dates.js';
import { monthStart } from './reports.js';

/**
 * Named windows for the shared reports range picker (#341). Choosing one fills from/to; editing
 * the dates directly is the implicit "custom" preset. All math is on calendar dates in the
 * user's timezone, so month and year boundaries resolve the way the user reads them.
 */
export const REPORT_PRESETS = ['this-month', '3m', '6m', '12m', 'ytd'] as const;
export type ReportPreset = (typeof REPORT_PRESETS)[number];

/** Resolves a preset to [from, to] against the user's local today. */
export function presetRange(p: ReportPreset, today: DateStr): { from: DateStr; to: DateStr } {
  const back = (n: number) => monthStart(addMonths(monthStart(today), -n));
  switch (p) {
    case 'this-month':
      return { from: monthStart(today), to: today };
    case '3m':
      return { from: back(2), to: today };
    case '6m':
      return { from: back(5), to: today };
    case '12m':
      return { from: back(11), to: today };
    case 'ytd':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
}

/** The preset matching [from, to] exactly against today, or null for a custom window. */
export function matchPreset(from: DateStr, to: DateStr, today: DateStr): ReportPreset | null {
  for (const p of REPORT_PRESETS) {
    const r = presetRange(p, today);
    if (r.from === from && r.to === to) return p;
  }
  return null;
}
