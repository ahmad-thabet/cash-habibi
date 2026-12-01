import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { formatMinor } from '../money';
import { useDigits } from './data';
import { denseInputClass } from './Field';

interface Named {
  id: string | null;
  name: string | null;
  total: string;
}
interface Inc {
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

/** Income, expenses and savings rate per period (#103). Read-only; the table is the accessible form of the bars. */
export function IncomeSavingsSection({ from, to }: { from: string; to: string }) {
  const { t } = useTranslation();
  const digits = useDigits();
  const [period, setPeriod] = useState<'month' | 'quarter' | 'year'>('month');
  const [dividends, setDividends] = useState(true);
  const qs = `from=${from}&to=${to}&period=${period}&dividends=${dividends}`;
  const q = useQuery({
    queryKey: ['rep-income', from, to, period, dividends],
    queryFn: () => api<Inc>('GET', `/reports/income-savings?${qs}`),
  });
  const d = q.data;
  const m = (v: string) => `${formatMinor(v, digits(d!.currency))} ${d!.currency}`;
  const rate = (r: number | null) => (r === null ? '—' : `${r.toFixed(1)}%`);
  const max = d
    ? d.periods.reduce((x, p) => {
        const hi = Math.max(Number(p.income), Number(p.expense));
        return hi > x ? hi : x;
      }, 1)
    : 1;
  return (
    <section aria-label={t('incomeSavings')}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-fg">{t('incomeSavings')}</h2>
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
          {(d!.incomplete || d!.missingRates.length > 0) && (
            <p role="alert" className="mb-1 text-sm text-warn">
              {t('missingRatesList', { list: d!.missingRates.join(', ') })}
            </p>
          )}
          <div className="table-wrap">
            <table className="stack-sm w-full text-sm font-mono tabular-nums">
              <thead>
                <tr className="text-start text-xs text-faint">
                  <th>{t('period')}</th>
                  <th className="text-end">{t('income')}</th>
                  <th className="text-end">{t('expense')}</th>
                  <th className="text-end">{t('net')}</th>
                  <th className="text-end">{t('savingsRate')}</th>
                  <th aria-hidden="true" className="w-24" />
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
                    <td aria-hidden="true">
                      <div
                        className="h-1.5 bg-ok"
                        style={{ width: `${(Number(p.income) / max) * 100}%` }}
                      />
                      <div
                        className="h-1.5 bg-crit"
                        style={{ width: `${(Number(p.expense) / max) * 100}%` }}
                      />
                    </td>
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
                  <td aria-hidden="true" />
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {(
              [
                ['incomeByCategory', d!.byCategory],
                ['incomeByPayee', d!.byPayee],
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
          </div>
          <p className="mt-1 text-xs text-faint">{t('incomeSavingsNote')}</p>
        </>
      )}
    </section>
  );
}
