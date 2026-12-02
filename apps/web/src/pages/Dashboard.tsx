import { Collapsible } from './Collapsible';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type User } from '../api';
import { today } from '../dates';
import { formatMinor } from '../money';
import { DashboardWidgets } from './DashboardWidgets';
import { useDigits, type Dashboard } from './data';
import { ErrorState, ListSkeleton } from './State';

type Tone = 'brand' | 'ok' | 'warn' | 'crit';
const TONE_BG: Record<Tone, string> = {
  brand: 'bg-brand/10 text-brand',
  ok: 'bg-ok/10 text-ok',
  warn: 'bg-warn/10 text-warn',
  crit: 'bg-crit/10 text-crit',
};
const TONE_BADGE: Record<Tone, string> = {
  brand: 'badge-brand bg-brand/10 text-brand',
  ok: 'bg-ok/10 text-ok',
  warn: 'bg-warn/10 text-warn',
  crit: 'bg-crit/10 text-crit',
};

function KpiCard({
  icon,
  label,
  value,
  badge,
  tone,
  testId,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  badge: string;
  tone: Tone;
  testId?: string;
}) {
  return (
    <div className="glass-panel min-w-0 rounded-2xl p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className={`grid size-9 place-items-center rounded-xl ${TONE_BG[tone]}`}>
            {icon}
          </span>
          <span className="text-xs font-medium text-dim">{label}</span>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${TONE_BADGE[tone]}`}
        >
          {badge}
        </span>
      </div>
      <p
        dir="ltr"
        className="mt-3 text-start font-mono text-3xl font-bold tabular-nums text-fg [overflow-wrap:anywhere] sm:text-4xl"
        data-testid={testId}
      >
        {value}
      </p>
    </div>
  );
}

function SvgIcon({ d, className = 'size-4' }: { d: string; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={d} />
    </svg>
  );
}

export function DashboardPage({ user }: { user: User }) {
  const { t } = useTranslation();
  const d = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<Dashboard>('GET', '/dashboard'),
  });
  const digits = useDigits();
  const [inspectId, setInspectId] = useState<string | null>(null);
  if (d.isPending) return <ListSkeleton rows={5} />;
  if (d.isError) return <ErrorState error={d.error} onRetry={() => d.refetch()} />;
  if (d.isError)
    return (
      <p role="alert" className="text-crit">
        {t('dashLoadError')}
      </p>
    );
  const x = d.data;
  const fmt = (v: string | null, cur: string) =>
    v === null ? t('na') : `${formatMinor(v, digits(cur))} ${cur}`;
  const monthLabel = new Date(`${x.month.start}T00:00:00`).toLocaleDateString(user.locale, {
    month: 'short',
  });
  const attentionTone: Tone =
    x.overdueCount > 0 || x.needsReviewCount > 0 ? 'crit' : x.upcomingCount > 0 ? 'warn' : 'ok';

  const maxBal = Math.max(1, ...x.balancesByCurrency.map((b) => Math.abs(Number(b.balance))));
  const income = Number(x.month.income ?? 0);
  const expense = Math.abs(Number(x.month.expense ?? 0));
  const maxFlow = Math.max(1, income, expense);
  const net = income - expense;

  const alerts: { tone: Tone; title: string; sub: string }[] = [];
  if (x.overdueCount > 0)
    alerts.push({
      tone: 'crit',
      title: t('alertOverdue', { count: x.overdueCount }),
      sub: t('alertOverdueSub'),
    });
  if (x.needsReviewCount > 0)
    alerts.push({
      tone: 'warn',
      title: t('alertReview', { count: x.needsReviewCount }),
      sub: t('alertReviewSub'),
    });
  if (x.upcomingCount > 0)
    alerts.push({
      tone: 'brand',
      title: t('alertUpcoming', { count: x.upcomingCount }),
      sub: t('alertUpcomingSub'),
    });

  const accounts = x.accounts;
  const inspected = accounts.find((a) => a.accountId === inspectId) ?? accounts[0] ?? null;

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-6">
        <header>
          <h1 className="text-sm text-faint">
            {t('netWorthAsOf', { currency: user.baseCurrency, date: x.asOf })}
          </h1>
          {x.missingRates.length > 0 && (
            <p role="alert" className="mt-1 text-sm text-warn">
              {t('missingRateFor', { list: x.missingRates.join(', ') })}
            </p>
          )}
        </header>

        {/* KPI grid */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 2xl:grid-cols-4">
          <KpiCard
            icon={
              <SvgIcon d="M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18" />
            }
            label={t('netWorth')}
            value={fmt(x.netWorth, x.baseCurrency)}
            badge={x.missingRates.length ? t('badgeAction') : t('badgeOk')}
            tone={x.missingRates.length ? 'warn' : 'brand'}
            testId="net-worth"
          />
          <KpiCard
            icon={<SvgIcon d="M12 19V5M5 12l7-7 7 7" />}
            label={t('incomeMonth')}
            value={fmt(x.month.income, x.baseCurrency)}
            badge={monthLabel}
            tone="ok"
          />
          <KpiCard
            icon={<SvgIcon d="M12 5v14M19 12l-7 7-7-7" />}
            label={t('spendMonth')}
            value={fmt(x.month.expense, x.baseCurrency)}
            badge={monthLabel}
            tone="warn"
          />
          <KpiCard
            icon={
              <SvgIcon d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
            }
            label={t('upcomingOverdue')}
            value={`${x.upcomingCount} / ${x.overdueCount}`}
            badge={x.needsReviewCount > 0 ? t('badgeAction') : t('badgeOk')}
            tone={attentionTone}
          />
        </section>

        {/* Analytics bento (a div, so e2e's `section:has-text("Balances by currency")` stays unique) */}
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Balances by currency with bar chart (a <section> so e2e's section:has-text locator matches) */}
          <section className="glass-panel rounded-3xl p-5" aria-label={t('balancesByCurrency')}>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold text-fg">{t('balancesByCurrency')}</h2>
              <Link to="/accounts" className="text-xs font-semibold text-brand hover:text-fg">
                {t('viewAll')}
              </Link>
            </div>
            <div>
              <ul className="space-y-3">
                {x.balancesByCurrency.map((b) => {
                  const pct = Math.min(100, (Math.abs(Number(b.balance)) / maxBal) * 100);
                  return (
                    <li key={b.currency}>
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-mono text-xs font-semibold text-dim">
                          {b.currency}
                        </span>
                        <span className="font-mono tabular-nums text-fg">
                          {formatMinor(b.balance, digits(b.currency))}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-panel">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-brand-deep to-brand"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
                {x.balancesByCurrency.length === 0 ? (
                  <li className="text-sm text-faint">{t('noAccounts')}</li>
                ) : null}
              </ul>
            </div>
          </section>

          {/* Cash flow bars */}
          <div className="glass-panel rounded-3xl p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold text-fg">{t('cashFlow')}</h2>
              <Link
                to="/reports/cash-flow"
                search={{ from: `${today().slice(0, 8)}01`, to: today() }}
                className="text-xs font-semibold text-brand hover:text-fg"
              >
                {t('viewAll')}
              </Link>
            </div>
            <div
              className="flex h-36 items-end justify-center gap-10"
              role="img"
              aria-label={t('cashFlow')}
            >
              {[
                { v: income, c: 'bg-ok', label: t('income') },
                { v: expense, c: 'bg-warn', label: t('expense') },
              ].map((bar) => (
                <div
                  key={bar.label}
                  className="flex h-full flex-col items-center justify-end gap-2"
                >
                  <span className="font-mono text-xs tabular-nums text-dim">
                    {formatMinor(String(bar.v), digits(x.baseCurrency))}
                  </span>
                  <div
                    className={`w-14 rounded-t-lg ${bar.c}`}
                    style={{ height: `${Math.max(3, (bar.v / maxFlow) * 70)}%`, opacity: 0.85 }}
                  />
                  <span className="text-xs text-faint">{bar.label}</span>
                </div>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-edge/30 pt-4">
              <div className="rounded-xl bg-panel/70 p-3">
                <p className="text-[10px] font-medium uppercase tracking-wider text-faint">
                  {t('net')}
                </p>
                <p
                  className={`font-mono text-sm font-bold tabular-nums ${net < 0 ? 'text-crit' : 'text-ok'}`}
                >
                  {formatMinor(String(net), digits(x.baseCurrency))} {x.baseCurrency}
                </p>
              </div>
              <div className="rounded-xl bg-panel/70 p-3">
                <p className="text-[10px] font-medium uppercase tracking-wider text-faint">
                  {t('needsReview')}
                </p>
                <p
                  className={`font-mono text-sm font-bold tabular-nums ${x.needsReviewCount > 0 ? 'text-warn' : 'text-fg'}`}
                >
                  {x.needsReviewCount}
                </p>
              </div>
            </div>
          </div>
        </div>

        <DashboardWidgets user={user} />
      </div>

      {/* Right utility column: attention feed + account inspector */}
      <aside className="space-y-4">
        <Collapsible
          id="dashboard.attention"
          alert={alerts.length > 0}
          title={
            <span className="flex items-center gap-2">
              {t('attentionFeed')}
              {alerts.length > 0 ? (
                <span className="rounded-full bg-crit/10 px-2 py-0.5 font-mono text-[10px] font-bold text-crit">
                  {alerts.length}
                </span>
              ) : null}
            </span>
          }
        >
          <ul className="max-h-72 space-y-2 overflow-y-auto pe-1">
            {alerts.map((a) => (
              <li key={a.title}>
                <Link
                  to="/scheduled"
                  className={`block rounded-xl border-s-4 bg-panel/70 p-3 transition hover:bg-panel ${a.tone === 'crit' ? 'border-s-crit' : a.tone === 'warn' ? 'border-s-warn' : 'border-s-brand'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-fg">{a.title}</span>
                    {a.tone === 'crit' ? (
                      <span className="status-pulse inline-block size-1.5 rounded-full bg-crit" />
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs text-faint">{a.sub}</p>
                </Link>
              </li>
            ))}
            {alerts.length === 0 ? (
              <li className="rounded-xl border-s-4 border-s-ok bg-panel/70 p-3">
                <span className="text-sm font-medium text-fg">{t('allClear')}</span>
                <p className="mt-0.5 text-xs text-faint">{t('allClearSub')}</p>
              </li>
            ) : null}
          </ul>
        </Collapsible>

        <Collapsible
          id="dashboard.inspector"
          title={
            <span className="flex items-center gap-2">
              {t('inspector')}
              {inspected ? (
                <span className="flex items-center gap-1.5 rounded-full bg-ok/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ok">
                  <span className="inline-block size-1 rounded-full bg-ok" />
                  {t('badgeLive')}
                </span>
              ) : null}
            </span>
          }
        >
          {accounts.length > 1 ? (
            <div className="mb-4 flex flex-wrap gap-1.5">
              {accounts.map((a) => (
                <button
                  key={a.accountId}
                  onClick={() => setInspectId(a.accountId)}
                  aria-pressed={(inspected?.accountId ?? null) === a.accountId}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                    (inspected?.accountId ?? null) === a.accountId
                      ? 'bg-brand-deep text-on-brand'
                      : 'bg-panel text-dim hover:text-fg'
                  }`}
                >
                  {a.name}
                </button>
              ))}
            </div>
          ) : null}
          {inspected ? (
            <div>
              <p className="font-mono text-xs uppercase tracking-wider text-faint">
                {inspected.name}
              </p>
              <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-fg">
                {inspected.balance === null
                  ? t('na')
                  : formatMinor(inspected.balance, digits(inspected.currency))}
                <span className="ms-2 text-sm font-semibold text-faint">{inspected.currency}</span>
              </p>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-panel/70 p-3">
                  <p className="text-[10px] font-medium uppercase tracking-wider text-faint">
                    {t('currency')}
                  </p>
                  <p className="font-mono text-sm font-bold text-fg">{inspected.currency}</p>
                </div>
                <div className="rounded-xl bg-panel/70 p-3">
                  <p className="text-[10px] font-medium uppercase tracking-wider text-faint">
                    {t('navAccounts')}
                  </p>
                  <p className="font-mono text-sm font-bold text-fg">{accounts.length}</p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-edge/30 pt-4">
                <Link
                  to="/transactions"
                  className="rounded-lg border border-edge/60 px-3 py-1.5 text-xs font-medium text-sub transition hover:border-edge hover:text-fg"
                >
                  {t('viewTransactions')}
                </Link>
                <Link
                  to="/accounts"
                  className="rounded-lg border border-edge/60 px-3 py-1.5 text-xs font-medium text-sub transition hover:border-edge hover:text-fg"
                >
                  {t('navAccounts')}
                </Link>
                <Link
                  to="/reports/net-worth"
                  className="ms-auto text-xs font-semibold text-brand hover:text-fg"
                >
                  {t('viewHistory')}
                </Link>
              </div>
            </div>
          ) : (
            <p className="text-sm text-faint">{t('noAccounts')}</p>
          )}
        </Collapsible>
      </aside>
    </div>
  );
}
