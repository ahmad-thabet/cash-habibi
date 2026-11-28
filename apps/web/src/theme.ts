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
