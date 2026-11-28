import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { DEFAULT_PEGS, parseRate, todayIn } from '@ledger/core';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { accounts, fxRates, instruments, users } from '../db/schema.js';
import { HttpError } from '../problem.js';
import { providers } from './prices.js';

export interface ProviderFlags { fxFrankfurter: boolean; fxErapi: boolean; priceYahoo: boolean; priceCoingecko: boolean }
export const providerKeys = ['fxFrankfurter', 'fxErapi', 'priceYahoo', 'priceCoingecko'] as const;
type Stored = Partial<ProviderFlags>;

/** An env flag set to false is a hard off the UI cannot override; otherwise the user's choice applies (default on). */
export function effectiveFlags(config: Pick<Config, 'FX_FRANKFURTER_ENABLED' | 'FX_ERAPI_ENABLED' | 'PRICE_YAHOO_ENABLED' | 'PRICE_COINGECKO_ENABLED'>, stored: unknown): ProviderFlags & { lockedOff: string[] } {
  const s = (stored ?? {}) as Stored;
  const env = { fxFrankfurter: config.FX_FRANKFURTER_ENABLED, fxErapi: config.FX_ERAPI_ENABLED, priceYahoo: config.PRICE_YAHOO_ENABLED, priceCoingecko: config.PRICE_COINGECKO_ENABLED };
  const out = { ...env } as ProviderFlags;
  for (const k of providerKeys) out[k] = env[k] && s[k] !== false;
  return { ...out, lockedOff: providerKeys.filter((k) => !env[k]) };
}

export async function getProviderSettings(db: Db, config: Parameters<typeof effectiveFlags>[0], userId: string) {
  const [u] = await db.select({ p: users.providerSettings }).from(users).where(eq(users.id, userId));
  return effectiveFlags(config, u?.p);
}
export async function setProviderSettings(db: Db, config: Parameters<typeof effectiveFlags>[0], userId: string, patch: Stored) {
  const [u] = await db.select({ p: users.providerSettings }).from(users).where(eq(users.id, userId));
  const next = { ...((u?.p ?? {}) as Stored), ...patch };
  await db.update(users).set({ providerSettings: next, updatedAt: new Date().toISOString() }).where(eq(users.id, userId));
  return effectiveFlags(config, next);
}

const rateStr = (n: unknown): string | null => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n.toFixed(10) : null);

export interface FxRefreshResult { date: string; updated: Record<string, string>; missing: string[]; sources: string[] }

/**
 * Fills today's USD-based rates for every currency the user holds. Order (ADR-0002): Frankfurter, then open.er-api.com;
 * pegged currencies come from the seeded peg rows. Manual rows are never overwritten, and a currency no provider
 * covers is reported as missing rather than guessed.
 */
export async function refreshFx(db: Db, flags: ProviderFlags, userId: string): Promise<FxRefreshResult> {
  const [u] = await db.select({ tz: users.timezone, base: users.baseCurrency }).from(users).where(eq(users.id, userId));
  const today = todayIn(u!.tz);
  const held = new Set<string>([u!.base]);
  for (const a of await db.selectDistinct({ c: accounts.currency }).from(accounts).where(eq(accounts.userId, userId))) held.add(a.c);
  for (const i of await db.selectDistinct({ c: instruments.currency }).from(instruments).where(eq(instruments.userId, userId))) held.add(i.c);
  held.delete('USD');
  for (const p of Object.keys(DEFAULT_PEGS)) held.delete(p);
  let need = [...held].sort();
  const updated: Record<string, string> = {};
  const sources: string[] = [];
  const save = async (cur: string, per: string, src: 'frankfurter' | 'erapi') => {
    parseRate(per);
    await db.insert(fxRates).values({ currency: cur, rateDate: today, perUsd: per, source: src })
      .onConflictDoUpdate({ target: [fxRates.currency, fxRates.rateDate], set: { perUsd: per, source: src, updatedAt: new Date().toISOString() }, setWhere: ne(fxRates.source, 'manual') });
    updated[cur] = per;
  };
  const known = new Set((await db.execute(sql`select code from currencies`)).rows.map((r) => String((r as { code: string }).code)));
  need = need.filter((c) => known.has(c));
  // Count provider attempts and outright failures: when every provider we tried is down, that is an outage,
  // not "currencies nobody covers", and the caller must hear about it (the scheduled job retries next tick).
  let attempted = 0;
  let unreachable = 0;
  if (need.length && flags.fxFrankfurter) {
    attempted++;
    try {
      const r = await providers.fetch(`https://api.frankfurter.dev/v1/latest?from=USD&to=${need.join(',')}`);
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as { rates?: Record<string, number> };
      for (const c of need) { const v = rateStr(j.rates?.[c]); if (v) await save(c, v, 'frankfurter'); }
      sources.push('frankfurter');
    } catch { unreachable++; /* fall through to the next provider */ }
    need = need.filter((c) => !updated[c]);
  }
  if (need.length && flags.fxErapi) {
    attempted++;
    try {
      const r = await providers.fetch('https://open.er-api.com/v6/latest/USD');
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as { result?: string; rates?: Record<string, number> };
      if (j.result !== 'success') throw new Error('provider error');
      for (const c of need) { const v = rateStr(j.rates?.[c]); if (v) await save(c, v, 'erapi'); }
      sources.push('erapi');
    } catch { unreachable++; /* reported as missing below */ }
    need = need.filter((c) => !updated[c]);
  }
  // A manual or earlier rate may already cover what is still missing today.
  if (need.length) {
    const have = await db.selectDistinct({ c: fxRates.currency }).from(fxRates).where(and(inArray(fxRates.currency, need), eq(fxRates.rateDate, today)));
    const set = new Set(have.map((h) => h.c));
    need = need.filter((c) => !set.has(c));
  }
  if (need.length && attempted > 0 && unreachable === attempted) {
    throw new HttpError(503, `All FX providers unreachable; still missing rates for ${need.join(', ')}`);
  }
  return { date: today, updated, missing: need, sources };
}
