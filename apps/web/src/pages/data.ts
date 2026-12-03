import { useQuery } from '@tanstack/react-query';
import { api, ApiError, fetchMe } from '../api';
import { formatDate } from '../dates';

export interface Account {
  id: string;
  name: string;
  type: string;
  currency: string;
  valuationMode: string;
  openingBalance: string;
  openingDate: string;
  isArchived: boolean;
  isDemo?: boolean;
  includeInNetWorth: boolean;
}
export interface Currency {
  code: string;
  name: string;
  symbol: string | null;
  minorUnit: number;
}
export interface Category {
  id: string;
  name: string;
  kind: string;
  parentId: string | null;
  isArchived: boolean;
}
export interface Tx {
  id: string;
  accountId: string;
  currency: string;
  amount: string;
  postedDate: string;
  kind: string;
  status: string;
  categoryId: string | null;
  description: string | null;
  transferId: string | null;
  transferRole: string | null;
  splits: unknown[];
}
export interface Dashboard {
  asOf: string;
  baseCurrency: string;
  netWorth: string | null;
  missingRates: string[];
  balancesByCurrency: { currency: string; balance: string }[];
  accounts: { accountId: string; name: string; currency: string; balance: string | null }[];
  month: { start: string; income: string | null; expense: string | null };
  upcomingCount: number;
  overdueCount: number;
  needsReviewCount: number;
}

export interface Named {
  id: string;
  name: string;
}
export const useTags = () =>
  useQuery({ queryKey: ['tags'], queryFn: () => api<Named[]>('GET', '/tags') });

export const useAccounts = (includeArchived = false) =>
  useQuery({
    queryKey: ['accounts', { includeArchived }],
    queryFn: () =>
      api<Account[]>('GET', includeArchived ? '/accounts?includeArchived=true' : '/accounts'),
  });
export const useCurrencies = () =>
  useQuery({
    queryKey: ['currencies'],
    queryFn: () => api<Currency[]>('GET', '/currencies'),
    staleTime: Infinity,
  });
/** Currencies for pickers: only the user's selected ones once any are chosen in Settings. */
export const usePickerCurrencies = () =>
  useQuery({
    queryKey: ['currencies', 'picker'],
    queryFn: () => api<Currency[]>('GET', '/currencies?selectedOnly=true'),
  });
export const useCategories = () =>
  useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('GET', '/categories') });

export interface ImportRule {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  matchField: string;
  matchType: string;
  pattern: string;
  /** What the rule does when it matches (#388). */
  action: 'category' | 'tag' | 'payee' | 'split';
  categoryId: string | null;
  tagId: string | null;
  payeeId: string | null;
  splitSpec: { categoryId: string; percent: number }[] | null;
  /** Id of the earlier enabled rule that already covers this one (#94). */
  shadowedBy: string | null;
}
/** One row of the saved-rules dry-run preview (#388). */
export interface RuleDryRunMatch {
  id: string;
  postedDate: string;
  description: string | null;
  payee: string | null;
  amount: string;
  currency: string;
  before: { category: string | null; payee: string | null; tags: string[] };
  after: {
    ruleId: string;
    ruleName: string;
    action: string;
    category: string | null;
    payee: string | null;
    tag: string | null;
    splits: { category: string; amount: string }[];
  };
}
export interface RuleDryRunResult {
  scanned: number;
  matches: RuleDryRunMatch[];
}
/** Import categorization rules (#76/#77). `null` means IMPORT_RULES_ENABLED is off on the server. */
export const useImportRules = () =>
  useQuery({
    queryKey: ['import-rules'],
    queryFn: () =>
      api<ImportRule[]>('GET', '/import-rules').catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }),
    staleTime: 60_000,
  });

/** The signed-in user's date display format (#392); ISO until /me loads. */
export function useDateFmt(): (iso: string) => string {
  const me = useQuery({ queryKey: ['me'], queryFn: fetchMe });
  const fmt = me.data?.dateFormat ?? 'ymd';
  return (iso) => formatDate(iso, fmt);
}

export function useDigits(): (code: string) => number {
  const cur = useCurrencies();
  const m = new Map((cur.data ?? []).map((c) => [c.code, c.minorUnit]));
  return (code) => m.get(code) ?? 2;
}
