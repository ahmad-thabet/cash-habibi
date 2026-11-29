import { divRoundHalfAwayFromZero, money, type Money } from './money.js';
import { RATE_SCALE, parseRate } from './fx.js';
import type { DateStr } from './dates.js';

/** Quantities and prices use the same 10-decimal scaled bigint as rates (numeric(28,10) fits). */
export const parseQty = parseRate;
export const QTY_SCALE = RATE_SCALE;

export type InvestmentEventType =
  | 'buy'
  | 'sell'
  | 'dividend'
  | 'split'
  | 'fee'
  | 'transfer_in'
  | 'transfer_out'
  | 'opening_position';

export interface InvestmentEvent {
  type: InvestmentEventType;
  tradeDate: DateStr;
  /** Scaled by 10^10, always positive. */
  quantity?: bigint;
  /** Scaled by 10^10 (split: new shares per old share). */
  splitRatio?: bigint;
  /** Cash value in account currency minor units, positive. */
  grossAmount?: bigint;
  feeAmount?: bigint;
}

export interface Position {
  /** Scaled by 10^10 */
  quantity: bigint;
  /** Total cost basis in account minor units (weighted average method). */
  costBasis: bigint;
  /** Realized P/L from sells, account minor units (net of sell fees). */
  realizedPnl: bigint;
  /** Dividends received, tracked separately from price return. */
  dividends: bigint;
  /** Fees not attached to a trade (type 'fee'). */
  fees: bigint;
}

export const emptyPosition = (): Position => ({
  quantity: 0n,
  costBasis: 0n,
  realizedPnl: 0n,
  dividends: 0n,
  fees: 0n,
});

function need<T>(v: T | undefined, what: string, type: string): T {
  if (v === undefined) throw new Error(`${type} event needs ${what}`);
  return v;
}

/** Apply events in order (ties keep input order). Weighted-average cost basis. */
export function computePosition(events: readonly InvestmentEvent[], asOf?: DateStr): Position {
  const sorted = events
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => !asOf || e.tradeDate <= asOf)
    .sort((a, b) =>
      a.e.tradeDate < b.e.tradeDate ? -1 : a.e.tradeDate > b.e.tradeDate ? 1 : a.i - b.i,
    );
  const p = emptyPosition();
  for (const { e } of sorted) {
    const fee = e.feeAmount ?? 0n;
    switch (e.type) {
      case 'buy':
      case 'transfer_in':
      case 'opening_position': {
        p.quantity += need(e.quantity, 'quantity', e.type);
        p.costBasis += need(e.grossAmount, 'grossAmount', e.type) + fee;
        break;
      }
      case 'sell':
      case 'transfer_out': {
        const q = need(e.quantity, 'quantity', e.type);
        if (q > p.quantity) throw new Error(`Cannot ${e.type} more than held on ${e.tradeDate}`);
        const removed =
          p.quantity === 0n ? 0n : divRoundHalfAwayFromZero(p.costBasis * q, p.quantity);
        if (e.type === 'sell') {
          p.realizedPnl += need(e.grossAmount, 'grossAmount', e.type) - fee - removed;
        }
        p.quantity -= q;
        p.costBasis = p.quantity === 0n ? 0n : p.costBasis - removed;
        break;
      }
      case 'split': {
        const ratio = need(e.splitRatio, 'splitRatio', e.type);
        p.quantity = divRoundHalfAwayFromZero(p.quantity * ratio, QTY_SCALE);
        break;
      }
      case 'dividend':
        p.dividends += need(e.grossAmount, 'grossAmount', e.type) - fee;
        break;
      case 'fee':
        p.fees += need(e.grossAmount, 'grossAmount', e.type);
        break;
    }
  }
  return p;
}

/** quantity x price in instrument-currency minor units (round once). */
export function marketValue(quantity: bigint, price: bigint, instrumentDigits: number): bigint {
  return divRoundHalfAwayFromZero(
    quantity * price * 10n ** BigInt(instrumentDigits),
    QTY_SCALE * QTY_SCALE,
  );
}

/** Unrealized P/L = market value (already in account currency) minus cost basis. */
export const unrealizedPnl = (value: Money, costBasis: bigint): Money =>
  money(value.amount - costBasis, value.currency);

/** Weighted-average cost of removing `q` units from a position (what transfer_out/sell take out of the basis). */
export function costOfQuantity(p: Pick<Position, 'quantity' | 'costBasis'>, q: bigint): bigint {
  if (q > p.quantity) throw new Error('Cannot remove more than held');
  return p.quantity === 0n
    ? 0n
    : q === p.quantity
      ? p.costBasis
      : divRoundHalfAwayFromZero(p.costBasis * q, p.quantity);
}

export interface YearlyActivity {
  /** Sell proceeds before fees. */
  proceeds: bigint;
  /** Weighted-average cost basis of the units sold. */
  costBasis: bigint;
  /** Sell fees plus stand-alone fee events. */
  fees: bigint;
  realized: bigint;
  /** Dividends net of fees. */
  dividends: bigint;
  /** True when anything happened in the year. */
  active: boolean;
}

/**
 * One calendar year of realized activity. Derived as the difference between two replays of the
 * same events, so the yearly figures cannot disagree with the all-time position figures.
 */
export function yearlyActivity(events: readonly InvestmentEvent[], year: number): YearlyActivity {
  const end = computePosition(events, `${year}-12-31`);
  const start = computePosition(events, `${year - 1}-12-31`);
  const inYear = events.filter((e) => e.tradeDate.startsWith(`${year}-`));
  const sells = inYear.filter((e) => e.type === 'sell');
  const proceeds = sells.reduce((s, e) => s + (e.grossAmount ?? 0n), 0n);
  const sellFees = sells.reduce((s, e) => s + (e.feeAmount ?? 0n), 0n);
  const realized = end.realizedPnl - start.realizedPnl;
  const feeEvents = end.fees - start.fees;
  const dividends = end.dividends - start.dividends;
  return {
    proceeds,
    costBasis: proceeds - sellFees - realized,
    fees: sellFees + feeEvents,
    realized,
    dividends,
    active: sells.length > 0 || feeEvents !== 0n || inYear.some((e) => e.type === 'dividend'),
  };
}
