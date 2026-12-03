import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { periodChange, reportQueryString } from '@cash-habibi/core';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { bidi } from '../../charts/summary';
import { formatMinor } from '../../money';
import { useDigits } from '../data';
import { ReportBanner } from './ReportBanner';
import { useReportSearch } from './search';

/**
 * One summary card (#349). Each card owns its query, so a slow or failing report never blocks the
 * others, and links to its tab with the shared window already in the URL. No balances or widgets
 * from the Dashboard are repeated here.
 */
function Card({
  title,
  to,
  query,
  empty,
  emptyText,
  children,
}: {
  title: string;
  to: '/reports/net-worth' | '/reports/cash-flow' | '/reports/spending' | '/reports/budgets';
  query: { isPending: boolean; isError: boolean };
  empty: boolean;
  emptyText: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { from, to: end, currency } = useReportSearch();
  return (
    <section className="rounded-2xl border border-edge/40 p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="font-semibold text-fg">{title}</h2>
        <Link
          to={to}
          search={{ from, to: end, ...(currency ? { currency } : {}) }}
          className="text-sm underline"
          aria-label={`${t('ovViewDetails')}: ${title}`}
        >
          {t('ovViewDetails')}
        </Link>
      </div>
      {query.isPending ? (
        <p className="text-sm text-faint">{t('loadingEllipsis')}</p>
      ) : query.isError ? (
        <p role="alert" className="text-sm text-crit">
          {t('widgetError')}
        </p>
      ) : empty ? (
        <p className="text-sm text-faint">{emptyText}</p>
      ) : (
        children
      )}
    </section>
  );
}

function useFmt() {
  const digits = useDigits();
  return (v: string, cur: string) => bidi(`${formatMinor(v, digits(cur))} ${cur}`);
}

function NetWorthCard() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const { from, to, currency } = useReportSearch();
  const q = useQuery({
    queryKey: ['rep-nw', from, to, currency ?? null],
    queryFn: () =>
      api<{
        currency: string;
        points: { netWorth: string | null; missingRates: string[]; unpricedPositions: number }[];
      }>('GET', `/reports/net-worth?${reportQueryString({ from, to, currency })}&interval=week`),
  });
  const pts = q.data?.points ?? [];
  const change = periodChange(pts.map((p) => p.netWorth));
  const cur = q.data?.currency ?? currency ?? 'USD';
  return (
    <Card
      title={t('netWorth')}
      to="/reports/net-worth"
      query={q}
      empty={change === null}
      emptyText={t('noDataRange')}
    >
      {change && (
        <>
          <ReportBanner
            missingRates={pts.flatMap((p) => p.missingRates)}
            unpricedPositions={Math.max(0, ...pts.map((p) => p.unpricedPositions))}
          />
          <p className="text-sm text-sub">
            {change.pct === null
              ? t('nwChangeNoPct', { value: fmt(change.change, cur) })
              : t('nwChange', { value: fmt(change.change, cur), pct: bidi(`${change.pct}%`) })}
          </p>
        </>
      )}
    </Card>
  );
}

function CashFlowCard() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const { from, to, currency } = useReportSearch();
  const q = useQuery({
    queryKey: ['rep-flow', from, to, currency ?? null, 'month', true],
    queryFn: () =>
      api<{
        currency: string;
        missingRates: string[];
        periods: unknown[];
        totals: { income: string; expense: string; net: string; savingsRate: number | null };
      }>('GET', `/reports/income-savings?${reportQueryString({ from, to, currency })}&period=month&dividends=true`),
  });
  const d = q.data;
  return (
    <Card
      title={t('cashFlow')}
      to="/reports/cash-flow"
      query={q}
      empty={!d || d.periods.length === 0}
      emptyText={t('noIncome')}
    >
      {d && (
        <>
          <ReportBanner missingRates={d.missingRates} />
          <p className="text-sm text-sub">
            {t('ovIncomeExpense', {
              income: fmt(d.totals.income, d.currency),
              expense: fmt(d.totals.expense, d.currency),
            })}
          </p>
          <p className="text-sm text-sub">
            {t('ovSavingsRate', {
              rate: d.totals.savingsRate === null ? t('na') : `${d.totals.savingsRate.toFixed(1)}%`,
            })}
          </p>
        </>
      )}
    </Card>
  );
}

function SpendingCard() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const { from, to, currency } = useReportSearch();
  const q = useQuery({
    queryKey: ['rep-spend', from, to, currency ?? null, 'category'],
    queryFn: () =>
      api<{
        currency: string;
        total: string;
        missingRates: string[];
        items: { key: string | null; name: string; total: string; parentId?: string | null }[];
      }>('GET', `/reports/spending?${reportQueryString({ from, to, currency })}&groupBy=category`),
  });
  const d = q.data;
  const top = (d?.items ?? [])
    .filter((i) => !i.parentId)
    .reduce<{ name: string; total: string } | null>(
      (best, i) => (best === null || BigInt(i.total) > BigInt(best.total) ? i : best),
      null,
    );
  return (
    <Card
      title={t('tabSpending')}
      to="/reports/spending"
      query={q}
      empty={!d || top === null}
      emptyText={t('noSpending')}
    >
      {d && top && (
        <>
          <ReportBanner missingRates={d.missingRates} />
          <p className="text-sm text-sub">
            {t('ovTopCategory', { name: top.name, value: fmt(top.total, d.currency) })}
          </p>
          <p className="text-sm text-sub">{t('ovSpendTotal', { value: fmt(d.total, d.currency) })}</p>
        </>
      )}
    </Card>
  );
}

function BudgetsCard() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const { to } = useReportSearch();
  const month = to.slice(0, 7);
  const q = useQuery({
    queryKey: ['rep-bva', month],
    queryFn: () =>
      api<{
        currency: string;
        incomplete: boolean;
        missingRates: string[];
        rows: { budget: string | null; percentUsed: number | null }[];
        totals: { budget: string; actual: string; percentUsed: number | null };
      }>('GET', `/reports/budget-vs-actual?month=${month}`),
  });
  const d = q.data;
  const budgeted = (d?.rows ?? []).filter((r) => r.budget !== null);
  const over = budgeted.filter((r) => (r.percentUsed ?? 0) > 100).length;
  return (
    <Card
      title={t('budgets')}
      to="/reports/budgets"
      query={q}
      empty={!d || budgeted.length === 0}
      emptyText={t('ovBudgetsEmpty')}
    >
      {d && (
        <>
          <ReportBanner missingRates={d.missingRates} />
          <p className="text-sm text-sub">
            {t('ovBudgetUsed', {
              spent: fmt(d.totals.actual, d.currency),
              budget: fmt(d.totals.budget, d.currency),
              month,
            })}
          </p>
          <p className="text-sm text-sub">
            {over > 0 ? `⚠ ${t('ovBudgetOver', { count: over })}` : t('ovBudgetOk')}
          </p>
        </>
      )}
    </Card>
  );
}

/** Overview tab (#349): "how am I doing over this period?" from existing report endpoints. */
export function OverviewTab() {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <NetWorthCard />
      <CashFlowCard />
      <SpendingCard />
      <BudgetsCard />
    </div>
  );
}
