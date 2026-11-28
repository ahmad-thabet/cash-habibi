import { beforeEach, describe, expect, it } from 'vitest';
import { effectiveTheme, getPageThemes, pageKey, setPageTheme } from './theme';

describe('per-page theme overrides', () => {
  beforeEach(() => localStorage.clear());

  it('follows the global theme unless a page overrides it', () => {
    expect(effectiveTheme('dark', '/transactions')).toBe('dark');
    setPageTheme('transactions', 'light');
    expect(effectiveTheme('dark', '/transactions')).toBe('light');
    expect(effectiveTheme('dark', '/reports')).toBe('dark');
  });

  it('clears an override with null and ignores junk in storage', () => {
    setPageTheme('reports', 'light');
    setPageTheme('reports', null);
    expect(getPageThemes()).toEqual({});
    localStorage.setItem('ledger.pageThemes', '{"accounts":"neon","x":[1]}');
    expect(getPageThemes()).toEqual({});
    localStorage.setItem('ledger.pageThemes', 'not json');
    expect(getPageThemes()).toEqual({});
  });

  it('maps paths to page keys', () => {
    expect(pageKey('/')).toBe('dash');
    expect(pageKey('/transactions')).toBe('transactions');
    expect(pageKey('/people/abc')).toBe('people');
  });
});
