import { Collapsible } from './Collapsible';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { daysAgo, today } from '../dates';
import { denseInputClass, smallButtonClass } from './Field';
import { formatMinor, parseMajor } from '../money';
import { useAccounts, useCategories, useDigits } from './data';
import { ReportBuilderSection } from './ReportBuilder';
import { AllocationSection } from './Allocation';
import { BudgetAlertsPanel } from './BudgetAlerts';
import { BudgetYearlySection } from './BudgetYearly';
import { ForecastSection } from './Forecast';
import { IncomeSavingsSection } from './IncomeSavings';

interface NwPoint {
  asOf: string;
  netWorth: string | null;
  missingRates: string[];
  unpricedPositions: number;
}
interface Flow {
  incomplete: boolean;
  missingRates: string[];
  totals: { income: string; expense: string; net: string };
  months: { month: string; income: string; expense: string; net: string }[];
}
interface Spend {
  total: string;
  incomplete: boolean;
  missingRates: string[];
  items: {
    key: string | null;
    name: string;
    parentId?: string | null;
    own: string;
    total: string;
  }[];
}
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
interface Matrix {
  currency: string;
  months: string[];
  incomplete: boolean;
  missingRates: string[];
  rows: {
    categoryId: string | null;
    name: string;
    cells: string[];
    total: string;
    average: string;
  }[];
  totals: { perMonth: string[]; grand: string; average: string };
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
interface Recon {
  accountId: string;
  name: string;
  currency: string;
  latest: {
    id: string;
    asOf: string;
    asserted: string;
    computed: string | null;
    difference: string | null;
  } | null;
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
      {q.data?.incomplete ? (
        <p className="mb-1 text-sm text-warn">
          {t('bvaMissingRates', { names: q.data.missingRates.join(', ') })}
        </p>
      ) : null}
      <div className="table-wrap">
        <table className="stack-sm w-full text-sm font-mono tabular-nums">
          <thead>
            <tr className="text-start text-xs text-faint">
              <th>{t('category')}</th>
              <th className="text-end">{t('bvaBudget')}</th>
              <th className="text-end">{t('bvaActual')}</th>
              <th className="text-end">{t('bvaVariance')}</th>
              <th className="text-end">{t('bvaUsed')}</th>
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
                <td className="text-end">{pct(r.percentUsed)}</td>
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

export function ReportsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const digits = useDigits();
  const accounts = useAccounts();
  const categories = useCategories();
  const [from, setFrom] = useState(daysAgo(90));
  const [to, setTo] = useState(today());
  const [groupBy, setGroupBy] = useState<'category' | 'month' | 'tag' | 'payee'>('category');
  const [error, setError] = useState<string | null>(null);
  const range = `from=${from}&to=${to}`;
  const nw = useQuery({
    queryKey: ['rep-nw', from, to],
    queryFn: () =>
      api<{ currency: string; points: NwPoint[] }>(
        'GET',
        `/reports/net-worth?${range}&interval=week`,
      ),
  });
  const flow = useQuery({
    queryKey: ['rep-flow', from, to],
    queryFn: () => api<Flow & { currency: string }>('GET', `/reports/cashflow?${range}`),
  });
  const spend = useQuery({
    queryKey: ['rep-spend', from, to, groupBy],
    queryFn: () =>
      api<Spend & { currency: string }>('GET', `/reports/spending?${range}&groupBy=${groupBy}`),
  });
  const budgets = useQuery({
    queryKey: ['rep-budgets', from, to],
    queryFn: () => api<BudgetRep>('GET', `/reports/budgets?${range}`),
  });
  const matrix = useQuery({
    queryKey: ['rep-matrix', from, to],
    queryFn: () => api<Matrix>('GET', `/reports/spending-matrix?${range}`),
  });
  const [cell, setCell] = useState<{
    categoryId: string | null;
    month: string;
    name: string;
  } | null>(null);
  const drill = useQuery({
    queryKey: ['rep-drill', cell?.categoryId, cell?.month],
    queryFn: () =>
      api<Drill>(
        'GET',
        `/reports/spending-matrix/drilldown?categoryId=${cell!.categoryId ?? ''}&month=${cell!.month}`,
      ),
    enabled: cell !== null,
  });
  const recon = useQuery({
    queryKey: ['recon'],
    queryFn: () => api<Recon[]>('GET', '/reconciliation'),
  });
  const cur = nw.data?.currency ?? flow.data?.currency ?? 'USD';
  const m = (v: string | null) => (v === null ? '—' : `${formatMinor(v, digits(cur))} ${cur}`);
  const catName = new Map((categories.data ?? []).map((c) => [c.id, c.name]));

  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));
  const refresh = async () => {
    setError(null);
    for (const k of ['rep-budgets', 'recon']) await qc.invalidateQueries({ queryKey: [k] });
  };
  const mut = useMutation({
    mutationFn: (v: { method: string; path: string; body?: unknown }) =>
      api(v.method, v.path, v.body),
    onSuccess: refresh,
    onError,
  });

  const addBudget = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const currency = String(f.get('currency')).toUpperCase();
    const amount = parseMajor(String(f.get('amount')), digits(currency));
    if (amount === null || amount === '0' || amount.startsWith('-'))
      return setError(t('amountMustBePositive'));
    mut.mutate(
      {
        method: 'POST',
        path: '/budgets',
        body: {
          categoryId: f.get('categoryId'),
          currency,
          amount,
          startsOn: f.get('startsOn'),
          rollover: f.get('rollover') === 'on',
        },
      },
      { onSuccess: () => form.reset() },
    );
  };
  const assert = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const acc = (accounts.data ?? []).find((a) => a.id === f.get('accountId'));
    if (!acc) return setError(t('chooseAccount'));
    const balance = parseMajor(String(f.get('balance')), digits(acc.currency));
    if (balance === null) return setError(t('balanceInvalid'));
    mut.mutate({
      method: 'POST',
      path: `/accounts/${acc.id}/assertions`,
      body: { asOf: f.get('asOf'), balance },
    });
  };

  // Net worth line: plain SVG, no chart dependency. Points without a value (missing rate) leave a gap.
  const pts = (nw.data?.points ?? [])
    .filter((p) => p.netWorth !== null)
    .map((p) => ({ d: p.asOf, v: Number(p.netWorth) }));
  const lo = Math.min(...pts.map((p) => p.v)),
    hi = Math.max(...pts.map((p) => p.v));
  const x = (i: number) => (pts.length < 2 ? 150 : (i / (pts.length - 1)) * 300);
  const y = (v: number) => (hi === lo ? 40 : 75 - ((v - lo) / (hi - lo)) * 70);
  const hasGap = (nw.data?.points ?? []).some((p) => p.netWorth === null);
  const warn = [
    ...new Set([
      ...(nw.data?.points ?? []).flatMap((p) => p.missingRates),
      ...(flow.data?.missingRates ?? []),
      ...(spend.data?.missingRates ?? []),
    ]),
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <h1 className="w-full text-xl font-bold text-fg sm:me-auto sm:w-auto">{t('reportsTitle')}</h1>
        <label className="min-w-0 flex-1 text-sm sm:flex-none">
          {t('from')}
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className={denseInputClass}
          />
        </label>
        <label className="min-w-0 flex-1 text-sm sm:flex-none">
          {t('to')}
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className={denseInputClass}
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      {warn.length > 0 && (
        <p className="text-sm text-warn">{t('missingRatesWarn', { list: warn.join(', ') })}</p>
      )}

      <Collapsible id="reports.netWorth" title={t('netWorthCur', { currency: cur })}>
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
      </Collapsible>

      <AllocationSection />

      <Collapsible id="reports.cashFlow" title={t('cashFlow')}>
        <div className="table-wrap">
          <table className="stack-sm w-full text-sm font-mono tabular-nums">
            <thead>
              <tr className="text-start text-xs text-faint">
                <th>{t('month')}</th>
                <th className="text-end">{t('income')}</th>
                <th className="text-end">{t('expense')}</th>
                <th className="text-end">{t('net')}</th>
              </tr>
            </thead>
            <tbody>
              {(flow.data?.months ?? []).map((r) => (
                <tr key={r.month} className="border-t border-edge/30">
                  <td>{r.month}</td>
                  <td className="text-end">{m(r.income)}</td>
                  <td className="text-end">{m(r.expense)}</td>
                  <td className="text-end">{m(r.net)}</td>
                </tr>
              ))}
            </tbody>
            {flow.data && (
              <tfoot>
                <tr className="border-t border-edge/60 font-medium">
                  <td>{t('total')}</td>
                  <td className="text-end">{m(flow.data.totals.income)}</td>
                  <td className="text-end">{m(flow.data.totals.expense)}</td>
                  <td className="text-end">{m(flow.data.totals.net)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <p className="mt-1 text-xs text-faint">{t('cashFlowNote')}</p>
      </Collapsible>

      <IncomeSavingsSection from={from} to={to} />

      <BudgetVsActualSection />

      <ReportBuilderSection />

      <section>
        <div className="mb-1 flex items-center gap-2">
          <h2 className="font-semibold text-fg">{t('spendingBy')}</h2>
          <select
            aria-label={t('spendingBy')}
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value as typeof groupBy)}
            className="rounded-lg border border-edge/60 bg-panel px-2 py-1 text-sm text-fg outline-none focus:border-brand/60"
          >
            {['category', 'month', 'tag', 'payee'].map((g) => (
              <option key={g} value={g}>
                {t(`g_${g}`)}
              </option>
            ))}
          </select>
          <span className="ms-auto text-sm font-mono tabular-nums">
            {t('totalIncomplete', {
              value: m(spend.data?.total ?? null),
              flag: spend.data?.incomplete ? t('incompleteFlag') : '',
            })}
          </span>
        </div>
        {(spend.data?.items.length ?? 0) === 0 ? (
          <p className="text-faint">{t('noSpending')}</p>
        ) : (
          <div className="table-wrap">
            <table className="stack-sm w-full text-sm font-mono tabular-nums">
              <tbody>
                {spend.data!.items.map((i) => (
                  <tr key={i.key ?? i.name} className="border-t border-edge/30">
                    <td className={i.parentId ? 'ps-4 text-dim' : ''}>{i.name}</td>
                    <td className="text-end">{m(i.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {groupBy === 'tag' && <p className="mt-1 text-xs text-faint">{t('tagNote')}</p>}
      </section>

      <section>
        <div className="mb-1 flex items-center gap-2">
          <h2 className="font-semibold text-fg">{t('repMatrix')}</h2>
          <a
            className="ms-auto text-sm underline"
            href={`/api/v1/reports/spending-matrix.csv?${range}`}
          >
            {t('matrixCsv')}
          </a>
        </div>
        {(matrix.data?.rows.length ?? 0) === 0 ? (
          <p className="text-faint">{t('noSpending')}</p>
        ) : (
          <div className="overflow-x-auto">
            <div className="table-wrap">
              <table className="stack-sm w-full text-sm font-mono tabular-nums">
                <thead>
                  <tr className="text-start text-xs text-faint">
                    <th>{t('category')}</th>
                    {matrix.data!.months.map((mo) => (
                      <th key={mo} className="text-end">
                        {mo}
                      </th>
                    ))}
                    <th className="text-end">{t('total')}</th>
                    <th className="text-end">{t('colAvg')}</th>
                  </tr>
                </thead>
                <tbody>
                  {matrix.data!.rows.map((r) => (
                    <tr key={r.categoryId ?? 'uncat'} className="border-t border-edge/30">
                      <td>{r.name}</td>
                      {r.cells.map((v, i) => {
                        const prev = i > 0 ? BigInt(r.cells[i - 1]!) : null;
                        const cur2 = BigInt(v);
                        const delta =
                          prev !== null && prev !== 0n
                            ? Number(((cur2 - prev) * 1000n) / prev) / 10
                            : null;
                        return (
                          <td key={i} className="text-end">
                            {cur2 === 0n ? (
                              <span className="text-faint">—</span>
                            ) : (
                              <button
                                className="underline decoration-dotted"
                                onClick={() =>
                                  setCell({
                                    categoryId: r.categoryId,
                                    month: matrix.data!.months[i]!,
                                    name: r.name,
                                  })
                                }
                              >
                                {m(v)}
                              </button>
                            )}
                            {delta !== null && (
                              <div className={`text-xs ${delta > 0 ? 'text-crit' : 'text-ok'}`}>
                                {delta > 0 ? '+' : ''}
                                {delta}%
                              </div>
                            )}
                          </td>
                        );
                      })}
                      <td className="text-end font-medium">{m(r.total)}</td>
                      <td className="text-end text-dim">{m(r.average)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-edge/60 font-medium">
                    <td>{t('total')}</td>
                    {matrix.data!.totals.perMonth.map((v, i) => (
                      <td key={i} className="text-end">
                        {m(v)}
                      </td>
                    ))}
                    <td className="text-end">{m(matrix.data!.totals.grand)}</td>
                    <td className="text-end">{m(matrix.data!.totals.average)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}
        {matrix.data?.incomplete && (
          <p className="mt-1 text-xs text-faint">
            {t('incompleteFlag')}: {matrix.data.missingRates.join(', ')}
          </p>
        )}
        {cell && (
          <div className="mt-2 rounded-xl border border-edge/40 p-3">
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-sm font-medium">
                {t('drillTitle', { name: cell.name, month: cell.month })}
              </h3>
              <button className="text-xs underline" onClick={() => setCell(null)}>
                {t('close')}
              </button>
            </div>
            {(drill.data?.lines.length ?? 0) === 0 ? (
              <p className="text-sm text-faint">{t('loading')}</p>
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

      <Collapsible id="reports.budgets" title={t('budgets')}>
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
                  const over = mo.remaining.startsWith('-');
                  return (
                    <div key={mo.month} className="flex justify-between font-mono tabular-nums">
                      <span>{mo.month.slice(0, 7)}</span>
                      <span className={over ? 'text-crit' : ''}>
                        {t('budgetMonth', {
                          spent: formatMinor(mo.spent, digits(b.currency)),
                          available: formatMinor(mo.available, digits(b.currency)),
                          left: formatMinor(mo.remaining, digits(b.currency)),
                        })}
                      </span>
                    </div>
                  );
                })}
              </li>
            ))}
          </ul>
        )}
        <BudgetYearlySection />
        <ForecastSection />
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
              const cur = String(f.get('currency')).toUpperCase();
              const months = Number(f.get('suggestMonths')) || 3;
              const list = await api<{ categoryId: string; currency: string; amount: string }[]>(
                'GET',
                `/budgets/suggestions?currency=${encodeURIComponent(cur)}&months=${months}`,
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
      </Collapsible>

      <Collapsible id="reports.reconciliation" title={t('reconciliation')}>
        <ul className="divide-y divide-edge/30 text-sm">
          {(recon.data ?? []).map((a) => (
            <li key={a.accountId} className="flex justify-between py-1.5 font-mono tabular-nums">
              <span>{a.name}</span>
              <span>
                {a.latest
                  ? t('bankSays', {
                      date: a.latest.asOf,
                      asserted: formatMinor(a.latest.asserted, digits(a.currency)),
                    })
                  : t('noAssertion')}
                {a.latest && (
                  <span
                    className={
                      a.latest.difference && a.latest.difference !== '0'
                        ? 'font-medium text-crit'
                        : 'text-ok'
                    }
                  >
                    {a.latest.difference === null
                      ? '—'
                      : formatMinor(a.latest.difference, digits(a.currency))}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
        <form onSubmit={assert} className="mt-2 flex flex-wrap items-end gap-2 text-sm">
          <label>
            {t('account')}
            <select name="accountId" className={denseInputClass} required>
              {(accounts.data ?? [])
                .filter((a) => a.valuationMode === 'transactions' && !a.isArchived)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.currency})
                  </option>
                ))}
            </select>
          </label>
          <label>
            {t('asOf')}
            <input
              name="asOf"
              type="date"
              defaultValue={today()}
              className={denseInputClass}
              required
            />
          </label>
          <label>
            {t('statementBalance')}
            <input name="balance" inputMode="decimal" className={denseInputClass} required />
          </label>
          <button className={smallButtonClass}>{t('check')}</button>
        </form>
      </Collapsible>
    </div>
  );
}
