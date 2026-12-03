import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { flushSync } from 'react-dom';
import { useEffect, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, resetCsrf } from '../api';
import { applyTheme, effectiveTheme, getTheme, setTheme, type Theme } from '../theme';
import { labelStackTables } from '../stacktables';
import { useCurrencies, type Dashboard } from './data';
import { useSwUpdate } from '../swUpdate';
import { ProfileMenu } from './ProfileMenu';
import { Onboarding } from './Onboarding';
import { QuickAdd } from './QuickAdd';
import { ErrorState, ListSkeleton } from './State';
import { ScreenLock } from './ScreenLock';

type WithVT = Document & { startViewTransition?: (cb: () => void) => void };

function Icon({ d }: { d: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-4.5 shrink-0"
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

const ICONS = {
  dashboard: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z',
  accounts: 'M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18M7 15h4',
  transactions: 'M7 10l-4 4 4 4M3 14h14M17 6l4 4-4 4M21 10H7',
  scheduled:
    'M8 2v4M16 2v4M3 8h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM12 12v4l2 2',
  investments: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  reports: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  goals:
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  people: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 14a7 7 0 0 0-7 7h14a7 7 0 0 0-7-7z',
  settings:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  import: 'M12 3v12M7 10l5 5 5-5M4 21h16',
};

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-3 px-2">
      <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-brand to-brand-deep shadow-lg shadow-brand/30">
        <svg
          viewBox="0 0 24 24"
          className="size-5 text-on-brand"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          aria-hidden
        >
          <path d="M5 19V9M10 19V5M15 19v-7M20 19H4" />
        </svg>
      </span>
      <span className="text-lg font-bold tracking-tight text-fg">Cash-habibi</span>
    </Link>
  );
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

export function Shell({ email }: { email: string }) {
  const { t } = useTranslation();
  const [theme, setThemeState] = useState<Theme>(getTheme);
  const { updateReady, applyUpdate } = useSwUpdate();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => {
    applyTheme(effectiveTheme(theme, pathname));
  }, [theme, pathname]);
  const [drawer, setDrawer] = useState(false);
  // Desktop sidebar collapse is remembered in this browser only.
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('ledger.sidebarCollapsed') === '1';
    } catch {
      return false;
    }
  });
  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem('ledger.sidebarCollapsed', next ? '1' : '0');
    } catch {
      /* private mode: the choice just is not remembered */
    }
  };
  const [q, setQ] = useState('');
  const online = useOnline();
  // Amounts are parsed with each currency's decimal places: never show a page that could guess them.
  const currencies = useCurrencies();
  const dash = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<Dashboard>('GET', '/dashboard'),
  });
  const attention = (dash.data?.needsReviewCount ?? 0) + (dash.data?.overdueCount ?? 0);
  const logout = useMutation({
    mutationFn: () => api<void>('POST', '/auth/logout'),
    onSuccess: async () => {
      resetCsrf();
      qc.setQueryData(['me'], null);
      await navigate({ to: '/login' });
    },
  });

  const vtGo = (to: string) => (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    const doc = document as WithVT;
    if (!doc.startViewTransition) return;
    e.preventDefault();
    setDrawer(false);
    doc.startViewTransition(() => {
      flushSync(() => {
        void navigate({ to });
      });
    });
  };

  const search = (e: React.FormEvent) => {
    e.preventDefault();
    const term = q.trim();
    void navigate({ to: '/transactions', search: term ? { q: term } : {} });
    setQ('');
  };

  const nav: { to: string; label: string; icon: string; badge?: number }[] = [
    { to: '/', label: t('navDashboard'), icon: ICONS.dashboard },
    { to: '/accounts', label: t('navAccounts'), icon: ICONS.accounts },
    { to: '/transactions', label: t('navTransactions'), icon: ICONS.transactions },
    { to: '/scheduled', label: t('navScheduled'), icon: ICONS.scheduled, badge: attention },
    { to: '/investments', label: t('navInvestments'), icon: ICONS.investments },
    { to: '/reports', label: t('navReports'), icon: ICONS.reports },
    { to: '/goals', label: t('navGoals'), icon: ICONS.goals },
    { to: '/loans', label: t('navLoans'), icon: ICONS.accounts },
    { to: '/shared', label: t('navShared'), icon: ICONS.accounts },
    { to: '/activity', label: t('navActivity'), icon: ICONS.scheduled },
    { to: '/people', label: t('navPeople'), icon: ICONS.people },
    { to: '/settings', label: t('navSettings'), icon: ICONS.settings },
    { to: '/import', label: t('navImport'), icon: ICONS.import },
  ];

  const groups: { label: string; to: string[] }[] = [
    { label: t('navGroupOverview'), to: ['/'] },
    { label: t('navGroupMoney'), to: ['/accounts', '/transactions', '/scheduled', '/loans'] },
    { label: t('navGroupPlan'), to: ['/investments', '/reports', '/goals'] },
    { label: t('navGroupShare'), to: ['/shared', '/activity', '/people'] },
    { label: t('navGroupManage'), to: ['/import', '/settings'] },
  ];
  const navList = (
    <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-4">
      {groups.map((g) => (
        <div key={g.label} role="group" aria-label={g.label} className="flex flex-col gap-1">
          <p aria-hidden className="px-3 pb-1 pt-5 text-xs font-semibold text-faint first:pt-0">
            {g.label}
          </p>
          {nav
            .filter((n) => g.to.includes(n.to))
            .map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={vtGo(item.to)}
                activeOptions={{ exact: item.to === '/' }}
                className="group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-dim transition hover:bg-white/5 hover:text-fg"
                activeProps={{
                  className: 'bg-brand/10 text-fg shadow-[0_0_24px_rgba(59,130,246,0.18)]',
                }}
              >
                <span className="absolute inset-s-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-full bg-brand opacity-0 transition group-data-[status=active]:opacity-100" />
                <Icon d={item.icon} />
                <span className="flex-1">{item.label}</span>
                {item.badge ? (
                  <span className="rounded-full bg-crit/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
                    {item.badge}
                  </span>
                ) : null}
              </Link>
            ))}
        </div>
      ))}
    </nav>
  );

  const here = nav.find((n) => n.to !== '/' && pathname.startsWith(n.to));
  const crumbs = here ? (
    <nav aria-label={t('breadcrumb')} className="mb-3 text-xs text-faint">
      <ol className="flex items-center gap-2">
        <li>
          <Link to="/" onClick={vtGo('/')} className="hover:text-fg">
            {t('navDashboard')}
          </Link>
        </li>
        <li aria-hidden="true" className="rtl:rotate-180">
          ›
        </li>
        <li aria-current="page" className="text-dim">
          {here.label}
        </li>
      </ol>
    </nav>
  ) : null;

  const profile = (
    <div className="border-t border-edge/40 p-4">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand/15 text-sm font-bold text-brand">
          {email.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-fg">{email}</p>
          <p className="font-mono text-[10px] uppercase tracking-wider text-faint">
            {t('ownerRole')}
          </p>
        </div>
        <Link
          to="/settings"
          onClick={vtGo('/settings')}
          aria-label={t('profileSettings')}
          title={t('profileSettings')}
          className="rounded-lg border border-edge/60 p-2 text-dim transition hover:text-fg"
        >
          <svg
            viewBox="0 0 24 24"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            aria-hidden
          >
            <path d={ICONS.settings} />
          </svg>
        </Link>
        <ScreenLock />
      <ProfileMenu
          theme={theme}
          onToggleTheme={() => {
            const next: Theme = theme === 'dark' ? 'light' : 'dark';
            setTheme(next);
            setThemeState(next);
          }}
          onSignOut={() => logout.mutate()}
          onNavigate={() => setDrawer(false)}
        />
      </div>
    </div>
  );

  // Phone card layout for tables: keep cell labels in step with the header row as rows change.
  useEffect(() => {
    const main = document.getElementById('main-content');
    if (!main) return;
    const run = () => labelStackTables(main);
    run();
    const obs = new MutationObserver(run);
    obs.observe(main, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, [pathname]);

  // On navigation: move focus to the page heading and put it in the document title.
  useEffect(() => {
    const id = window.setTimeout(() => {
      const h = document.querySelector<HTMLElement>('main h1');
      if (h) {
        h.tabIndex = -1;
        h.focus({ preventScroll: true });
        document.title = `${h.textContent ?? ''} · Cash-habibi`.trim();
      }
    }, 50);
    return () => window.clearTimeout(id);
  }, [pathname]);

  return (
    <div className="flex min-h-screen pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-brand focus:px-4 focus:py-2 focus:text-ink"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        {t('skipToContent')}
      </a>
      {/* Phone bottom tab bar: main destinations plus More (opens the full menu) */}
      <Onboarding />
      <QuickAdd />
      <nav
        aria-label={t('mainNavigation')}
        className="fixed inset-x-0 bottom-0 z-30 flex border-t border-edge/40 bg-panel/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
      >
        {nav.slice(0, 4).map((item) => (
          <Link
            key={item.to}
            to={item.to}
            onClick={vtGo(item.to)}
            activeOptions={{ exact: item.to === '/' }}
            className="relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium text-dim"
            activeProps={{ className: 'text-brand' }}
          >
            <Icon d={item.icon} />
            <span className="max-w-full truncate">{item.label}</span>
            {item.badge ? (
              <span className="absolute end-1/4 top-1.5 size-2 rounded-full bg-crit" aria-hidden />
            ) : null}
          </Link>
        ))}
        <button
          onClick={() => setDrawer(true)}
          aria-haspopup="dialog"
          className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium text-dim"
        >
          <Icon d="M4 6h16M4 12h16M4 18h16" />
          <span>{t('navMore')}</span>
        </button>
      </nav>
      {/* Desktop sidebar */}
      <aside
        className={`vt-nav sticky top-0 hidden h-screen w-[280px] shrink-0 flex-col border-e border-edge/40 bg-panel/60 ${collapsed ? '' : 'lg:flex'}`}
      >
        <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-5">
          <Logo />
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={t('navCollapse')}
            title={t('navCollapse')}
            className="rounded-lg border border-edge/60 p-2 text-dim transition hover:text-fg"
          >
            <svg
              viewBox="0 0 24 24"
              className="size-4 rtl:rotate-180"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
        </div>
        {navList}
        {profile}
      </aside>

      {/* Tablet icon rail (768 to 1279px) */}
      <aside
        aria-label={t('mainNavigation')}
        className={`vt-nav sticky top-0 hidden h-screen w-16 shrink-0 flex-col items-center gap-1 border-e border-edge/40 bg-panel/60 py-4 md:flex ${collapsed ? '' : 'lg:hidden'}`}
      >
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label={t('navExpand')}
          title={t('navExpand')}
          className="mb-2 hidden size-11 place-items-center rounded-xl text-dim transition hover:bg-white/5 hover:text-fg lg:grid"
        >
          <svg
            viewBox="0 0 24 24"
            className="size-4 rtl:rotate-180"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
        {nav.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            onClick={vtGo(item.to)}
            activeOptions={{ exact: item.to === '/' }}
            title={item.label}
            className="relative grid size-11 place-items-center rounded-xl text-dim transition hover:bg-white/5 hover:text-fg"
            activeProps={{ className: 'bg-brand/10 text-fg' }}
          >
            <Icon d={item.icon} />
            <span className="sr-only">{item.label}</span>
            {item.badge ? (
              <span className="absolute end-1.5 top-1.5 size-2 rounded-full bg-crit" aria-hidden />
            ) : null}
          </Link>
        ))}
      </aside>

      {/* Mobile drawer */}
      {drawer ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setDrawer(false)}
          />
          <aside className="vt-nav absolute inset-y-0 start-0 flex w-[280px] flex-col border-e border-edge/40 bg-panel">
            <div className="flex items-center justify-between px-4 pb-2 pt-5">
              <Logo />
              <button
                onClick={() => setDrawer(false)}
                aria-label={t('closeMenu')}
                className="rounded-lg p-2 text-dim hover:text-fg"
              >
                <svg
                  viewBox="0 0 16 16"
                  className="size-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden
                >
                  <path d="M4 4l8 8M12 4l-8 8" strokeLinecap="round" />
                </svg>
              </button>
            </div>
            {navList}
            {profile}
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Toolbar */}
        <header className="vt-toolbar sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-edge/40 bg-ink/80 px-4 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => setDrawer(true)}
              aria-label={t('openMenu')}
              className="rounded-lg border border-edge/60 p-2 text-dim transition hover:text-fg lg:hidden"
            >
              <svg
                viewBox="0 0 24 24"
                className="size-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden
              >
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <form onSubmit={search} role="search" className="hidden sm:block">
              <div className="relative">
                <svg
                  viewBox="0 0 24 24"
                  className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-3.5-3.5" />
                </svg>
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  aria-label={t('searchGlobal')}
                  placeholder={t('searchGlobal')}
                  className="w-60 rounded-lg border border-edge/40 bg-panel py-2 pe-3 ps-9 text-sm text-fg placeholder:text-faint outline-none transition focus:border-brand focus:ring-2 focus:ring-brand xl:w-96"
                />
              </div>
            </form>
            {/* Light/dark toggle; the language lives in Settings now. */}
            <button
              onClick={() => {
                const next: Theme = theme === 'dark' ? 'light' : 'dark';
                setTheme(next);
                setThemeState(next);
              }}
              aria-label={t('themeToggle')}
              aria-pressed={theme === 'light'}
              className="rounded-lg border border-edge/60 p-2 text-dim transition hover:text-fg"
            >
              {theme === 'dark' ? (
                <svg
                  viewBox="0 0 24 24"
                  className="size-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  aria-hidden
                >
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
                </svg>
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  className="size-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
                </svg>
              )}
            </button>
          </div>
          <div className="flex items-center gap-4">
            <span
              className={`hidden items-center gap-2 font-mono text-xs tracking-wider sm:flex ${online ? 'text-ok' : 'text-crit'}`}
            >
              <span
                className={`inline-block size-1.5 rounded-full bg-current ${online ? '' : 'status-pulse'}`}
              />
              {online ? t('statusLive') : t('statusOffline')}
            </span>
            <Link
              to="/scheduled"
              onClick={vtGo('/scheduled')}
              aria-label={t('notifications')}
              className="relative rounded-lg border border-edge/60 p-2 text-dim transition hover:text-fg"
            >
              <svg
                viewBox="0 0 24 24"
                className="size-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              </svg>
              {attention > 0 ? (
                <span className="pulse-dot absolute -end-0.5 -top-0.5 size-2 rounded-full bg-brand" />
              ) : null}
            </Link>
          </div>
        </header>

        {!online && (
          <div
            role="status"
            className="border-b border-warn/40 bg-warn/10 px-4 py-2 text-sm text-warn"
          >
            {t('offlineBanner')}
          </div>
        )}

        {updateReady && (
          <div
            role="status"
            className="flex items-center gap-3 border-b border-edge/40 bg-edge/10 px-4 py-2 text-sm text-fg"
          >
            <span>{t('swUpdateAvailable')}</span>
            <button
              className="rounded-lg border border-edge/60 px-2.5 py-1 text-xs text-sub transition hover:border-edge hover:text-fg"
              onClick={applyUpdate}
            >
              {t('swUpdateReload')}
            </button>
          </div>
        )}

        {/* Workspace */}
        <main id="main-content" tabIndex={-1} className="vt-main min-w-0 flex-1 outline-none">
          <div key={pathname} className="page-enter mx-auto w-full max-w-7xl p-4 sm:p-6 lg:p-8">
            {crumbs}
            {currencies.data ? (
              <Outlet />
            ) : currencies.isError ? (
              <ErrorState error={currencies.error} onRetry={() => void currencies.refetch()} />
            ) : (
              <ListSkeleton />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
