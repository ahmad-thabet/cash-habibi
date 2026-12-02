import { useQuery } from '@tanstack/react-query';
import { reportQueryString } from '@cash-habibi/core';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { formatMinor } from '../../money';
import { AllocationSection } from '../Allocation';
import { useDigits } from '../data';
import { ReportBanner } from './ReportBanner';
import { useReportSearch } from './search';

interface NwPoint {
  asOf: string;
  netWorth: string | null;
  missingRates: string[];
  unpricedPositions: number;
}

/** Net worth tab (#340): the net worth line plus Allocation, unchanged from the old sections. */
export function NetWorthTab() {
  const { t } = useTranslation();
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
  const cur = nw.data?.currency ?? currency ?? 'USD';
  const m = (v: string | null) => (v === null ? '—' : `${formatMinor(v, digits(cur))} ${cur}`);

  // Net worth line: plain SVG, no chart dependency. Points without a value (missing rate) leave a gap.
  const pts = (nw.data?.points ?? [])
    .filter((p) => p.netWorth !== null)
    .map((p) => ({ d: p.asOf, v: Number(p.netWorth) }));
  const lo = Math.min(...pts.map((p) => p.v)),
    hi = Math.max(...pts.map((p) => p.v));
  const x = (i: number) => (pts.length < 2 ? 150 : (i / (pts.length - 1)) * 300);
  const y = (v: number) => (hi === lo ? 40 : 75 - ((v - lo) / (hi - lo)) * 70);
  const hasGap = (nw.data?.points ?? []).some((p) => p.netWorth === null);
  const warn = [...new Set((nw.data?.points ?? []).flatMap((p) => p.missingRates))];
  const unpriced = Math.max(0, ...(nw.data?.points ?? []).map((p) => p.unpricedPositions));

  return (
    <>
      <section>
        <h2 className="mb-2 font-semibold text-fg">{t('netWorthCur', { currency: cur })}</h2>
        <ReportBanner missingRates={warn} unpricedPositions={unpriced} />
        {pts.length === 0 ? (
          <p className="text-faint">{t('noDataRange')}</p>
        ) : (
          <>
            <svg
              viewBox="0 0 300 80"
              className="h-32 w-full"
              role="img"
              aria-label={t('netWorthOverTime')}
            >
              <polyline
                fill="none"
                className="stroke-ok"
                strokeWidth="1.5"
                points={pts.map((p, i) => `${x(i)},${y(p.v)}`).join(' ')}
              />
            </svg>
            <p className="text-sm text-dim">
              {pts[0]!.d}: {m(String(pts[0]!.v))} · {pts.at(-1)!.d}: {m(String(pts.at(-1)!.v))}
              {hasGap ? ' · ' + t('someDatesMissing') : ''}
            </p>
          </>
        )}
      </section>

      <AllocationSection />
    </>
  );
}
