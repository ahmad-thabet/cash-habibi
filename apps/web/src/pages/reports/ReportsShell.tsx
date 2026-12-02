import { Outlet, useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { RangeControls } from './RangeControls';
import { RouteTabs } from './RouteTabs';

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
 * Reports shell (#340): the page title, the shared range and currency controls bound to the URL
 * (#341), and the tab bar. Each tab is a real route rendered in the Outlet below. Overview (#349) is the
 * first tab and the target of `/reports`.
 */
export function ReportsShell() {
  const { t } = useTranslation();
  useClearLegacyCollapseKeys();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const tabs = [
    { id: 'overview', to: '/reports/overview', label: t('tabOverview') },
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
        <RangeControls />
      </div>
      <RouteTabs label={t('reportsTabs')} tabs={tabs} activeTo={active.to}>
        <Outlet />
      </RouteTabs>
    </div>
  );
}
