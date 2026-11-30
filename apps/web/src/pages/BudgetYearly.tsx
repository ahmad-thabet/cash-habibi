import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { today } from '../dates';
import { formatMinor } from '../money';
import { useDigits } from './data';
import { smallButtonClass } from './Field';

interface Cell {
  amount: string;
  carryIn: string;
  available: string;
  spent: string;
  remaining: string;
}
interface Grid {
  year: number;
  budgets: {
    id: string;
    categoryId: string;
    categoryName: string;
    currency: string;
    rollover: boolean;
    incomplete: boolean;
    missingRates: string[];
    cells: (Cell | null)[];
    total: { amount: string; spent: string; variance: string };
  }[];
}
interface Drill {
  lines: {
    transactionId: string;
    date: string;
    currency: string;
    amount: string;
    description: string | null;
    accountName: string | null;
  }[];
}

/** Yearly budget grid (#97): categories by 12 months, budget / actual / variance, drill-down and CSV. */
export function BudgetYearlySection() {
  const { t, i18n } = useTranslation();
  const digits = useDigits();
  const [year, setYear] = useState(Number(today().slice(0, 4)));
  const [cell, setCell] = useState<{ categoryId: string; month: string; name: string } | null>(
    null,
  );
  const q = useQuery({
    queryKey: ['rep-budget-yearly', year],
    queryFn: () => api<Grid>('GET', `/reports/budgets/yearly?year=${year}`),
  });
  const drill = useQuery({
    queryKey: ['rep-budget-yearly-drill', cell?.categoryId, cell?.month],
    queryFn: () =>
      api<Drill>(
        'GET',
        `/reports/spending-matrix/drilldown?categoryId=${cell!.categoryId}&month=${cell!.month}&tree=1`,
      ),
    enabled: cell !== null,
  });
  const monthLabel = (i: number) =>
    new Date(Date.UTC(2000, i, 1)).toLocaleString(i18n.language, {
      month: 'short',
      timeZone: 'UTC',
    });
  return (
    <section className="mt-4" aria-label={t('yearlyTitle')}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{t('yearlyTitle')}</h3>
        <button
          className={smallButtonClass}
          onClick={() => setYear(year - 1)}
          aria-label={t('yearlyPrev')}
        >
          ←
        </button>
        <label className="text-sm">
          <span className="sr-only">{t('yearlyYear')}</span>
          <input
            type="number"
            min={1900}
            max={2200}
            value={year}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isInteger(v) && v >= 1900 && v <= 2200) setYear(v);
            }}
            className="w-20 rounded border border-edge/40 bg-transparent px-1 font-mono"
          />
        </label>
        <button
          className={smallButtonClass}
          onClick={() => setYear(year + 1)}
          aria-label={t('yearlyNext')}
        >
          →
        </button>
        <a
          className="ms-auto text-sm underline"
          href={`/api/v1/reports/budgets/yearly.csv?year=${year}`}
        >
          {t('yearlyCsv')}
        </a>
      </div>
      {q.isPending ? (
        <p className="text-faint">{t('loading')}</p>
      ) : q.isError ? (
        <p role="alert" className="text-crit">
          {apiErrorMessage(q.error, t('failed'))}
        </p>
      ) : q.data.budgets.length === 0 ? (
        <p className="text-faint">{t('yearlyEmpty', { year })}</p>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t('yearlyTitle')}>
          <table className="stack-sm w-full text-xs font-mono tabular-nums">
            <thead>
              <tr>
                <th scope="col" className="text-start">
                  {t('category')}
                </th>
                {Array.from({ length: 12 }, (_, i) => (
                  <th key={i} scope="col" className="text-end">
                    {monthLabel(i)}
                  </th>
                ))}
                <th scope="col" className="text-end">
                  {t('yearlyTotal')}
                </th>
              </tr>
            </thead>
            <tbody>
              {q.data.budgets.map((b) => {
                const d = digits(b.currency);
                return (
                  <tr key={b.id} className="border-t border-edge/30 align-top">
                    <th scope="row" className="text-start font-medium">
                      {b.categoryName} <span className="text-faint">{b.currency}</span>
                      {b.rollover ? <span className="text-faint">{t('rolloverTag')}</span> : null}
                      {b.incomplete ? (
                        <span className="block text-warn">
                          {t('yearlyMissingRates', { names: b.missingRates.join(', ') })}
                        </span>
                      ) : null}
                    </th>
                    {b.cells.map((c, i) => {
                      const month = `${q.data.year}-${String(i + 1).padStart(2, '0')}`;
                      if (!c)
                        return (
                          <td key={i} className="text-end text-faint">
                            —
                          </td>
                        );
                      const over = c.remaining.startsWith('-');
                      return (
                        <td key={i} className="text-end">
                          <button
                            className="w-full text-end underline-offset-2 hover:underline"
                            aria-label={t('yearlyCellLabel', { category: b.categoryName, month })}
                            onClick={() =>
                              setCell({ categoryId: b.categoryId, month, name: b.categoryName })
                            }
                          >
                            <span className="block">{formatMinor(c.spent, d)}</span>
                            <span className="block text-faint">
                              / {formatMinor(c.available, d)}
                            </span>
                            <span className={over ? 'block text-crit' : 'block'}>
                              {formatMinor(c.remaining, d)}
                            </span>
                          </button>
                        </td>
                      );
                    })}
                    <td className="text-end">
                      <span className="block">{formatMinor(b.total.spent, d)}</span>
                      <span className="block text-faint">/ {formatMinor(b.total.amount, d)}</span>
                      <span
                        className={b.total.variance.startsWith('-') ? 'block text-crit' : 'block'}
                      >
                        {formatMinor(b.total.variance, d)}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-1 text-faint">{t('yearlyLegend')}</p>
        </div>
      )}
      {cell && (
        <div className="mt-2 rounded border border-edge/30 p-2">
          <div className="mb-1 flex items-center justify-between text-sm">
            <span className="font-medium">
              {cell.name} · {cell.month}
            </span>
            <button className="text-xs underline" onClick={() => setCell(null)}>
              {t('close')}
            </button>
          </div>
          {drill.isPending ? (
            <p className="text-sm text-faint">{t('loading')}</p>
          ) : (drill.data?.lines.length ?? 0) === 0 ? (
            <p className="text-sm text-faint">{t('noSpending')}</p>
          ) : (
            <ul className="divide-y divide-edge/30 text-sm">
              {drill.data!.lines.map((l, i) => (
                <li key={`${l.transactionId}-${i}`} className="flex justify-between gap-2 py-1">
                  <span>
                    {l.date} · {l.description ?? '—'}{' '}
                    <span className="text-xs text-faint">{l.accountName}</span>
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatMinor(l.amount, digits(l.currency))} {l.currency}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
