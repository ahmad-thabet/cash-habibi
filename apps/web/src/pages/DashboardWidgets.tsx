import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage, type User } from '../api';
import { today } from '../dates';
import { formatMinor } from '../money';
import { useDigits, type Tx } from './data';

/**
 * Extra dashboard widgets (#114). To add one: add its id to DASHBOARD_WIDGETS in the API route, add a
 * component here and an entry in REGISTRY, and add its title string in en and ar. Each widget loads its own
 * data and shows its own loading, empty and error state, so one failing widget never breaks the page.
 */
type WidgetProps = { user: User };
type Fmt = (v: string, cur: string) => string;

function useFmt(): Fmt {
  const digits = useDigits();
  return (v, cur) => `${formatMinor(v, digits(cur))} ${cur}`;
}

/** Shared states for a widget query. */
function State({
  q,
  empty,
  children,
}: {
  q: { isPending: boolean; isError: boolean };
  empty: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  if (q.isPending) return <p className="text-sm text-faint">{t('loadingEllipsis')}</p>;
  if (q.isError)
    return (
      <p role="alert" className="text-sm text-crit">
        {t('widgetError')}
      </p>
    );
  if (empty) return <p className="text-sm text-faint">{t('widgetEmpty')}</p>;
  return <>{children}</>;
}

function GoalsWidget() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const q = useQuery({
    queryKey: ['dash-goals'],
    queryFn: () =>
      api<
        {
          id: string;
          name: string;
          currency: string;
          targetAmount: string;
          current: string;
          percent: number;
        }[]
      >('GET', '/goals?includeArchived=false'),
  });
  return (
    <State q={q} empty={(q.data?.length ?? 0) === 0}>
      <ul className="space-y-2 text-sm">
        {q.data?.slice(0, 5).map((g) => (
          <li key={g.id}>
            <div className="flex justify-between gap-2 text-fg">
              <span>{g.name}</span>
              <span className="text-sub">{g.percent}%</span>
            </div>
            <div
              role="progressbar"
              aria-label={g.name}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={g.percent}
              className="h-1.5 overflow-hidden rounded-full bg-white/10"
            >
              <div className="h-full bg-brand" style={{ width: `${g.percent}%` }} />
            </div>
            <p className="text-xs text-faint">
              {fmt(g.current, g.currency)} / {fmt(g.targetAmount, g.currency)}
            </p>
          </li>
        ))}
      </ul>
      <Link
        to="/goals"
        className="mt-2 inline-block text-xs text-brand underline underline-offset-2"
      >
        {t('navGoals')}
      </Link>
    </State>
  );
}

function RecentTransactionsWidget() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const q = useQuery({
    queryKey: ['dash-recent-tx'],
    queryFn: () => api<{ items: Tx[] }>('GET', '/transactions?limit=5'),
  });
  return (
    <State q={q} empty={(q.data?.items.length ?? 0) === 0}>
      <ul className="divide-y divide-edge/30 text-sm">
        {q.data?.items.map((x) => (
          <li key={x.id} className="flex justify-between gap-2 py-1">
            <span className="min-w-0 truncate text-fg">{x.description ?? t('noDescription')}</span>
            <span className="shrink-0 text-sub">
              {x.postedDate} · {fmt(x.amount, x.currency)}
            </span>
          </li>
        ))}
      </ul>
      <Link
        to="/transactions"
        className="mt-2 inline-block text-xs text-brand underline underline-offset-2"
      >
        {t('navTransactions')}
      </Link>
    </State>
  );
}

function UpcomingWidget() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const q = useQuery({
    queryKey: ['dash-upcoming'],
    queryFn: () =>
      api<{
        weeks: {
          items: { id: string; dueDate: string; expectedAmount: string; currency: string }[];
        }[];
      }>('GET', '/occurrences/upcoming?days=30'),
  });
  const items = (q.data?.weeks ?? []).flatMap((w) => w.items).slice(0, 5);
  return (
    <State q={q} empty={items.length === 0}>
      <ul className="divide-y divide-edge/30 text-sm">
        {items.map((o) => (
          <li key={o.id} className="flex justify-between gap-2 py-1">
            <span className="text-fg">{o.dueDate}</span>
            <span className="text-sub">{fmt(o.expectedAmount, o.currency)}</span>
          </li>
        ))}
      </ul>
      <Link
        to="/scheduled"
        className="mt-2 inline-block text-xs text-brand underline underline-offset-2"
      >
        {t('navScheduled')}
      </Link>
    </State>
  );
}

function SavingsRateWidget() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const to = today();
  const from = `${to.slice(0, 8)}01`;
  const q = useQuery({
    queryKey: ['dash-savings', from, to],
    queryFn: () =>
      api<{
        currency: string;
        totals: { income: string; expense: string; net: string; savingsRate: number | null };
      }>('GET', `/reports/income-savings?from=${from}&to=${to}&period=month&dividends=true`),
  });
  const x = q.data;
  return (
    <State q={q} empty={!x}>
      {x && (
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between">
            <dt className="text-sub">{t('savingsRate')}</dt>
            <dd className="font-semibold text-fg">
              {x.totals.savingsRate === null ? t('na') : `${x.totals.savingsRate}%`}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-sub">{t('incomeMonth')}</dt>
            <dd className="text-fg">{fmt(x.totals.income, x.currency)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-sub">{t('spendMonth')}</dt>
            <dd className="text-fg">{fmt(x.totals.expense, x.currency)}</dd>
          </div>
          <Link
            to="/reports/cash-flow"
            search={{ from, to }}
            className="inline-block text-xs text-brand underline underline-offset-2"
          >
            {t('viewAll')}
          </Link>
        </dl>
      )}
    </State>
  );
}

function AllocationWidget() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const q = useQuery({
    queryKey: ['dash-alloc'],
    queryFn: () =>
      api<{ baseCurrency: string; byType: { type: string; value: string; pct: string | null }[] }>(
        'GET',
        '/investments/allocation',
      ),
  });
  return (
    <State q={q} empty={(q.data?.byType.length ?? 0) === 0}>
      <Link
        to="/reports/net-worth"
        className="mb-1 inline-block text-xs text-brand underline underline-offset-2"
      >
        {t('viewAll')}
      </Link>
      <table className="w-full text-sm">
        <tbody>
          {q.data?.byType.map((b) => (
            <tr key={b.type}>
              <td className="py-0.5 text-fg">{t(`it_${b.type}`, b.type)}</td>
              <td className="py-0.5 text-end text-sub">{fmt(b.value, q.data.baseCurrency)}</td>
              <td className="w-14 py-0.5 text-end text-sub">
                {b.pct === null ? '—' : `${b.pct}%`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </State>
  );
}

const REGISTRY: Record<string, { title: string; Component: (p: WidgetProps) => ReactNode }> = {
  goals: { title: 'widgetGoals', Component: GoalsWidget },
  recentTransactions: { title: 'widgetRecent', Component: RecentTransactionsWidget },
  upcoming: { title: 'widgetUpcoming', Component: UpcomingWidget },
  savingsRate: { title: 'widgetSavings', Component: SavingsRateWidget },
  allocation: { title: 'widgetAllocation', Component: AllocationWidget },
};

interface Layout {
  widgets: string[];
  available: string[];
}

/** The user's extra widgets below the fixed dashboard, plus the controls to add, remove and reorder them. */
export function DashboardWidgets({ user }: { user: User }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const layout = useQuery({
    queryKey: ['dash-layout'],
    queryFn: () => api<Layout>('GET', '/dashboard/layout'),
  });
  const save = useMutation({
    mutationFn: (widgets: string[]) => api<Layout>('PUT', '/dashboard/layout', { widgets }),
    onSuccess: (l) => {
      setError(null);
      qc.setQueryData(['dash-layout'], l);
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  const reset = useMutation({
    mutationFn: () => api('DELETE', '/dashboard/layout'),
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ['dash-layout'] });
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  const widgets = (layout.data?.widgets ?? []).filter((id) => REGISTRY[id]);
  const available = (layout.data?.available ?? []).filter(
    (id) => REGISTRY[id] && !widgets.includes(id),
  );
  const move = (i: number, d: -1 | 1) => {
    const next = [...widgets];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j] as string, next[i] as string];
    save.mutate(next);
  };
  const btn =
    'text-xs text-brand underline underline-offset-2 disabled:opacity-40 disabled:no-underline';
  return (
    <section aria-label={t('widgetsTitle')} className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold text-fg">{t('widgetsTitle')}</h2>
        <button
          type="button"
          className={btn}
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        >
          {t(editing ? 'widgetsDone' : 'widgetsCustomize')}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      {editing && (
        <div className="glass-panel space-y-3 rounded-3xl p-4 text-sm">
          {available.length > 0 && (
            <ul className="space-y-1">
              {available.map((id) => {
                const title = t(REGISTRY[id]?.title ?? id);
                return (
                  <li key={id} className="flex items-center justify-between gap-2">
                    <span className="text-sub">{title}</span>
                    <button
                      type="button"
                      className={btn}
                      aria-label={t('widgetAddAria', { title })}
                      onClick={() => save.mutate([...widgets, id])}
                    >
                      {t('widgetAdd')}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <button
            type="button"
            className={btn}
            onClick={() => {
              if (window.confirm(t('widgetResetConfirm'))) reset.mutate();
            }}
          >
            {t('widgetReset')}
          </button>
        </div>
      )}
      {layout.isError && (
        <p role="alert" className="text-sm text-crit">
          {t('widgetError')}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {widgets.map((id) => {
          const w = REGISTRY[id];
          if (!w) return null;
          const i = widgets.indexOf(id);
          const title = t(w.title);
          return (
            <section
              key={id}
              className="glass-panel min-w-0 overflow-x-auto rounded-3xl p-5"
              aria-label={t(w.title)}
            >
              <div className="mb-3 flex items-center justify-between gap-2 border-b border-edge/40 pb-2">
                <h3 className="font-semibold text-fg">{title}</h3>
                {editing && (
                  <span className="flex gap-3">
                    <button
                      type="button"
                      className={btn}
                      disabled={i === 0}
                      aria-label={t('widgetUpAria', { title })}
                      onClick={() => move(i, -1)}
                    >
                      {t('widgetUp')}
                    </button>
                    <button
                      type="button"
                      className={btn}
                      disabled={i === widgets.length - 1}
                      aria-label={t('widgetDownAria', { title })}
                      onClick={() => move(i, 1)}
                    >
                      {t('widgetDown')}
                    </button>
                    <button
                      type="button"
                      className={btn}
                      aria-label={t('widgetRemoveAria', { title })}
                      onClick={() => save.mutate(widgets.filter((x) => x !== id))}
                    >
                      {t('widgetRemove')}
                    </button>
                  </span>
                )}
              </div>
              <w.Component user={user} />
            </section>
          );
        })}
      </div>
    </section>
  );
}
