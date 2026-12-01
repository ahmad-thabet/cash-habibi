import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import {
  computePosition,
  convert,
  convertWithRate,
  costOfQuantity,
  defaultCurrencies,
  FxRateNotFoundError,
  marketValue,
  money,
  parseQty,
  parseRate,
  RateTable,
  type InvestmentEvent,
  type InvestmentEventType,
  type Position,
  yearlyActivity,
  openLots,
  type CostBasisMethod,
} from '@cash-habibi/core';
import type { Db } from '../db/client.js';
import {
  accounts,
  currencies,
  fxRates,
  instruments,
  investmentEvents,
  prices,
  transactions,
  costBasisSettings,
} from '../db/schema.js';
import { HttpError } from '../problem.js';
import { BROKERAGE_TYPES } from './accounts.js';

type Loose<T> = { [K in keyof T]?: T[K] | undefined };
type Conn = Parameters<Parameters<Db['transaction']>[0]>[0] | Db;
export type EventRow = typeof investmentEvents.$inferSelect;
export type InstrumentRow = typeof instruments.$inferSelect;

const SCALE = 10;
export const fmtScaled = (n: bigint): string => {
  const neg = n < 0n;
  const s = (neg ? -n : n).toString().padStart(SCALE + 1, '0');
  return `${neg ? '-' : ''}${s.slice(0, -SCALE)}.${s.slice(-SCALE)}`;
};
const parseOrFail = (v: string, what: string): bigint => {
  try {
    return parseQty(v);
  } catch {
    throw new HttpError(422, `${what} is not a valid decimal`);
  }
};

// ---------------------------------------------------------------- instruments
export interface InstrumentInput {
  symbol: string;
  name: string;
  type: string;
  currency: string;
  exchange?: string | null | undefined;
  priceSource?: string | null | undefined;
  sourceSymbol?: string | null | undefined;
}
export const instrumentDto = (i: InstrumentRow) => ({
  id: i.id,
  symbol: i.symbol,
  name: i.name,
  type: i.type,
  currency: i.currency,
  exchange: i.exchange,
  priceSource: i.priceSource,
  sourceSymbol: i.sourceSymbol,
  shared: i.userId === null,
});

export async function listInstruments(db: Conn, userId: string) {
  return db
    .select()
    .from(instruments)
    .where(or(eq(instruments.userId, userId), isNull(instruments.userId)))
    .orderBy(asc(instruments.symbol));
}

export async function getInstrument(db: Conn, userId: string, id: string): Promise<InstrumentRow> {
  const [i] = await db
    .select()
    .from(instruments)
    .where(
      and(eq(instruments.id, id), or(eq(instruments.userId, userId), isNull(instruments.userId))),
    );
  if (!i) throw new HttpError(404, 'Instrument not found');
  return i;
}

async function dupCheck(
  db: Conn,
  userId: string,
  symbol: string,
  exchange: string | null,
  exceptId?: string,
) {
  const rows = await db
    .select()
    .from(instruments)
    .where(and(eq(instruments.userId, userId), eq(instruments.symbol, symbol)));
  if (rows.some((r) => (r.exchange ?? null) === exchange && r.id !== exceptId))
    throw new HttpError(409, 'An instrument with this symbol and exchange already exists');
}

export async function createInstrument(db: Db, userId: string, i: InstrumentInput) {
  const exchange = i.exchange ?? null;
  await dupCheck(db, userId, i.symbol, exchange);
  const [cur] = await db
    .select({ c: currencies.code })
    .from(currencies)
    .where(eq(currencies.code, i.currency));
  if (!cur) throw new HttpError(422, `Unknown currency: ${i.currency}`);
  const [row] = await db
    .insert(instruments)
    .values({
      id: uuidv7(),
      userId,
      symbol: i.symbol,
      name: i.name,
      type: i.type,
      currency: i.currency,
      exchange,
      priceSource: i.priceSource ?? 'manual',
      sourceSymbol: i.sourceSymbol ?? null,
    })
    .returning();
  return row!;
}

export async function patchInstrument(
  db: Db,
  userId: string,
  id: string,
  p: Loose<InstrumentInput>,
) {
  const cur = await getInstrument(db, userId, id);
  if (cur.userId === null) throw new HttpError(403, 'Shared catalog instruments are read-only');
  if (p.currency && p.currency !== cur.currency) {
    const [used] = await db
      .select({ id: investmentEvents.id })
      .from(investmentEvents)
      .where(eq(investmentEvents.instrumentId, id))
      .limit(1);
    if (used) throw new HttpError(409, 'Currency cannot change once the instrument has events');
  }
  const set: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  for (const k of [
    'symbol',
    'name',
    'type',
    'currency',
    'exchange',
    'priceSource',
    'sourceSymbol',
  ] as const)
    if (p[k] !== undefined) set[k] = p[k];
  if (p.symbol !== undefined || p.exchange !== undefined)
    await dupCheck(
      db,
      userId,
      p.symbol ?? cur.symbol,
      p.exchange !== undefined ? p.exchange : cur.exchange,
      id,
    );
  const [row] = await db.update(instruments).set(set).where(eq(instruments.id, id)).returning();
  return row!;
}

export async function deleteInstrument(db: Db, userId: string, id: string) {
  const cur = await getInstrument(db, userId, id);
  if (cur.userId === null) throw new HttpError(403, 'Shared catalog instruments are read-only');
  const [used] = await db
    .select({ id: investmentEvents.id })
    .from(investmentEvents)
    .where(eq(investmentEvents.instrumentId, id))
    .limit(1);
  if (used) throw new HttpError(409, 'Instrument has events; delete them first');
  await db.delete(instruments).where(eq(instruments.id, id));
}

// ------------------------------------------------------------------- events
export interface EventInput {
  accountId: string;
  instrumentId: string;
  type: InvestmentEventType;
  tradeDate: string;
  quantity?: string | null | undefined;
  splitRatio?: string | null | undefined;
  unitPrice?: string | null | undefined;
  grossAmount?: bigint | null | undefined;
  feeAmount?: bigint | undefined;
  fxRate?: string | null | undefined;
  notes?: string | null | undefined;
}

export const eventDto = (e: EventRow) => ({
  id: e.id,
  accountId: e.accountId,
  instrumentId: e.instrumentId,
  type: e.type,
  tradeDate: e.tradeDate,
  quantity: e.quantity,
  splitRatio: e.splitRatio,
  unitPrice: e.unitPrice,
  grossAmount: e.grossAmount === null ? null : e.grossAmount.toString(),
  feeAmount: e.feeAmount.toString(),
  fxRate: e.fxRate,
  cashTransactionId: e.cashTransactionId,
  notes: e.notes,
});

const toCore = (e: EventRow): InvestmentEvent => ({
  type: e.type as InvestmentEventType,
  tradeDate: e.tradeDate,
  ...(e.quantity !== null ? { quantity: parseQty(e.quantity) } : {}),
  ...(e.splitRatio !== null ? { splitRatio: parseQty(e.splitRatio) } : {}),
  ...(e.grossAmount !== null ? { grossAmount: e.grossAmount } : {}),
  feeAmount: e.feeAmount,
  ...(e.lotAllocations?.length
    ? { allocations: e.lotAllocations.map((a) => ({ lot: a.lot, quantity: parseQty(a.quantity) })) }
    : {}),
});

export type { CostBasisMethod };
export interface CostBasisConfig {
  defaultMethod: CostBasisMethod;
  accountOverrides: Record<string, CostBasisMethod>;
}
const METHODS = new Set<string>(['average', 'fifo', 'specific']);

/** The user's cost-basis settings. No row means weighted average everywhere (the original behavior). */
export async function getCostBasisConfig(db: Conn, userId: string): Promise<CostBasisConfig> {
  const [row] = await db
    .select()
    .from(costBasisSettings)
    .where(eq(costBasisSettings.userId, userId));
  const overrides: Record<string, CostBasisMethod> = {};
  for (const [k, v] of Object.entries(row?.accountOverrides ?? {}))
    if (METHODS.has(v)) overrides[k] = v as CostBasisMethod;
  return {
    defaultMethod: METHODS.has(row?.defaultMethod ?? '')
      ? (row!.defaultMethod as CostBasisMethod)
      : 'average',
    accountOverrides: overrides,
  };
}
export const methodFor = (c: CostBasisConfig, accountId: string): CostBasisMethod =>
  c.accountOverrides[accountId] ?? c.defaultMethod;
/** Name shown on reports. */
export const methodLabel = (m: CostBasisMethod) => (m === 'average' ? 'weighted-average' : m);

export async function saveCostBasisConfig(
  db: Conn,
  userId: string,
  c: CostBasisConfig,
): Promise<void> {
  const accs = Object.keys(c.accountOverrides);
  if (accs.length) {
    const own = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), inArray(accounts.id, accs)));
    if (own.length !== accs.length) throw new HttpError(422, 'Unknown account');
  }
  await db
    .insert(costBasisSettings)
    .values({
      userId,
      defaultMethod: c.defaultMethod,
      accountOverrides: c.accountOverrides,
    })
    .onConflictDoUpdate({
      target: costBasisSettings.userId,
      set: {
        defaultMethod: c.defaultMethod,
        accountOverrides: c.accountOverrides,
        updatedAt: sql`now()`,
      },
    });
}

/** Replay order: trade date, then creation order (uuidv7 ids are time-ordered). */
const byReplay = (a: EventRow, b: EventRow) =>
  a.tradeDate < b.tradeDate ? -1 : a.tradeDate > b.tradeDate ? 1 : a.id < b.id ? -1 : 1;

async function loadHolding(db: Conn, accountId: string, instrumentId: string): Promise<EventRow[]> {
  const rows = await db
    .select()
    .from(investmentEvents)
    .where(
      and(
        eq(investmentEvents.accountId, accountId),
        eq(investmentEvents.instrumentId, instrumentId),
      ),
    );
  return rows.sort(byReplay);
}

/** The whole history of one holding must replay without overselling. */
function assertReplays(rows: EventRow[]) {
  try {
    computePosition(rows.map(toCore));
  } catch (e) {
    throw new HttpError(409, (e as Error).message);
  }
}

async function checkAccount(db: Conn, userId: string, accountId: string, date: string) {
  const [a] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)));
  if (!a) throw new HttpError(422, 'Unknown account');
  if (!BROKERAGE_TYPES.has(a.type))
    throw new HttpError(422, 'Investment events are only allowed on brokerage and crypto accounts');
  if (a.isArchived) throw new HttpError(409, 'Account is archived');
  if (date < a.openingDate)
    throw new HttpError(422, `Trade date is before the account opening date (${a.openingDate})`);
  return a;
}

interface Normalized {
  quantity: string | null;
  splitRatio: string | null;
  unitPrice: string | null;
  grossAmount: bigint | null;
  feeAmount: bigint;
  fxRate: string | null;
}

function normalize(i: EventInput, accountCurrency: string, inst: InstrumentRow): Normalized {
  const fee = i.feeAmount ?? 0n;
  if (fee < 0n) throw new HttpError(422, 'Fee cannot be negative');
  const qty = i.quantity ? parseOrFail(i.quantity, 'Quantity') : null;
  const ratio = i.splitRatio ? parseOrFail(i.splitRatio, 'Split ratio') : null;
  const price = i.unitPrice ? parseOrFail(i.unitPrice, 'Unit price') : null;
  if (qty !== null && qty <= 0n) throw new HttpError(422, 'Quantity must be positive');
  if (ratio !== null && ratio <= 0n) throw new HttpError(422, 'Split ratio must be positive');
  const needQty = ['buy', 'sell', 'transfer_in', 'transfer_out', 'opening_position'].includes(
    i.type,
  );
  if (needQty && qty === null) throw new HttpError(422, `${i.type} needs a quantity`);
  if (i.type === 'split' && ratio === null) throw new HttpError(422, 'A split needs a splitRatio');
  let gross = i.grossAmount ?? null;
  const fxRate = i.fxRate ?? null;
  if (fxRate) {
    try {
      parseRate(fxRate);
    } catch (e) {
      throw new HttpError(422, (e as Error).message);
    }
  }
  if (
    gross === null &&
    qty !== null &&
    price !== null &&
    ['buy', 'sell', 'opening_position', 'transfer_in'].includes(i.type)
  ) {
    const digits = defaultCurrencies.digits(inst.currency);
    const inInstrument = marketValue(qty, price, digits);
    if (inst.currency === accountCurrency) gross = inInstrument;
    else {
      if (!fxRate)
        throw new HttpError(
          422,
          'fxRate is required to derive the cash amount across currencies (or give grossAmount)',
        );
      gross = convertWithRate(
        money(inInstrument, inst.currency),
        accountCurrency,
        parseRate(fxRate),
        defaultCurrencies,
      ).amount;
    }
  }
  const needGross = ['buy', 'sell', 'dividend', 'fee', 'opening_position', 'transfer_in'].includes(
    i.type,
  );
  if (needGross && gross === null)
    throw new HttpError(422, `${i.type} needs grossAmount (or quantity and unitPrice)`);
  if (
    gross !== null &&
    (gross < 0n || (gross === 0n && ['buy', 'sell', 'dividend', 'fee'].includes(i.type)))
  )
    throw new HttpError(422, 'grossAmount must be positive');
  if (i.type === 'transfer_out' || i.type === 'split') gross = null;
  if (i.type === 'split' || i.type === 'dividend' || i.type === 'fee') {
    /* quantity optional / unused */
  }
  if (i.type === 'fee' && fee !== 0n)
    throw new HttpError(422, 'A fee event carries its amount in grossAmount');
  return {
    quantity: qty === null ? null : fmtScaled(qty),
    splitRatio: ratio === null ? null : fmtScaled(ratio),
    unitPrice: price === null ? null : fmtScaled(price),
    grossAmount: gross,
    feeAmount: fee,
    fxRate,
  };
}

/** Signed cash effect on the brokerage account, or null when the event has no cash leg. */
export function cashAmount(type: string, gross: bigint | null, fee: bigint): bigint | null {
  if (gross === null) return null;
  switch (type) {
    case 'buy':
      return -(gross + fee);
    case 'sell':
    case 'dividend':
      return gross - fee;
    case 'fee':
      return -gross;
    default:
      return null;
  }
}

async function writeLeg(
  db: Conn,
  userId: string,
  acc: { id: string; currency: string },
  inst: InstrumentRow,
  i: { type: string; tradeDate: string },
  n: Normalized,
  existingId: string | null,
): Promise<string | null> {
  const amount = cashAmount(i.type, n.grossAmount, n.feeAmount);
  const description = `${i.type[0]!.toUpperCase()}${i.type.slice(1)} ${inst.symbol}`;
  if (amount === null || amount === 0n) {
    if (existingId) await db.delete(transactions).where(eq(transactions.id, existingId));
    return null;
  }
  const now = new Date().toISOString();
  if (existingId) {
    await db
      .update(transactions)
      .set({ amount, postedDate: i.tradeDate, description, updatedAt: now })
      .where(eq(transactions.id, existingId));
    return existingId;
  }
  const id = uuidv7();
  await db.insert(transactions).values({
    id,
    userId,
    accountId: acc.id,
    currency: acc.currency,
    amount,
    postedDate: i.tradeDate,
    kind: 'investment',
    status: 'cleared',
    description,
  });
  return id;
}

export async function createEvent(db: Db, userId: string, i: EventInput): Promise<EventRow> {
  return db.transaction(async (tx) => {
    const acc = await checkAccount(tx, userId, i.accountId, i.tradeDate);
    const inst = await getInstrument(tx, userId, i.instrumentId).catch(() => {
      throw new HttpError(422, 'Unknown instrument');
    });
    const n = normalize(i, acc.currency, inst);
    const id = uuidv7();
    // Insert first so the replay check sees the new event; the transaction rolls back on failure.
    const [row] = await tx
      .insert(investmentEvents)
      .values({
        id,
        userId,
        accountId: acc.id,
        instrumentId: inst.id,
        type: i.type,
        tradeDate: i.tradeDate,
        ...n,
        notes: i.notes ?? null,
      })
      .returning();
    assertReplays(await loadHolding(tx, acc.id, inst.id));
    const legId = await writeLeg(tx, userId, acc, inst, i, n, null);
    if (legId) {
      const [r] = await tx
        .update(investmentEvents)
        .set({ cashTransactionId: legId })
        .where(eq(investmentEvents.id, id))
        .returning();
      return r!;
    }
    return row!;
  });
}

export async function getEvent(db: Conn, userId: string, id: string): Promise<EventRow> {
  const [e] = await db
    .select()
    .from(investmentEvents)
    .where(and(eq(investmentEvents.id, id), eq(investmentEvents.userId, userId)));
  if (!e) throw new HttpError(404, 'Investment event not found');
  return e;
}

export type EventPatch = Loose<Omit<EventInput, 'accountId' | 'instrumentId' | 'type'>>;

export async function patchEvent(
  db: Db,
  userId: string,
  id: string,
  p: EventPatch,
): Promise<EventRow> {
  return db.transaction(async (tx) => {
    const cur = await getEvent(tx, userId, id);
    const acc = await checkAccount(tx, userId, cur.accountId, p.tradeDate ?? cur.tradeDate);
    const inst = await getInstrument(tx, userId, cur.instrumentId);
    const merged: EventInput = {
      accountId: cur.accountId,
      instrumentId: cur.instrumentId,
      type: cur.type as InvestmentEventType,
      tradeDate: p.tradeDate ?? cur.tradeDate,
      quantity: p.quantity !== undefined ? p.quantity : cur.quantity,
      splitRatio: p.splitRatio !== undefined ? p.splitRatio : cur.splitRatio,
      unitPrice: p.unitPrice !== undefined ? p.unitPrice : cur.unitPrice,
      // A new quantity or price without a new amount re-derives the amount.
      grossAmount:
        p.grossAmount !== undefined
          ? p.grossAmount
          : p.quantity !== undefined || p.unitPrice !== undefined
            ? undefined
            : cur.grossAmount,
      feeAmount: p.feeAmount !== undefined ? p.feeAmount : cur.feeAmount,
      fxRate: p.fxRate !== undefined ? p.fxRate : cur.fxRate,
      notes: p.notes !== undefined ? p.notes : cur.notes,
    };
    const n = normalize(merged, acc.currency, inst);
    const [row] = await tx
      .update(investmentEvents)
      .set({
        tradeDate: merged.tradeDate,
        ...n,
        notes: merged.notes ?? null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(investmentEvents.id, id))
      .returning();
    assertReplays(await loadHolding(tx, acc.id, inst.id));
    const legId = await writeLeg(tx, userId, acc, inst, merged, n, cur.cashTransactionId);
    if (legId !== cur.cashTransactionId) {
      const [r] = await tx
        .update(investmentEvents)
        .set({ cashTransactionId: legId })
        .where(eq(investmentEvents.id, id))
        .returning();
      return r!;
    }
    return row!;
  });
}

export async function deleteEvent(db: Db, userId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const cur = await getEvent(tx, userId, id);
    await tx.delete(investmentEvents).where(eq(investmentEvents.id, id));
    assertReplays(await loadHolding(tx, cur.accountId, cur.instrumentId));
    if (cur.cashTransactionId)
      await tx.delete(transactions).where(eq(transactions.id, cur.cashTransactionId));
  });
}

export interface EventFilter {
  accountId?: string | undefined;
  instrumentId?: string | undefined;
  type?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}
export async function listEvents(db: Conn, userId: string, f: EventFilter): Promise<EventRow[]> {
  const rows = await db
    .select()
    .from(investmentEvents)
    .where(
      and(
        eq(investmentEvents.userId, userId),
        ...(f.accountId ? [eq(investmentEvents.accountId, f.accountId)] : []),
        ...(f.instrumentId ? [eq(investmentEvents.instrumentId, f.instrumentId)] : []),
        ...(f.type ? [eq(investmentEvents.type, f.type)] : []),
      ),
    );
  return rows
    .filter((r) => (!f.from || r.tradeDate >= f.from) && (!f.to || r.tradeDate <= f.to))
    .sort((a, b) => -byReplay(a, b));
}

/**
 * Move quantity between two brokerage accounts. The cost basis leaves the source at its weighted-average
 * cost and arrives at the destination as the same amount (accounts must share a currency, ADR-0016).
 */
export async function createInvestmentTransfer(
  db: Db,
  userId: string,
  i: {
    fromAccountId: string;
    toAccountId: string;
    instrumentId: string;
    tradeDate: string;
    quantity: string;
    notes?: string | null | undefined;
  },
) {
  if (i.fromAccountId === i.toAccountId)
    throw new HttpError(422, 'Transfer accounts must be different');
  return db.transaction(async (tx) => {
    const from = await checkAccount(tx, userId, i.fromAccountId, i.tradeDate);
    const to = await checkAccount(tx, userId, i.toAccountId, i.tradeDate);
    if (from.currency !== to.currency)
      throw new HttpError(422, 'In-kind transfers need accounts in the same currency');
    const inst = await getInstrument(tx, userId, i.instrumentId).catch(() => {
      throw new HttpError(422, 'Unknown instrument');
    });
    const qty = parseOrFail(i.quantity, 'Quantity');
    if (qty <= 0n) throw new HttpError(422, 'Quantity must be positive');
    const before = computePosition(
      (await loadHolding(tx, from.id, inst.id))
        .filter((e) => e.tradeDate <= i.tradeDate)
        .map(toCore),
    );
    if (qty > before.quantity)
      throw new HttpError(409, `Cannot transfer more than held on ${i.tradeDate}`);
    const basis = costOfQuantity(before, qty);
    const outId = uuidv7(),
      inId = uuidv7();
    const common = {
      userId,
      instrumentId: inst.id,
      tradeDate: i.tradeDate,
      quantity: fmtScaled(qty),
      notes: i.notes ?? null,
    };
    const [out] = await tx
      .insert(investmentEvents)
      .values({ id: outId, accountId: from.id, type: 'transfer_out', ...common })
      .returning();
    const [inn] = await tx
      .insert(investmentEvents)
      .values({ id: inId, accountId: to.id, type: 'transfer_in', grossAmount: basis, ...common })
      .returning();
    assertReplays(await loadHolding(tx, from.id, inst.id));
    assertReplays(await loadHolding(tx, to.id, inst.id));
    return { out: out!, in: inn!, costBasis: basis };
  });
}

// ------------------------------------------------------------------ positions
export interface PositionRow {
  accountId: string;
  accountName: string;
  accountCurrency: string;
  instrumentId: string;
  symbol: string;
  name: string;
  instrumentCurrency: string;
  costBasisMethod: CostBasisMethod;
  fifoFallbacks: number;
  quantity: string;
  costBasis: string;
  averageCost: string | null;
  realizedPnl: string;
  dividends: string;
  fees: string;
  price: string | null;
  priceDate: string | null;
  marketValue: string | null;
  unrealizedPnl: string | null;
  unrealizedPct: string | null;
}

async function rateTable(db: Conn): Promise<RateTable> {
  const rows = await db.select().from(fxRates);
  return new RateTable(
    rows.map((x) => ({ currency: x.currency, date: x.rateDate, perUsd: parseRate(x.perUsd) })),
  );
}

export async function latestPrice(db: Conn, instrumentId: string, asOf: string) {
  const [p] = await db
    .select()
    .from(prices)
    .where(and(eq(prices.instrumentId, instrumentId), lte(prices.priceDate, asOf)))
    .orderBy(desc(prices.priceDate))
    .limit(1);
  return p ?? null;
}

const pct = (num: bigint, den: bigint): string | null => {
  if (den <= 0n) return null;
  // percent with one decimal, matching how the page renders it (#83)
  const x = (num * 1000n) / den;
  const s = x < 0n ? -x : x;
  return `${x < 0n ? '-' : ''}${s / 10n}.${s % 10n}`;
};

export async function computePositions(db: Conn, userId: string, asOf: string, accountId?: string) {
  const evs = await listEvents(db, userId, { accountId, to: asOf });
  const groups = new Map<string, EventRow[]>();
  for (const e of evs) {
    const k = `${e.accountId}|${e.instrumentId}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(e);
  }
  const accIds = [...new Set(evs.map((e) => e.accountId))];
  const instIds = [...new Set(evs.map((e) => e.instrumentId))];
  const accs = new Map(
    (accIds.length ? await db.select().from(accounts).where(inArray(accounts.id, accIds)) : []).map(
      (a) => [a.id, a],
    ),
  );
  const insts = new Map(
    (instIds.length
      ? await db.select().from(instruments).where(inArray(instruments.id, instIds))
      : []
    ).map((a) => [a.id, a]),
  );
  const table = await rateTable(db);
  const cfg = await getCostBasisConfig(db, userId);
  const missing = new Set<string>();
  const rows: PositionRow[] = [];
  for (const [k, list] of groups) {
    const [aid, iid] = k.split('|') as [string, string];
    const acc = accs.get(aid)!,
      inst = insts.get(iid)!;
    const p: Position = computePosition(list.sort(byReplay).map(toCore), asOf, methodFor(cfg, aid));
    let price: string | null = null,
      priceDate: string | null = null,
      mv: bigint | null = null,
      unreal: bigint | null = null,
      unrealPct: string | null = null;
    if (p.quantity > 0n) {
      const lp = await latestPrice(db, iid, asOf);
      if (lp) {
        price = lp.close;
        priceDate = lp.priceDate;
        const inInst = marketValue(
          p.quantity,
          parseQty(lp.close),
          defaultCurrencies.digits(inst.currency),
        );
        try {
          mv = convert(
            money(inInst, inst.currency),
            acc.currency,
            lp.priceDate,
            table,
            defaultCurrencies,
          ).result.amount;
          unreal = mv - p.costBasis;
          unrealPct = pct(unreal, p.costBasis);
        } catch (e) {
          if (e instanceof FxRateNotFoundError) missing.add(e.currency);
          else throw e;
        }
      }
    } else {
      mv = 0n;
      unreal = 0n;
    }
    rows.push({
      accountId: aid,
      accountName: acc.name,
      accountCurrency: acc.currency,
      instrumentId: iid,
      symbol: inst.symbol,
      name: inst.name,
      instrumentCurrency: inst.currency,
      costBasisMethod: methodFor(cfg, aid),
      fifoFallbacks: p.fifoFallbacks ?? 0,
      quantity: fmtScaled(p.quantity),
      costBasis: p.costBasis.toString(),
      averageCost:
        p.quantity > 0n
          ? fmtScaled(
              (p.costBasis * 10n ** BigInt(SCALE) * 10n ** BigInt(SCALE)) /
                (p.quantity * 10n ** BigInt(defaultCurrencies.digits(acc.currency))),
            )
          : null,
      realizedPnl: p.realizedPnl.toString(),
      dividends: p.dividends.toString(),
      fees: p.fees.toString(),
      price,
      priceDate,
      marketValue: mv === null ? null : mv.toString(),
      unrealizedPnl: unreal === null ? null : unreal.toString(),
      unrealizedPct: unrealPct,
    });
  }
  rows.sort(
    (a, b) => a.accountName.localeCompare(b.accountName) || a.symbol.localeCompare(b.symbol),
  );
  return {
    asOf,
    costBasisMethod: cfg.defaultMethod,
    positions: rows,
    missingRates: [...missing].sort(),
  };
}

export async function performance(db: Conn, userId: string, asOf: string, accountId?: string) {
  const { positions, missingRates } = await computePositions(db, userId, asOf, accountId);
  const by = new Map<
    string,
    {
      currency: string;
      costBasis: bigint;
      marketValue: bigint | null;
      unrealizedPnl: bigint | null;
      realizedPnl: bigint;
      dividends: bigint;
      fees: bigint;
      unpriced: number;
    }
  >();
  for (const p of positions) {
    const t = by.get(p.accountCurrency) ?? {
      currency: p.accountCurrency,
      costBasis: 0n,
      marketValue: 0n,
      unrealizedPnl: 0n,
      realizedPnl: 0n,
      dividends: 0n,
      fees: 0n,
      unpriced: 0,
    };
    t.costBasis += BigInt(p.costBasis);
    t.realizedPnl += BigInt(p.realizedPnl);
    t.dividends += BigInt(p.dividends);
    t.fees += BigInt(p.fees);
    if (p.marketValue === null) {
      t.marketValue = null;
      t.unrealizedPnl = null;
      t.unpriced++;
    } else if (t.marketValue !== null) {
      t.marketValue += BigInt(p.marketValue);
      t.unrealizedPnl = (t.unrealizedPnl ?? 0n) + BigInt(p.unrealizedPnl!);
    }
    by.set(p.accountCurrency, t);
  }
  return {
    asOf,
    missingRates,
    // Price return (unrealized + realized) and dividends are reported separately (plan section 6).
    byCurrency: [...by.values()]
      .map((t) => ({
        currency: t.currency,
        costBasis: t.costBasis.toString(),
        marketValue: t.marketValue === null ? null : t.marketValue.toString(),
        unrealizedPnl: t.unrealizedPnl === null ? null : t.unrealizedPnl.toString(),
        realizedPnl: t.realizedPnl.toString(),
        dividends: t.dividends.toString(),
        fees: t.fees.toString(),
        unpricedPositions: t.unpriced,
      }))
      .sort((a, b) => a.currency.localeCompare(b.currency)),
  };
}

/** Allocation of open positions by instrument type and instrument currency, in base currency. */
export async function allocation(
  db: Conn,
  userId: string,
  baseCurrency: string,
  asOf: string,
  accountId?: string,
) {
  const { positions, missingRates } = await computePositions(db, userId, asOf, accountId);
  const instIds = [...new Set(positions.map((p) => p.instrumentId))];
  const insts = new Map(
    (instIds.length
      ? await db.select().from(instruments).where(inArray(instruments.id, instIds))
      : []
    ).map((i) => [i.id, i]),
  );
  const accIds = [...new Set(positions.map((p) => p.accountId))];
  const archivedAccs = new Set(
    (accIds.length
      ? await db
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(inArray(accounts.id, accIds), eq(accounts.isArchived, true)))
      : []
    ).map((a) => a.id),
  );
  const table = await rateTable(db);
  const missing = new Set<string>(missingRates);
  const byType = new Map<string, bigint>();
  const byCur = new Map<string, bigint>();
  let total = 0n,
    unpriced = 0,
    archived = 0;
  for (const p of positions) {
    // Zero-quantity and archived-account positions never count toward allocation.
    if (archivedAccs.has(p.accountId)) {
      archived++;
      continue;
    }
    if (parseQty(p.quantity) <= 0n) continue;
    if (p.marketValue === null) {
      unpriced++;
      continue;
    }
    let v: bigint;
    try {
      v = convert(
        money(BigInt(p.marketValue), p.accountCurrency),
        baseCurrency,
        asOf,
        table,
        defaultCurrencies,
      ).result.amount;
    } catch (e) {
      if (e instanceof FxRateNotFoundError) {
        missing.add(e.currency);
        continue;
      }
      throw e;
    }
    const type = insts.get(p.instrumentId)?.type ?? 'other';
    byType.set(type, (byType.get(type) ?? 0n) + v);
    byCur.set(p.instrumentCurrency, (byCur.get(p.instrumentCurrency) ?? 0n) + v);
    total += v;
  }
  // Percent with one decimal (the module-level pct helper is basis points).
  const pctOf = (num: bigint, den: bigint): string | null => {
    if (den <= 0n) return null;
    const x = (num * 1000n) / den;
    return `${x / 10n}.${x % 10n}`;
  };
  const desc = (a: { value: string }, b: { value: string }) => {
    const x = BigInt(a.value),
      y = BigInt(b.value);
    return x === y ? 0 : x < y ? 1 : -1;
  };
  return {
    asOf,
    baseCurrency,
    missingRates: [...missing].sort(),
    unpricedPositions: unpriced,
    archivedPositions: archived,
    total: total.toString(),
    byType: [...byType.entries()]
      .map(([type, value]) => ({ type, value: value.toString(), pct: pctOf(value, total) }))
      .sort(desc),
    byCurrency: [...byCur.entries()]
      .map(([currency, value]) => ({
        currency,
        value: value.toString(),
        pct: pctOf(value, total),
      }))
      .sort(desc),
  };
}

/** Realized gains and dividends for one calendar year, per account and instrument, in account currency (weighted-average cost basis). */
export async function yearlySummary(db: Conn, userId: string, year: number, accountId?: string) {
  const evs = await listEvents(db, userId, { accountId, to: `${year}-12-31` });
  const groups = new Map<string, EventRow[]>();
  for (const e of evs) {
    const k = `${e.accountId}|${e.instrumentId}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(e);
  }
  const accIds = [...new Set(evs.map((e) => e.accountId))];
  const instIds = [...new Set(evs.map((e) => e.instrumentId))];
  const accs = new Map(
    (accIds.length ? await db.select().from(accounts).where(inArray(accounts.id, accIds)) : []).map(
      (a) => [a.id, a],
    ),
  );
  const insts = new Map(
    (instIds.length
      ? await db.select().from(instruments).where(inArray(instruments.id, instIds))
      : []
    ).map((a) => [a.id, a]),
  );
  const cfg = await getCostBasisConfig(db, userId);
  const rows = [];
  const totals = new Map<
    string,
    Record<'proceeds' | 'costBasis' | 'fees' | 'realized' | 'dividends', bigint>
  >();
  for (const [k, list] of groups) {
    const [aid, iid] = k.split('|') as [string, string];
    const y = yearlyActivity(list.sort(byReplay).map(toCore), year, methodFor(cfg, aid));
    if (!y.active) continue;
    const acc = accs.get(aid)!;
    const t = totals.get(acc.currency) ?? {
      proceeds: 0n,
      costBasis: 0n,
      fees: 0n,
      realized: 0n,
      dividends: 0n,
    };
    for (const f of ['proceeds', 'costBasis', 'fees', 'realized', 'dividends'] as const)
      t[f] += y[f];
    totals.set(acc.currency, t);
    rows.push({
      accountId: aid,
      accountName: acc.name,
      currency: acc.currency,
      method: methodLabel(methodFor(cfg, aid)),
      instrumentId: iid,
      symbol: insts.get(iid)!.symbol,
      name: insts.get(iid)!.name,
      proceeds: y.proceeds.toString(),
      costBasis: y.costBasis.toString(),
      fees: y.fees.toString(),
      realized: y.realized.toString(),
      dividends: y.dividends.toString(),
    });
  }
  rows.sort(
    (a, b) => a.accountName.localeCompare(b.accountName) || a.symbol.localeCompare(b.symbol),
  );
  return {
    year,
    method: methodLabel(cfg.defaultMethod),
    rows,
    totals: [...totals.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, t]) => ({
        currency,
        proceeds: t.proceeds.toString(),
        costBasis: t.costBasis.toString(),
        fees: t.fees.toString(),
        realized: t.realized.toString(),
        dividends: t.dividends.toString(),
      })),
  };
}

/** Realized gains and basis (all time, per account currency) under a proposed config vs the saved one. */
export async function compareCostBasis(db: Conn, userId: string, proposed: CostBasisConfig) {
  const current = await getCostBasisConfig(db, userId);
  const evs = await listEvents(db, userId, {});
  const groups = new Map<string, EventRow[]>();
  for (const e of evs) {
    const k = `${e.accountId}|${e.instrumentId}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(e);
  }
  const accIds = [...new Set(evs.map((e) => e.accountId))];
  const accs = new Map(
    (accIds.length ? await db.select().from(accounts).where(inArray(accounts.id, accIds)) : []).map(
      (a) => [a.id, a],
    ),
  );
  const by = new Map<
    string,
    Record<'beforeRealized' | 'afterRealized' | 'beforeBasis' | 'afterBasis', bigint>
  >();
  for (const [k, list] of groups) {
    const aid = k.split('|')[0]!;
    const cur = accs.get(aid)!.currency;
    const core = list.sort(byReplay).map(toCore);
    const b = computePosition(core, undefined, methodFor(current, aid));
    const a = computePosition(core, undefined, methodFor(proposed, aid));
    const t = by.get(cur) ?? {
      beforeRealized: 0n,
      afterRealized: 0n,
      beforeBasis: 0n,
      afterBasis: 0n,
    };
    t.beforeRealized += b.realizedPnl;
    t.afterRealized += a.realizedPnl;
    t.beforeBasis += b.costBasis;
    t.afterBasis += a.costBasis;
    by.set(cur, t);
  }
  return {
    currencies: [...by.entries()]
      .sort(([x], [y]) => x.localeCompare(y))
      .map(([currency, t]) => ({
        currency,
        beforeRealized: t.beforeRealized.toString(),
        afterRealized: t.afterRealized.toString(),
        realizedChange: (t.afterRealized - t.beforeRealized).toString(),
        beforeBasis: t.beforeBasis.toString(),
        afterBasis: t.afterBasis.toString(),
      })),
  };
}

/** Open lots of one holding under the method that applies to its account (the lot view). */
export async function listLots(db: Conn, userId: string, accountId: string, instrumentId: string) {
  const [acc] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)));
  if (!acc) throw new HttpError(404, 'Account not found');
  const cfg = await getCostBasisConfig(db, userId);
  const method = methodFor(cfg, accountId);
  const rows = await loadHolding(db, accountId, instrumentId);
  const core = rows.map(toCore);
  return {
    method,
    fifoFallbacks: computePosition(core, undefined, method).fifoFallbacks ?? 0,
    lots: openLots(core, undefined, method).map((l) => ({
      index: l.index,
      date: l.date,
      quantity: fmtScaled(l.quantity),
      cost: l.cost.toString(),
    })),
  };
}

/** Store (or clear, with null) the lots a sell draws from. The event's amounts and dates never change. */
export async function setLotAllocations(
  db: Db,
  userId: string,
  eventId: string,
  allocations: { lot: number; quantity: string }[] | null,
): Promise<EventRow> {
  return db.transaction(async (tx) => {
    const ev = await getEvent(tx, userId, eventId);
    if (ev.type !== 'sell') throw new HttpError(422, 'Only a sell can pick lots');
    const before = await loadHolding(tx, ev.accountId, ev.instrumentId);
    const was = computePosition(before.map(toCore), undefined, 'specific').fifoFallbacks ?? 0;
    const [row] = await tx
      .update(investmentEvents)
      .set({ lotAllocations: allocations, updatedAt: sql`now()` })
      .where(eq(investmentEvents.id, eventId))
      .returning();
    const after = await loadHolding(tx, ev.accountId, ev.instrumentId);
    if (allocations?.length) {
      let fb: number;
      try {
        fb = computePosition(after.map(toCore), undefined, 'specific').fifoFallbacks ?? 0;
      } catch (e) {
        throw new HttpError(422, (e as Error).message);
      }
      if (fb >= was)
        throw new HttpError(
          422,
          'Those lots do not cover this sell (check lot numbers and quantities)',
        );
    }
    return row!;
  });
}

/**
 * Before and after view of one holding if a split were added (#121). Nothing is written. Cached prices are
 * counted either side of the date so the UI can warn that provider history may already be split-adjusted.
 */
export async function previewSplit(
  db: Conn,
  userId: string,
  i: { accountId: string; instrumentId: string; tradeDate: string; splitRatio: string },
) {
  const [acc] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, i.accountId), eq(accounts.userId, userId)));
  if (!acc) throw new HttpError(404, 'Account not found');
  const ratio = parseOrFail(i.splitRatio, 'Split ratio');
  if (ratio <= 0n) throw new HttpError(422, 'Split ratio must be positive');
  const method = methodFor(await getCostBasisConfig(db, userId), acc.id);
  const rows = await loadHolding(db, acc.id, i.instrumentId);
  const core = rows.map(toCore);
  const show = (p: Position) => ({
    quantity: fmtScaled(p.quantity),
    costBasis: p.costBasis.toString(),
    realizedPnl: p.realizedPnl.toString(),
  });
  const before = computePosition(core, undefined, method);
  let after: Position;
  try {
    after = computePosition(
      [...core, { type: 'split', tradeDate: i.tradeDate, splitRatio: ratio }],
      undefined,
      method,
    );
  } catch (e) {
    throw new HttpError(409, (e as Error).message);
  }
  const px = await db
    .select({ d: prices.priceDate })
    .from(prices)
    .where(eq(prices.instrumentId, i.instrumentId));
  return {
    method,
    before: show(before),
    after: show(after),
    pricesBefore: px.filter((p) => p.d < i.tradeDate).length,
    pricesOnOrAfter: px.filter((p) => p.d >= i.tradeDate).length,
  };
}
