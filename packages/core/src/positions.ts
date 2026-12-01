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
  /**
   * Specific-lot sells: which lots to draw from. `lot` is the 0-based index of the acquisition
   * (buy, transfer_in, opening_position) in date order; quantities are scaled by 10^10.
   */
  allocations?: readonly { lot: number; quantity: bigint }[];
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
  /** Specific-lot mode only: sells without a valid allocation that fell back to FIFO. */
  fifoFallbacks?: number;
}

/** Cost-basis method. Default is weighted average (the original behavior). */
export type CostBasisMethod = 'average' | 'fifo' | 'specific';

interface Lot {
  qty: bigint;
  cost: bigint;
  /** Acquisition date. */
  date: DateStr;
}

/** An open lot as shown to the user; `index` is what a specific-lot allocation refers to. */
export interface OpenLot {
  index: number;
  date: DateStr;
  quantity: bigint;
  cost: bigint;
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

/** Take `q` units from the lots front to back; returns the cost removed. */
function takeFifo(lots: Lot[], q: bigint): bigint {
  let left = q;
  let removed = 0n;
  for (const l of lots) {
    if (left === 0n) break;
    if (l.qty === 0n) continue;
    const take = left < l.qty ? left : l.qty;
    const c = take === l.qty ? l.cost : divRoundHalfAwayFromZero(l.cost * take, l.qty);
    l.qty -= take;
    l.cost -= c;
    removed += c;
    left -= take;
  }
  return removed;
}

/** Cost removed by a valid specific-lot allocation, or undefined when it is missing or invalid. */
function takeSpecific(lots: Lot[], q: bigint, e: InvestmentEvent): bigint | undefined {
  const a = e.allocations;
  if (!a || a.length === 0) return undefined;
  const used = new Map<number, bigint>();
  let total = 0n;
  for (const x of a) {
    const l = lots[x.lot];
    if (!l || x.quantity <= 0n) return undefined;
    const u = (used.get(x.lot) ?? 0n) + x.quantity;
    if (u > l.qty) return undefined;
    used.set(x.lot, u);
    total += x.quantity;
  }
  if (total !== q) return undefined;
  let removed = 0n;
  for (const [i, u] of used) {
    const l = lots[i]!;
    const c = u === l.qty ? l.cost : divRoundHalfAwayFromZero(l.cost * u, l.qty);
    l.qty -= u;
    l.cost -= c;
    removed += c;
  }
  return removed;
}

/**
 * Apply events in order (ties keep input order). Cost basis uses `method`: weighted average
 * (default, round once per sell), FIFO, or specific lot (sells without a valid allocation use FIFO
 * and are counted in `fifoFallbacks`). Splits scale lot quantities and leave lot cost unchanged.
 */
export function computePosition(
  events: readonly InvestmentEvent[],
  asOf?: DateStr,
  method: CostBasisMethod = 'average',
): Position {
  return replay(events, asOf, method).p;
}

/** Lots with units left after replaying with `method` (the basis for choosing lots to sell). */
export function openLots(
  events: readonly InvestmentEvent[],
  asOf?: DateStr,
  method: CostBasisMethod = 'fifo',
): OpenLot[] {
  return replay(events, asOf, method)
    .lots.map((l, index) => ({ index, date: l.date, quantity: l.qty, cost: l.cost }))
    .filter((l) => l.quantity > 0n);
}

function replay(
  events: readonly InvestmentEvent[],
  asOf: DateStr | undefined,
  method: CostBasisMethod,
): { p: Position; lots: Lot[] } {
  const sorted = events
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => !asOf || e.tradeDate <= asOf)
    .sort((a, b) =>
      a.e.tradeDate < b.e.tradeDate ? -1 : a.e.tradeDate > b.e.tradeDate ? 1 : a.i - b.i,
    );
  const p = emptyPosition();
  const lots: Lot[] = [];
  let fallbacks = 0;
  for (const { e } of sorted) {
    const fee = e.feeAmount ?? 0n;
    switch (e.type) {
      case 'buy':
      case 'transfer_in':
      case 'opening_position': {
        const qty = need(e.quantity, 'quantity', e.type);
        const cost = need(e.grossAmount, 'grossAmount', e.type) + fee;
        p.quantity += qty;
        p.costBasis += cost;
        lots.push({ qty, cost, date: e.tradeDate });
        break;
      }
      case 'sell':
      case 'transfer_out': {
        const q = need(e.quantity, 'quantity', e.type);
        if (q > p.quantity) throw new Error(`Cannot ${e.type} more than held on ${e.tradeDate}`);
        let removed: bigint;
        if (method === 'average') {
          removed = p.quantity === 0n ? 0n : divRoundHalfAwayFromZero(p.costBasis * q, p.quantity);
        } else {
          const spec = method === 'specific' ? takeSpecific(lots, q, e) : undefined;
          if (spec !== undefined) removed = spec;
          else {
            if (method === 'specific') fallbacks++;
            removed = takeFifo(lots, q);
          }
        }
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
        for (const l of lots) l.qty = divRoundHalfAwayFromZero(l.qty * ratio, QTY_SCALE);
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
  if (fallbacks > 0) p.fifoFallbacks = fallbacks;
  return { p, lots };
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
export function yearlyActivity(
  events: readonly InvestmentEvent[],
  year: number,
  method: CostBasisMethod = 'average',
): YearlyActivity {
  const end = computePosition(events, `${year}-12-31`, method);
  const start = computePosition(events, `${year - 1}-12-31`, method);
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
