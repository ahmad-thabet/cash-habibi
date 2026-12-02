import { Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { denseInputClass } from '../Field';
import { RouteTabs } from './RouteTabs';
import { useReportSearch } from './search';

/**
 * One-time migration (#340): the collapsible sections became tabs, so the saved fold state for the
 * old `reports.*` sections is stale. It is dropped on the first visit to the new shell.
 */
function useClearLegacyCollapseKeys() {
  useEffect(() => {
    try {
      const raw = localStorage.getItem('ledger.collapsed');
      if (!raw) return;
      const all: unknown = JSON.parse(raw);
      if (!all || typeof all !== 'object') return;
      const entries = Object.entries(all as Record<string, boolean>);
      const kept = entries.filter(([k]) => !k.startsWith('reports.'));
      if (kept.length !== entries.length)
        localStorage.setItem('ledger.collapsed', JSON.stringify(Object.fromEntries(kept)));
    } catch {
      /* storage blocked: the stale keys only affect fold state */
    }
  }, []);
}

/**
 * Reports shell (#340): the page title, the shared range controls bound to the URL, and the tab
 * bar. Each tab is a real route rendered in the Outlet below. The Overview tab lands in #349;
 * until then `/reports` redirects to Net worth.
 */
export function ReportsShell() {
  const { t } = useTranslation();
  useClearLegacyCollapseKeys();
  const { from, to } = useReportSearch();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const setRange = (patch: Record<string, string>) =>
    void navigate({
      to: '.',
      search: (prev: Record<string, unknown>) => ({ ...prev, ...patch }),
      replace: true,
    });
  const tabs = [
    { id: 'net-worth', to: '/reports/net-worth', label: t('netWorth') },
    { id: 'cash-flow', to: '/reports/cash-flow', label: t('cashFlow') },
    { id: 'spending', to: '/reports/spending', label: t('tabSpending') },
    { id: 'budgets', to: '/reports/budgets', label: t('budgets') },
    { id: 'custom', to: '/reports/custom', label: t('tabCustom') },
    { id: 'reconciliation', to: '/reports/reconciliation', label: t('reconciliation') },
  ];
  const active = tabs.find((x) => pathname.startsWith(x.to)) ?? tabs[0]!;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <h1 className="w-full text-xl font-bold text-fg sm:me-auto sm:w-auto">
          {t('reportsTitle')}
        </h1>
        <label className="min-w-0 flex-1 text-sm sm:flex-none">
          {t('from')}
          <input
            type="date"
            value={from}
            onChange={(e) => setRange({ from: e.target.value })}
            className={denseInputClass}
          />
        </label>
        <label className="min-w-0 flex-1 text-sm sm:flex-none">
          {t('to')}
          <input
            type="date"
            value={to}
            onChange={(e) => setRange({ to: e.target.value })}
            className={denseInputClass}
          />
        </label>
      </div>
      <RouteTabs label={t('reportsTabs')} tabs={tabs} activeTo={active.to}>
        <Outlet />
      </RouteTabs>
    </div>
  );
}
