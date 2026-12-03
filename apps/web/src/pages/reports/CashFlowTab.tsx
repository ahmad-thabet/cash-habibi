import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { reportQueryString } from '@cash-habibi/core';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../../api';
import { formatMinor, formatMinorTick } from '../../money';
import { GroupedBarChart } from '../../charts/VerticalChart';
import { useDigits } from '../data';
import { denseInputClass } from '../Field';
import { ReportBanner } from './ReportBanner';
import { CompareLines } from './CompareLines';
import { usePreviousWindow, useReportSearch } from './search';

interface Named {
  id: string | null;
  name: string | null;
  total: string;
}
interface Flow {
  currency: string;
  incomplete: boolean;
  missingRates: string[];
  totals: {
    income: string;
    dividends: string;
    expense: string;
    net: string;
    savingsRate: number | null;
  };
  periods: {
    period: string;
    income: string;
    dividends: string;
    expense: string;
    net: string;
    savingsRate: number | null;
  }[];
  byCategory: Named[];
  byPayee: Named[];
}

/**
 * Cash flow tab (#344): one merged income-and-savings report. Grouped bars for income and
 * expense; the table keeps net and the savings rate per period and for the range. Totals are
 * the income-savings response, which already covers the old cash-flow table (#103).
 */
export function CashFlowTab() {
  const { t, i18n } = useTranslation();
  const digits = useDigits();
  const { from, to, currency } = useReportSearch();
  const [period, setPeriod] = useState<'month' | 'quarter' | 'year'>('month');
  const [dividends, setDividends] = useState(true);
  const qs = `${reportQueryString({ from, to, currency })}&period=${period}&dividends=${dividends}`;
  const q = useQuery({
    queryKey: ['rep-flow', from, to, currency ?? null, period, dividends],
    queryFn: () => api<Flow>('GET', `/reports/income-savings?${qs}`),
  });
  const prevWin = usePreviousWindow();
  const prevQ = useQuery({
    queryKey: ['rep-flow', prevWin?.from, prevWin?.to, currency ?? null, period, dividends],
    queryFn: () =>
      api<Flow>(
        'GET',
        `/reports/income-savings?${reportQueryString({ ...prevWin!, currency })}&period=${period}&dividends=${dividends}`,
      ),
    enabled: prevWin !== null,
  });
  const d = q.data;
  const m = (v: string) => `${formatMinor(v, digits(d!.currency))} ${d!.currency}`;
  const rate = (r: number | null) => (r === null ? '—' : `${r.toFixed(1)}%`);

  return (
    <>
      <section>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="font-semibold text-fg">{t('cashFlow')}</h2>
          <select
            aria-label={t('incomePeriod')}
            className={denseInputClass}
            value={period}
            onChange={(e) => setPeriod(e.target.value as typeof period)}
          >
            <option value="month">{t('periodMonth')}</option>
            <option value="quarter">{t('periodQuarter')}</option>
            <option value="year">{t('periodYear')}</option>
          </select>
          <label className="flex items-center gap-1 text-sm">
            <input
              type="checkbox"
              checked={dividends}
              onChange={(e) => setDividends(e.target.checked)}
            />
            {t('includeDividends')}
          </label>
          <a className="ms-auto text-sm underline" href={`/api/v1/reports/income-savings.csv?${qs}`}>
            {t('incomeCsv')}
          </a>
        </div>
        {q.isPending ? (
          <p className="text-faint">{t('loading')}</p>
        ) : q.isError ? (
          <p role="alert" className="text-crit">
            {apiErrorMessage(q.error, t('failed'))}
          </p>
        ) : d!.periods.length === 0 ? (
          <p className="text-faint">{t('noIncome')}</p>
        ) : (
          <>
            <ReportBanner missingRates={d!.missingRates} />
            {prevWin && prevQ.data && prevQ.data.currency === d!.currency && (
              <CompareLines
                currency={d!.currency}
                prev={prevWin}
                items={[
                  { label: t('income'), current: d!.totals.income, previous: prevQ.data.totals.income },
                  { label: t('expense'), current: d!.totals.expense, previous: prevQ.data.totals.expense },
                  { label: t('net'), current: d!.totals.net, previous: prevQ.data.totals.net },
                ]}
              />
            )}
            <GroupedBarChart
              title={t('cashFlow')}
              labels={d!.periods.map((p) => p.period)}
              series={[
                { name: t('income'), values: d!.periods.map((p) => Number(p.income)) },
                { name: t('expense'), values: d!.periods.map((p) => Number(p.expense)) },
              ]}
              formatValue={(v) => m(String(Math.round(v)))}
              formatTick={(v) => formatMinorTick(v, digits(d!.currency), i18n.language)}
            />
            <div className="table-wrap mt-2">
              <table className="stack-sm w-full text-sm font-mono tabular-nums">
                <thead>
                  <tr className="text-start text-xs text-faint">
                    <th scope="col">{t('period')}</th>
                    <th scope="col" className="text-end">{t('income')}</th>
                    <th scope="col" className="text-end">{t('expense')}</th>
                    <th scope="col" className="text-end">{t('net')}</th>
                    <th scope="col" className="text-end">{t('savingsRate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {d!.periods.map((p) => (
                    <tr key={p.period} className="border-t border-edge/30">
                      <td>{p.period}</td>
                      <td className="text-end">{m(p.income)}</td>
                      <td className="text-end">{m(p.expense)}</td>
                      <td className="text-end">{m(p.net)}</td>
                      <td className="text-end">{rate(p.savingsRate)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-edge/60 font-medium">
                    <td>{t('total')}</td>
                    <td className="text-end">{m(d!.totals.income)}</td>
                    <td className="text-end">{m(d!.totals.expense)}</td>
                    <td className="text-end">{m(d!.totals.net)}</td>
                    <td className="text-end">{rate(d!.totals.savingsRate)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="mt-1 text-xs text-faint">{t('cashFlowNote')}</p>
            <p className="mt-1 text-xs text-faint">{t('incomeSavingsNote')}</p>
          </>
        )}
      </section>

      {d && d.periods.length > 0 && (
        <section aria-label={t('incomeSavings')} className="mt-3 grid gap-4 sm:grid-cols-2">
          {(
            [
              ['incomeByCategory', d.byCategory],
              ['incomeByPayee', d.byPayee],
            ] as const
          ).map(([title, rows]) => (
            <div key={title}>
              <h3 className="text-sm font-medium text-fg">{t(title)}</h3>
              <ul className="text-sm">
                {rows.slice(0, 8).map((r) => (
                  <li key={r.id ?? 'none'} className="flex justify-between gap-2">
                    <span>{r.name ?? t('incomeUncategorized')}</span>
                    <span className="font-mono tabular-nums">{m(r.total)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
