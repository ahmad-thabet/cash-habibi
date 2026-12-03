import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
  Navigate,
  RouterProvider,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
} from '@tanstack/react-router';
import '@fontsource/plus-jakarta-sans/latin-400.css';
import '@fontsource/plus-jakarta-sans/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-700.css';
import '@fontsource/plus-jakarta-sans/latin-800.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-600.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-700.css';
import { StrictMode, Suspense, lazy, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { useTranslation } from 'react-i18next';
import { fetchMe } from './api';
import { setLanguage, type Lang } from './i18n';
import { applyTheme, getTheme } from './theme';
import './i18n';
import './index.css';
import { ToastProvider } from './toast';
import { PrivacyProvider } from './pages/privacy';
import { AccountsPage } from './pages/Accounts';
import { DashboardPage } from './pages/Dashboard';
import { ImportPage } from './pages/Import';
import { GoalsPage } from './pages/Goals';
import { LoansPage } from './pages/Loans';
import { ActivityPage } from './pages/Activity';
import { SharedPage } from './pages/Shared';
import { ReportsShell } from './pages/reports/ReportsShell';
import { OverviewTab } from './pages/reports/OverviewTab';
import { NetWorthTab } from './pages/reports/NetWorthTab';
import { CashFlowTab } from './pages/reports/CashFlowTab';
import { SpendingTab } from './pages/reports/SpendingTab';
import { BudgetsTab } from './pages/reports/BudgetsTab';
import { CustomTab } from './pages/reports/CustomTab';
import { ReconciliationTab } from './pages/reports/ReconciliationTab';
import { parseReportSearch, type ReportSearch } from '@cash-habibi/core';
import { PeoplePage } from './pages/People';
import { SettingsPage } from './pages/Settings';
import { InvestmentsPage } from './pages/Investments';
import { ScheduledPage } from './pages/Scheduled';
import { Shell } from './pages/Shell';
import { TransactionsPage } from './pages/Transactions';
import { AcceptInvitePage } from './pages/AcceptInvite';
import { LoginPage } from './pages/Login';
import { SetupPage } from './pages/Setup';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
});

const Landing = lazy(() => import('./pages/Landing'));
const Styleguide = import.meta.env.DEV ? lazy(() => import('./pages/Styleguide')) : null;
const DevCharts = import.meta.env.DEV ? lazy(() => import('./pages/DevCharts')) : null;

function Protected() {
  const { t } = useTranslation();
  const me = useQuery({ queryKey: ['me'], queryFn: fetchMe });
  useEffect(() => {
    const lng = me.data?.locale;
    if (lng === 'ar' || lng === 'en') void setLanguage(lng as Lang);
  }, [me.data?.locale]);
  if (me.isPending) return <p className="p-6">{t('loading')}</p>;
  if (!me.data)
    return window.location.pathname === '/' ? (
      <Suspense fallback={<p className="p-6">{t('loading')}</p>}>
        <Landing />
      </Suspense>
    ) : (
      <Navigate to="/login" />
    );
  return <Shell email={me.data.email} />;
}

function Dash() {
  const me = useQuery({ queryKey: ['me'], queryFn: fetchMe });
  return me.data ? <DashboardPage user={me.data} /> : null;
}

const root = createRootRoute({ component: Outlet });
const routeTree = root.addChildren([
  (() => {
    const shell = createRoute({ getParentRoute: () => root, id: 'shell', component: Protected });
    return shell.addChildren([
      createRoute({ getParentRoute: () => shell, path: '/', component: Dash }),
      createRoute({ getParentRoute: () => shell, path: '/accounts', component: AccountsPage }),
      createRoute({
        getParentRoute: () => shell,
        path: '/transactions',
        component: TransactionsPage,
        validateSearch: (search: Record<string, unknown>): { q?: string } =>
          typeof search.q === 'string' && search.q ? { q: search.q } : {},
      }),
      createRoute({ getParentRoute: () => shell, path: '/scheduled', component: ScheduledPage }),
      createRoute({ getParentRoute: () => shell, path: '/import', component: ImportPage }),
      createRoute({
        getParentRoute: () => shell,
        path: '/investments',
        component: InvestmentsPage,
      }),
      (() => {
        // #340: route-based reports tabs under a shared shell; /reports redirects to the first tab.
        const reports = createRoute({
          getParentRoute: () => shell,
          path: '/reports',
          component: ReportsShell,
          validateSearch: (search: Record<string, unknown>): ReportSearch =>
            parseReportSearch(search),
        });
        return reports.addChildren([
          createRoute({
            getParentRoute: () => reports,
            path: '/',
            component: () => (
              <Navigate to="/reports/overview" search={(prev: Record<string, unknown>) => prev} replace />
            ),
          }),
          createRoute({ getParentRoute: () => reports, path: '/overview', component: OverviewTab }),
          createRoute({ getParentRoute: () => reports, path: '/net-worth', component: NetWorthTab }),
          createRoute({ getParentRoute: () => reports, path: '/cash-flow', component: CashFlowTab }),
          createRoute({ getParentRoute: () => reports, path: '/spending', component: SpendingTab }),
          createRoute({ getParentRoute: () => reports, path: '/budgets', component: BudgetsTab }),
          createRoute({ getParentRoute: () => reports, path: '/custom', component: CustomTab }),
          // #347: stable per-saved-report URLs.
          createRoute({
            getParentRoute: () => reports,
            path: '/custom/$reportId',
            component: CustomTab,
          }),
          createRoute({
            getParentRoute: () => reports,
            path: '/reconciliation',
            component: ReconciliationTab,
          }),
        ]);
      })(),
      createRoute({ getParentRoute: () => shell, path: '/goals', component: GoalsPage }),
      createRoute({ getParentRoute: () => shell, path: '/loans', component: LoansPage }),
      createRoute({ getParentRoute: () => shell, path: '/activity', component: ActivityPage }),
      createRoute({ getParentRoute: () => shell, path: '/shared', component: SharedPage }),
      createRoute({ getParentRoute: () => shell, path: '/people', component: PeoplePage }),
      createRoute({ getParentRoute: () => shell, path: '/settings', component: SettingsPage }),
    ]);
  })(),
  ...(Styleguide
    ? [
        createRoute({
          getParentRoute: () => root,
          path: '/styleguide',
          component: () => (
            <Suspense fallback={null}>
              <Styleguide />
            </Suspense>
          ),
        }),
      ]
    : []),
      ...(DevCharts
    ? [
        createRoute({
          getParentRoute: () => root,
          path: '/dev/charts',
          component: () => (
            <Suspense fallback={null}>
              <DevCharts />
            </Suspense>
          ),
        }),
      ]
    : []),
  createRoute({ getParentRoute: () => root, path: '/login', component: LoginPage }),
  createRoute({ getParentRoute: () => root, path: '/setup', component: SetupPage }),
  createRoute({ getParentRoute: () => root, path: '/invite/$token', component: AcceptInvitePage }),
]);
const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

applyTheme(getTheme()); // before first paint, so the saved/OS theme never flashes

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <PrivacyProvider>
          <RouterProvider router={router} />
        </PrivacyProvider>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener(
    'load',
    () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined),
  );
}
