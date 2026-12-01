import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { parseQty } from '@cash-habibi/core';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { instruments, prices } from '../db/schema.js';
import { HttpError } from '../problem.js';
import { fmtScaled, getInstrument } from './investments.js';
import { clock } from '../clock.js';

/** Test seam: replace the network with canned responses. */
export const providers: { fetch: typeof fetch } = { fetch: (...a) => fetch(...a) };

export async function setPrice(
  db: Db,
  userId: string,
  instrumentId: string,
  date: string,
  close: string,
  source = 'manual',
) {
  await getInstrument(db, userId, instrumentId);
  let v: bigint;
  try {
    v = parseQty(close);
  } catch {
    throw new HttpError(422, 'Price is not a valid decimal');
  }
  if (v <= 0n) throw new HttpError(422, 'Price must be positive');
  const c = fmtScaled(v);
  await db
    .insert(prices)
    .values({ instrumentId, priceDate: date, close: c, source })
    .onConflictDoUpdate({
      target: [prices.instrumentId, prices.priceDate],
      set: { close: c, source, updatedAt: new Date().toISOString() },
    });
  return { instrumentId, date, close: c, source };
}

export async function listPrices(
  db: Db,
  userId: string,
  instrumentId: string,
  from?: string,
  to?: string,
) {
  await getInstrument(db, userId, instrumentId);
  const rows = await db
    .select()
    .from(prices)
    .where(
      and(
        eq(prices.instrumentId, instrumentId),
        ...(from ? [gte(prices.priceDate, from)] : []),
        ...(to ? [lte(prices.priceDate, to)] : []),
      ),
    )
    .orderBy(asc(prices.priceDate));
  return rows.map((r) => ({
    instrumentId: r.instrumentId,
    date: r.priceDate,
    close: r.close,
    source: r.source,
  }));
}

type Quote = { date: string; close: string }[];

async function yahoo(symbol: string): Promise<Quote> {
  const r = await providers.fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`,
    { headers: { 'user-agent': 'cash-habibi/0.1' } },
  );
  if (!r.ok) throw new Error(`Yahoo returned ${r.status}`);
  const j = (await r.json()) as {
    chart?: {
      result?: { timestamp?: number[]; indicators?: { quote?: { close?: (number | null)[] }[] } }[];
    };
  };
  const res = j.chart?.result?.[0];
  const ts = res?.timestamp ?? [],
    cl = res?.indicators?.quote?.[0]?.close ?? [];
  const out: Quote = [];
  ts.forEach((t, i) => {
    const c = cl[i];
    if (c !== null && c !== undefined && c > 0)
      out.push({ date: new Date(t * 1000).toISOString().slice(0, 10), close: c.toFixed(10) });
  });
  return out;
}

async function coingecko(id: string, currency: string): Promise<Quote> {
  const cur = currency.toLowerCase();
  const r = await providers.fetch(
    `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=${cur}`,
  );
  if (!r.ok) throw new Error(`CoinGecko returned ${r.status}`);
  const j = (await r.json()) as Record<string, Record<string, number>>;
  const v = j[id]?.[cur];
  if (!v || v <= 0) throw new Error('CoinGecko returned no price');
  return [{ date: clock.now().toISOString().slice(0, 10), close: v.toFixed(10) }];
}

export interface RefreshResult {
  instrumentId: string;
  symbol: string;
  status: 'updated' | 'skipped' | 'failed';
  detail?: string;
  prices?: number;
}

/** Refresh prices for provider-backed instruments. A failure on one instrument never stops the others. */
export async function refreshPrices(
  db: Db,
  config: Pick<Config, 'PRICE_YAHOO_ENABLED' | 'PRICE_COINGECKO_ENABLED'>,
  userId: string,
  instrumentIds?: string[],
): Promise<RefreshResult[]> {
  const rows = (await db.select().from(instruments).where(eq(instruments.userId, userId))).filter(
    (i) => !instrumentIds || instrumentIds.includes(i.id),
  );
  const out: RefreshResult[] = [];
  for (const i of rows) {
    const base = { instrumentId: i.id, symbol: i.symbol };
    if (i.priceSource === 'manual' || !i.priceSource) {
      out.push({ ...base, status: 'skipped', detail: 'manual price source' });
      continue;
    }
    if (
      (i.priceSource === 'yahoo' && !config.PRICE_YAHOO_ENABLED) ||
      (i.priceSource === 'coingecko' && !config.PRICE_COINGECKO_ENABLED)
    ) {
      out.push({ ...base, status: 'skipped', detail: `${i.priceSource} is disabled` });
      continue;
    }
    try {
      const sym = i.sourceSymbol ?? i.symbol;
      const q = i.priceSource === 'yahoo' ? await yahoo(sym) : await coingecko(sym, i.currency);
      if (!q.length) throw new Error('No prices returned');
      for (const p of q)
        await db
          .insert(prices)
          .values({ instrumentId: i.id, priceDate: p.date, close: p.close, source: i.priceSource })
          .onConflictDoUpdate({
            target: [prices.instrumentId, prices.priceDate],
            set: { close: p.close, source: i.priceSource, updatedAt: new Date().toISOString() },
          });
      out.push({ ...base, status: 'updated', prices: q.length });
    } catch (e) {
      out.push({ ...base, status: 'failed', detail: (e as Error).message });
    }
  }
  return out;
}
