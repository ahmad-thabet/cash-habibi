import type { ApiClient } from '@cash-habibi/api-client';
import { money, type Money } from '@cash-habibi/core';

import { shiftDays } from '../transactions/filters';

/**
 * #441: read-only budgets + monthly summary. Same endpoints and shapes as the web
 * overview (income-savings, spending grouped by category, budget-vs-actual), so the
 * numbers match the web for the same data. These routes are untyped in the OpenAPI
 * snapshot, so parse defensively like the dashboard payload.
 */

/** Inclusive from/to for a YYYY-MM month. */
export function monthRange(month: string): { from: string; to: string } {
  const from = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return { from, to: shiftDays(next, -1) };
}

export interface MonthlySummary {
  currency: string;
  income: Money;
  expense: Money;
  net: Money;
  /** Percent, one decimal, straight from the API; null when undefined. */
  savingsRate: number | null;
  missingRates: string[];
}

export interface TopCategory {
  name: string;
  total: Money;
}

export interface BudgetRow {
  categoryId: string;
  name: string;
  budget: Money | null;
  actual: Money;
  percentUsed: number | null;
}

export interface BudgetProgress {
  currency: string;
  incomplete: boolean;
  missingRates: string[];
  rows: BudgetRow[];
  totals: { budget: Money; actual: Money; percentUsed: number | null };
}

function asMoney(value: unknown, currency: string): Money {
  return money(BigInt(typeof value === 'string' ? value : '0'), currency);
}

export function parseIncomeSavings(json: unknown): MonthlySummary {
  const raw = json as Record<string, unknown>;
  const currency = String(raw.currency);
  const totals = (raw.totals ?? {}) as Record<string, unknown>;
  return {
    currency,
    income: asMoney(totals.income, currency),
    expense: asMoney(totals.expense, currency),
    net: asMoney(totals.net, currency),
    savingsRate: typeof totals.savingsRate === 'number' ? totals.savingsRate : null,
    missingRates: Array.isArray(raw.missingRates) ? raw.missingRates.map(String) : [],
  };
}

export interface SpendingItem extends TopCategory {
  parentId: string | null;
}

export function parseSpending(json: unknown): { currency: string; missingRates: string[]; items: SpendingItem[] } {
  const raw = json as Record<string, unknown>;
  const currency = String(raw.currency);
  const items = (Array.isArray(raw.items) ? raw.items : []).map((i) => {
    const r = i as Record<string, unknown>;
    return { name: String(r.name), total: asMoney(r.total, currency), parentId: (r.parentId as string | null) ?? null };
  });
  return {
    currency,
    missingRates: Array.isArray(raw.missingRates) ? raw.missingRates.map(String) : [],
    items,
  };
}

/** Top-level categories by spend, biggest first. Same rule as the web overview card. */
export function topCategories(
  items: readonly { name: string; total: Money; parentId: string | null }[],
  limit = 5,
): TopCategory[] {
  return items
    .filter((i) => i.parentId === null)
    .sort((a, b) => (a.total.amount > b.total.amount ? -1 : a.total.amount < b.total.amount ? 1 : 0))
    .slice(0, limit)
    .map(({ name, total }) => ({ name, total }));
}

export function parseBudgetVsActual(json: unknown): BudgetProgress {
  const raw = json as Record<string, unknown>;
  const currency = String(raw.currency);
  const totals = (raw.totals ?? {}) as Record<string, unknown>;
  return {
    currency,
    incomplete: raw.incomplete === true,
    missingRates: Array.isArray(raw.missingRates) ? raw.missingRates.map(String) : [],
    rows: (Array.isArray(raw.rows) ? raw.rows : []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        categoryId: String(row.categoryId),
        name: String(row.name),
        budget: typeof row.budget === 'string' ? asMoney(row.budget, currency) : null,
        actual: asMoney(row.actual, currency),
        percentUsed: typeof row.percentUsed === 'number' ? row.percentUsed : null,
      };
    }),
    totals: {
      budget: asMoney(totals.budget, currency),
      actual: asMoney(totals.actual, currency),
      percentUsed: typeof totals.percentUsed === 'number' ? totals.percentUsed : null,
    },
  };
}

export async function fetchMonthlySummary(client: ApiClient, month: string): Promise<MonthlySummary> {
  const { from, to } = monthRange(month);
  return parseIncomeSavings(
    await client.get(`/reports/income-savings?from=${from}&to=${to}&period=month&dividends=true`),
  );
}

export async function fetchTopCategories(
  client: ApiClient,
  month: string,
): Promise<{ currency: string; missingRates: string[]; top: TopCategory[] }> {
  const { from, to } = monthRange(month);
  const parsed = parseSpending(await client.get(`/reports/spending?from=${from}&to=${to}&groupBy=category`));
  return { currency: parsed.currency, missingRates: parsed.missingRates, top: topCategories(parsed.items) };
}

export function fetchBudgetProgress(client: ApiClient, month: string): Promise<BudgetProgress> {
  return client.get(`/reports/budget-vs-actual?month=${month}`).then(parseBudgetVsActual);
}
