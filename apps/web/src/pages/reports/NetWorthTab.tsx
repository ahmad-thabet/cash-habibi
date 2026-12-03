import { useQuery } from '@tanstack/react-query';
import { periodChange, reportQueryString } from '@cash-habibi/core';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { formatMinor, formatMinorTick } from '../../money';
import { LineChart } from '../../charts/VerticalChart';
import { bidi } from '../../charts/summary';
import { AllocationCharts } from '../Allocation';
import { FxExposureSection } from './FxExposure';
import { useDigits } from '../data';
import { ReportBanner } from './ReportBanner';
import { CompareLines } from './CompareLines';
import { usePreviousWindow, useReportSearch } from './search';

interface NwPoint {
  asOf: string;
  netWorth: string | null;
  missingRates: string[];
  unpricedPositions: number;
}

/** Net worth tab (#343): line chart on the chart kit, period change, and Allocation as bars. */
export function NetWorthTab() {
  const { t, i18n } = useTranslation();
  const digits = useDigits();
  const { from, to, currency } = useReportSearch();
  const nw = useQuery({
    queryKey: ['rep-nw', from, to, currency ?? null],
    queryFn: () =>
      api<{ currency: string; points: NwPoint[] }>(
        'GET',
        `/reports/net-worth?${reportQueryString({ from, to, currency })}&interval=week`,
      ),
  });
  const prevWin = usePreviousWindow();
  const prev = useQuery({
    queryKey: ['rep-nw', prevWin?.from, prevWin?.to, currency ?? null],
    queryFn: () =>
      api<{ currency: string; points: NwPoint[] }>(
        'GET',
        `/reports/net-worth?${reportQueryString({ ...prevWin!, currency })}&interval=week`,
      ),
    enabled: prevWin !== null,
  });
  const lastValue = (pts?: NwPoint[]) =>
    [...(pts ?? [])].reverse().find((p) => p.netWorth !== null)?.netWorth ?? null;
  const curEnd = lastValue(nw.data?.points);
  const prevEnd = lastValue(prev.data?.points);
  const cur = nw.data?.currency ?? currency ?? 'USD';
  const m = (v: string | null) => (v === null ? '—' : `${formatMinor(v, digits(cur))} ${cur}`);

  // Points without a value (missing rate) stay gaps in the chart and out of the change math.
  const points = (nw.data?.points ?? []).map((p) => ({
    label: p.asOf,
    value: p.netWorth === null ? null : Number(p.netWorth),
  }));
  const change = periodChange((nw.data?.points ?? []).map((p) => p.netWorth));
  const warn = [...new Set((nw.data?.points ?? []).flatMap((p) => p.missingRates))];
  const unpriced = Math.max(0, ...(nw.data?.points ?? []).map((p) => p.unpricedPositions));

  return (
    <>
      <section>
        <h2 className="mb-2 font-semibold text-fg">{t('netWorthCur', { currency: cur })}</h2>
        <ReportBanner missingRates={warn} unpricedPositions={unpriced} />
        {points.every((p) => p.value === null) ? (
          <p className="text-faint">{t('noDataRange')}</p>
        ) : (
          <>
            {change && (
              <p className="mb-1 text-sm text-sub">
                {change.pct === null
                  ? t('nwChangeNoPct', { value: bidi(m(change.change)) })
                  : t('nwChange', { value: bidi(m(change.change)), pct: bidi(`${change.pct}%`) })}
              </p>
            )}
            {prevWin && curEnd !== null && prevEnd !== null && prev.data?.currency === cur && (
              <CompareLines
                currency={cur}
                prev={prevWin}
                items={[{ label: t('netWorth'), current: curEnd, previous: prevEnd }]}
              />
            )}
            <LineChart
              title={t('netWorthOverTime')}
              points={points}
              formatValue={(v) => m(String(Math.round(v)))}
              formatTick={(v) => formatMinorTick(v, digits(cur), i18n.language)}
            />
          </>
        )}
      </section>

      <AllocationCharts />
      <FxExposureSection />
    </>
  );
}
