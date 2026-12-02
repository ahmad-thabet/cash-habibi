import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { summarize, type ChartPoint } from '@cash-habibi/core';

/** True when the active language reads right to left. */
export function useRtl(): boolean {
  const { i18n } = useTranslation();
  return i18n.dir() === 'rtl';
}

/** Bidi-isolates an amount so signs and currency codes keep their order inside Arabic sentences. */
export const bidi = (s: string): string => `\u2066${s}\u2069`;

type T = TFunction;

/**
 * Composes the chart's generated text summary from the core facts (#342). Shown under the chart
 * and used as the chart graphic's accessible name.
 */
export function chartSummaryText(
  t: T,
  points: ChartPoint[],
  formatValue: (v: number) => string,
): string {
  const s = summarize(points);
  if (s.count === 0 || !s.first || !s.last || !s.min || !s.max) return t('chartSummaryEmpty');
  const f = (p: ChartPoint) => bidi(formatValue(p.value ?? 0));
  if (s.count === 1) return t('chartSummaryOne', { value: f(s.first), label: s.first.label });
  const trend =
    s.trend === 'up'
      ? t('chartTrendUp')
      : s.trend === 'down'
        ? t('chartTrendDown')
        : t('chartTrendFlat');
  return t('chartSummary', {
    first: f(s.first),
    firstLabel: s.first.label,
    max: f(s.max),
    maxLabel: s.max.label,
    min: f(s.min),
    minLabel: s.min.label,
    last: f(s.last),
    lastLabel: s.last.label,
    trend,
  });
}
