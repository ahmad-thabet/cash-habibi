import { convert, type RateRow, type RateTable } from './fx.js';
import { money, type Money } from './money.js';
import type { CurrencyRegistry } from './currencies.js';
import type { DateStr } from './dates.js';

export interface Tx {
  /** Signed from the owner's perspective: inflow positive, outflow negative. */
  amount: bigint;
  postedDate: DateStr;
  deleted?: boolean;
  cleared?: boolean;
}

export interface Valuation {
  date: DateStr;
  amount: bigint;
}

/** opening + SUM(amount) for non-deleted transactions with posted_date <= date. */
export function balanceAt(
  opening: bigint,
  txs: readonly Tx[],
  date: DateStr,
  opts: { clearedOnly?: boolean } = {},
): bigint {
  let total = opening;
  for (const t of txs) {
    if (t.deleted || t.postedDate > date) continue;
    if (opts.clearedOnly && !t.cleared) continue;
    total += t.amount;
  }
  return total;
}

/** Manual-mode account: latest valuation on or before date, or undefined when none exists. */
export function manualValueAt(valuations: readonly Valuation[], date: DateStr): bigint | undefined {
  let best: Valuation | undefined;
  for (const v of valuations) {
    if (v.date <= date && (!best || v.date >= best.date)) best = v;
  }
  return best?.amount;
}

/** Reconciliation: asserted balance minus computed balance at as_of. */
export const reconciliationDifference = (asserted: bigint, computed: bigint): bigint =>
  asserted - computed;

export interface NetWorthItem {
  accountId: string;
  balance: Money;
  includeInNetWorth: boolean;
}

export interface NetWorthResult {
  total: Money;
  /** One entry per included account, with the rates used. */
  breakdown: { accountId: string; original: Money; converted: Money; rates: RateRow[] }[];
}

/** Net worth is the plain sum of signed balances, converted at the valuation-date rate. */
export function netWorth(
  items: readonly NetWorthItem[],
  date: DateStr,
  target: string,
  table: RateTable,
  registry?: CurrencyRegistry,
): NetWorthResult {
  let total = 0n;
  const breakdown: NetWorthResult['breakdown'] = [];
  for (const it of items) {
    if (!it.includeInNetWorth) continue;
    const c = registry
      ? convert(it.balance, target, date, table, registry)
      : convert(it.balance, target, date, table);
    total += c.result.amount;
    breakdown.push({
      accountId: it.accountId,
      original: it.balance,
      converted: c.result,
      rates: c.rates,
    });
  }
  return { total: money(total, target), breakdown };
}
