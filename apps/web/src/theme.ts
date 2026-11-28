/** Light/dark theme. The choice is stored per browser; the default follows the OS preference. */
export type Theme = 'light' | 'dark';
const KEY = 'ledger.theme';

export const getTheme = (): Theme => {
  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  }
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: light)').matches
    ? 'light'
    : 'dark';
};

/** Flips <html data-theme>, which swaps the token values in index.css. */
export const applyTheme = (theme: Theme): void => {
  if (typeof document !== 'undefined') document.documentElement.dataset['theme'] = theme;
};

export const setTheme = (theme: Theme): void => {
  if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, theme);
  applyTheme(theme);
};

/** Optional per-page overrides, stored per browser as a map of page key to theme. */
export type PageThemes = Record<string, Theme>;
const PAGE_KEY = 'ledger.pageThemes';

export const getPageThemes = (): PageThemes => {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = JSON.parse(localStorage.getItem(PAGE_KEY) ?? '{}') as unknown;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw as Record<string, unknown>).filter(
        (e): e is [string, Theme] => e[1] === 'light' || e[1] === 'dark',
      ),
    );
  } catch {
    return {};
  }
};

/** Sets or clears (null) one page's override and persists the map. */
export const setPageTheme = (page: string, theme: Theme | null): void => {
  const map = getPageThemes();
  if (theme === null) delete map[page];
  else map[page] = theme;
  if (typeof localStorage !== 'undefined') localStorage.setItem(PAGE_KEY, JSON.stringify(map));
};

/** Page key from a pathname: '/' -> 'dash', '/transactions/...' -> 'transactions'. */
export const pageKey = (pathname: string): string => pathname.split('/')[1] || 'dash';

/** The theme a page renders with: its own override when set, else the global choice. */
export const effectiveTheme = (global: Theme, pathname: string): Theme =>
  getPageThemes()[pageKey(pathname)] ?? global;
