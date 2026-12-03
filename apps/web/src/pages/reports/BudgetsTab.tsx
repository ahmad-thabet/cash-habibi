import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { reportQueryString } from '@cash-habibi/core';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../../api';
import { today } from '../../dates';
import { denseInputClass, smallButtonClass } from '../Field';
import { formatMinor, parseMajor } from '../../money';
import { useCategories, useDigits } from '../data';
import { BudgetAlertsPanel } from '../BudgetAlerts';
import { BudgetProgressBar } from './BudgetProgressBar';
import { budgetProgress } from './budgetProgress';
import { BudgetYearlySection } from '../BudgetYearly';
import { ForecastSection, OutlookSection } from '../Forecast';
import { ReportBanner } from './ReportBanner';
import { useReportSearch } from './search';

interface BudgetRep {
  budgets: {
    id: string;
    categoryId: string;
    currency: string;
    amount: string;
    rollover: boolean;
    incomplete: boolean;
    months: {
      month: string;
      amount: string;
      carryIn: string;
      available: string;
      spent: string;
      remaining: string;
    }[];
  }[];
}
interface BvaRow {
  categoryId: string;
  name: string;
  isArchived: boolean;
  budget: string | null;
  actual: string;
  variance: string | null;
  percentUsed: number | null;
}
interface Bva {
  month: string;
  currency: string;
  rows: BvaRow[];
  totals: { budget: string; actual: string; variance: string; percentUsed: number | null };
  incomplete: boolean;
  missingRates: string[];
}

const btn =
  'rounded-lg border border-edge/60 px-2.5 py-1 text-xs text-sub transition hover:border-edge hover:text-fg';

/** Monthly budget vs actual by category (#74). */
function BudgetVsActualSection() {
  const { t } = useTranslation();
  const digits = useDigits();
  const [month, setMonth] = useState(today().slice(0, 7));
  const q = useQuery({
    queryKey: ['rep-bva', month],
    queryFn: () => api<Bva>('GET', `/reports/budget-vs-actual?month=${month}`),
  });
  const shift = (n: number) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y!, m! - 1 + n, 1));
    setMonth(d.toISOString().slice(0, 7));
  };
  const cur = q.data?.currency ?? 'USD';
  const f = (v: string | null) => (v === null ? '—' : `${formatMinor(v, digits(cur))} ${cur}`);
  const pct = (v: number | null) => (v === null ? '—' : `${v}%`);
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold text-fg">{t('bvaTitle')}</h2>
        <div className="flex items-center gap-2 text-sm">
          <button className={btn} onClick={() => shift(-1)} aria-label={t('bvaPrev')}>
            ←
          </button>
          <span className="font-mono tabular-nums">{month}</span>
          <button className={btn} onClick={() => shift(1)} aria-label={t('bvaNext')}>
            →
          </button>
        </div>
      </div>
      {q.data?.incomplete ? <ReportBanner missingRates={q.data.missingRates} /> : null}
      <div className="table-wrap">
        <table className="stack-sm w-full text-sm font-mono tabular-nums">
          <thead>
            <tr className="text-start text-xs text-faint">
              <th scope="col">{t('category')}</th>
              <th scope="col" className="text-end">{t('bvaBudget')}</th>
              <th scope="col" className="text-end">{t('bvaActual')}</th>
              <th scope="col" className="text-end">{t('bvaVariance')}</th>
              <th scope="col" className="text-end">{t('bvaUsed')}</th>
            </tr>
          </thead>
          <tbody>
            {(q.data?.rows ?? []).map((r) => (
              <tr key={r.categoryId} className="border-t border-edge/30">
                <td className="font-sans">
                  {r.name}
                  {r.isArchived ? (
                    <span className="ms-1 text-xs text-faint">({t('bvaArchived')})</span>
                  ) : null}
                </td>
                <td className="text-end">{f(r.budget)}</td>
                <td className="text-end">{f(r.actual)}</td>
                <td className="text-end">{f(r.variance)}</td>
                <td className="text-end">
                  <BudgetProgressBar
                    percent={r.percentUsed}
                    over={(r.percentUsed ?? 0) > 100}
                    label={t('budgetUsedAria', { name: r.name, percent: r.percentUsed ?? 0 })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
          {q.data && (
            <tfoot>
              <tr className="border-t border-edge/60 font-medium">
                <td>{t('total')}</td>
                <td className="text-end">{f(q.data.totals.budget)}</td>
                <td className="text-end">{f(q.data.totals.actual)}</td>
                <td className="text-end">{f(q.data.totals.variance)}</td>
                <td className="text-end">{pct(q.data.totals.percentUsed)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}

/** Budgets tab (#340): Budget vs actual, alerts, the budget list with its add form, yearly and forecast. */
export function BudgetsTab() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const digits = useDigits();
  const categories = useCategories();
  const [error, setError] = useState<string | null>(null);
  const { from, to, currency } = useReportSearch();
  const budgets = useQuery({
    queryKey: ['rep-budgets', from, to, currency ?? null],
    queryFn: () => api<BudgetRep>('GET', `/reports/budgets?${reportQueryString({ from, to, currency })}`),
  });
  const cur = currency ?? 'USD';
  const catName = new Map((categories.data ?? []).map((c) => [c.id, c.name]));

  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));
  const mut = useMutation({
    mutationFn: (v: { method: string; path: string; body?: unknown }) =>
      api(v.method, v.path, v.body),
    onSuccess: async () => {
      setError(null);
      await qc.invalidateQueries({ queryKey: ['rep-budgets'] });
    },
    onError,
  });

  const addBudget = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const currency2 = String(f.get('currency')).toUpperCase();
    const amount = parseMajor(String(f.get('amount')), digits(currency2));
    if (amount === null || amount === '0' || amount.startsWith('-'))
      return setError(t('amountMustBePositive'));
    mut.mutate(
      {
        method: 'POST',
        path: '/budgets',
        body: {
          categoryId: f.get('categoryId'),
          currency: currency2,
          amount,
          startsOn: f.get('startsOn'),
          rollover: f.get('rollover') === 'on',
        },
      },
      { onSuccess: () => form.reset() },
    );
  };

  return (
    <>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      <BudgetVsActualSection />
      <section>
        <h2 className="mb-2 font-semibold text-fg">{t('budgets')}</h2>
        <BudgetAlertsPanel catName={catName} />
        {(budgets.data?.budgets.length ?? 0) === 0 ? (
          <p className="text-faint">{t('noBudgets')}</p>
        ) : (
          <ul className="divide-y divide-edge/30 text-sm">
            {budgets.data!.budgets.map((b) => (
              <li key={b.id} className="py-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium">
                    {t('budgetHead', {
                      category: catName.get(b.categoryId) ?? t('category'),
                      amount: formatMinor(b.amount, digits(b.currency)),
                      currency: b.currency,
                    })}
                    {b.rollover ? t('rolloverTag') : ''}
                  </span>
                  <button
                    className="text-xs underline"
                    onClick={() => {
                      if (window.confirm(t('deleteBudgetConfirm')))
                        mut.mutate({ method: 'DELETE', path: `/budgets/${b.id}` });
                    }}
                  >
                    {t('delete')}
                  </button>
                </div>
                {b.months.map((mo) => {
                  const prog = budgetProgress(mo.spent, mo.available);
                  return (
                    <div key={mo.month}>
                      <div className="flex justify-between font-mono tabular-nums">
                        <span>{mo.month.slice(0, 7)}</span>
                        <span className={prog.over ? 'text-crit' : ''}>
                          {t('budgetMonth', {
                            spent: formatMinor(mo.spent, digits(b.currency)),
                            available: formatMinor(mo.available, digits(b.currency)),
                            left: formatMinor(mo.remaining, digits(b.currency)),
                          })}
                        </span>
                      </div>
                      <BudgetProgressBar
                        percent={prog.percent}
                        over={prog.over}
                        label={t('budgetUsedAria', {
                          name: `${catName.get(b.categoryId) ?? t('category')} ${mo.month.slice(0, 7)}`,
                          percent: prog.percent,
                        })}
                      />
                    </div>
                  );
                })}
              </li>
            ))}
          </ul>
        )}
        <BudgetYearlySection />
        <ForecastSection />
        <OutlookSection />
        <form onSubmit={addBudget} className="mt-2 flex flex-wrap items-end gap-2 text-sm">
          <label>
            {t('category')}
            <select name="categoryId" className={denseInputClass} required>
              {(categories.data ?? [])
                .filter((c) => c.kind === 'expense')
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {t('monthlyAmount')}
            <input name="amount" inputMode="decimal" className={denseInputClass} required />
          </label>
          <label>
            {t('currency')}
            <input
              name="currency"
              defaultValue={cur}
              maxLength={3}
              className={`${denseInputClass} w-20`}
              required
            />
          </label>
          <label>
            {t('starts')}
            <input
              name="startsOn"
              type="date"
              defaultValue={`${today().slice(0, 7)}-01`}
              className={denseInputClass}
              required
            />
          </label>
          <label className="flex items-center gap-1">
            <input name="rollover" type="checkbox" /> {t('rolloverUnspent')}
          </label>
          <button className={smallButtonClass}>{t('addBudget')}</button>
          <label>
            {t('suggestWindowMonths')}
            <input
              name="suggestMonths"
              type="number"
              min="1"
              max="12"
              defaultValue="3"
              className={denseInputClass}
            />
          </label>
          <button
            type="button"
            className={smallButtonClass}
            onClick={async (e) => {
              const form = (e.target as HTMLElement).closest('form')!;
              const f = new FormData(form);
              const cur2 = String(f.get('currency')).toUpperCase();
              const months = Number(f.get('suggestMonths')) || 3;
              const list = await api<{ categoryId: string; currency: string; amount: string }[]>(
                'GET',
                `/budgets/suggestions?currency=${encodeURIComponent(cur2)}&months=${months}`,
              );
              const hit = list.find(
                (x) =>
                  x.categoryId === String(f.get('categoryId')) &&
                  x.currency === String(f.get('currency')).toUpperCase(),
              );
              if (!hit) return setError(t('noSuggestion'));
              const d = digits(hit.currency);
              const u = 10n ** BigInt(d);
              const n = BigInt(hit.amount);
              const input = form.elements.namedItem('amount') as HTMLInputElement;
              input.value = d ? `${n / u}.${(n % u).toString().padStart(d, '0')}` : `${n}`;
              setError(null);
            }}
          >
            {t('suggest')}
          </button>
        </form>
      </section>
    </>
  );
}
