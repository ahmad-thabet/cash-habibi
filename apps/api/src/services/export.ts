import { getTableColumns, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { Db } from '../db/client.js';
import * as s from '../db/schema.js';
import { userCrypto } from './crypto.js';
import { HttpError } from '../problem.js';

export const EXPORT_VERSION = 1;

interface Spec {
  key: string;
  table: PgTable;
  /** column holding the owner, stripped from the export */ owner?: string;
  child?: { via: string; parentKey: string };
  where?: (userId: string) => SQL | undefined;
}

/** Tables in foreign-key order (parents first). Single-user: owner ids are not exported and are re-assigned on restore. */
const SPECS: Spec[] = [
  { key: 'categories', table: s.categories, owner: 'userId' },
  { key: 'payees', table: s.payees, owner: 'userId' },
  { key: 'tags', table: s.tags, owner: 'userId' },
  { key: 'accounts', table: s.accounts, owner: 'userId' },
  { key: 'instruments', table: s.instruments, owner: 'userId' },
  { key: 'prices', table: s.prices, child: { via: 'instrumentId', parentKey: 'instruments' } },
  { key: 'import_profiles', table: s.importProfiles, owner: 'userId' },
  { key: 'import_batches', table: s.importBatches, owner: 'userId' },
  { key: 'transfers', table: s.transfers, owner: 'userId' },
  { key: 'transactions', table: s.transactions, owner: 'userId' },
  {
    key: 'transaction_splits',
    table: s.transactionSplits,
    child: { via: 'transactionId', parentKey: 'transactions' },
  },
  {
    key: 'transaction_tags',
    table: s.transactionTags,
    child: { via: 'transactionId', parentKey: 'transactions' },
  },
  { key: 'investment_events', table: s.investmentEvents, owner: 'userId' },
  { key: 'scheduled_payments', table: s.scheduledPayments, owner: 'userId' },
  { key: 'payment_occurrences', table: s.paymentOccurrences, owner: 'userId' },
  { key: 'valuations', table: s.valuations, owner: 'userId' },
  { key: 'budgets', table: s.budgets, owner: 'userId' },
  {
    key: 'balance_assertions',
    table: s.balanceAssertions,
    child: { via: 'accountId', parentKey: 'accounts' },
  },
  { key: 'counterparties', table: s.counterparties, owner: 'userId' },
  { key: 'people_entries', table: s.peopleEntries, owner: 'userId' },
];

type Row = Record<string, unknown>;
const colsOf = (t: PgTable) =>
  getTableColumns(t) as Record<string, { name: string; columnType: string; dataType: string }>;

const toJson = (v: unknown): unknown => (typeof v === 'bigint' ? v.toString() : v);
const fromJson = (c: { columnType: string }, v: unknown): unknown =>
  v !== null && v !== undefined && c.columnType === 'PgBigInt64' ? BigInt(v as string) : v;

const SECRET_FREE_SETTINGS = [
  'email',
  'displayName',
  'baseCurrency',
  'locale',
  'timezone',
  'weekendDays',
  'weekStartsOn',
] as const;

/** Full, schema-versioned backup of the user's data. Password hashes and sessions are never exported. */
export async function exportJson(db: Db, userId: string) {
  const [user] = await db.select().from(s.users).where(eq(s.users.id, userId));
  if (!user) throw new HttpError(404, 'User not found');
  const settings: Row = {};
  for (const k of SECRET_FREE_SETTINGS) settings[k] = (user as Row)[k];
  const tables: Record<string, Row[]> = {};
  const idsOf = new Map<string, Set<string>>();
  for (const spec of SPECS) {
    const cols = colsOf(spec.table);
    let rows: Row[];
    if (spec.owner) {
      const t = spec.table as unknown as Record<string, never>;
      rows = (await db
        .select()
        .from(spec.table as PgTable)
        .where(eq(t[spec.owner] as never, userId as never))) as Row[];
    } else {
      const parents = idsOf.get(spec.child!.parentKey) ?? new Set();
      rows = ((await db.select().from(spec.table as PgTable)) as Row[]).filter((r) =>
        parents.has(r[spec.child!.via] as string),
      );
    }
    if (spec.key === 'transactions' || spec.key === 'instruments' || spec.key === 'accounts')
      idsOf.set(spec.key, new Set(rows.map((r) => r.id as string)));
    const sorted = rows.map((r) => {
      const o: Row = {};
      for (const k of Object.keys(cols))
        if (k !== spec.owner)
          o[k] =
            spec.key === 'import_profiles' && k === 'mapping'
              ? userCrypto(userId).decrypt(r[k])
              : toJson(r[k]);
      return o;
    });
    sorted.sort((a, b) =>
      JSON.stringify(
        a.id ?? [a.transactionId ?? a.instrumentId, a.tagId ?? a.priceDate],
      ).localeCompare(
        JSON.stringify(b.id ?? [b.transactionId ?? b.instrumentId, b.tagId ?? b.priceDate]),
      ),
    );
    tables[spec.key] = sorted;
  }
  const fx = await db.select().from(s.fxRates).where(eq(s.fxRates.source, 'manual'));
  tables.fx_rates_manual = fx
    .map((r) => ({ ...r }))
    .sort((a, b) => (a.currency + a.rateDate).localeCompare(b.currency + b.rateDate));
  return { version: EXPORT_VERSION, settings, tables };
}

export type ExportDoc = Awaited<ReturnType<typeof exportJson>>;

/**
 * Destructive restore of an export into an existing (fresh) user. Used by tests and operations tooling; it is
 * deliberately not exposed over HTTP (restore is via pg_restore in v1, see plan section 8).
 */
export async function restoreJson(db: Db, userId: string, doc: ExportDoc): Promise<void> {
  if (doc.version !== EXPORT_VERSION) throw new Error(`Unsupported export version ${doc.version}`);
  await db.transaction(async (tx) => {
    // #117: a full restore is not logged row by row (the activity-log triggers read this flag).
    await tx.execute(sql`SELECT set_config('ledger.skip_activity', 'on', true)`);
    // wipe in reverse FK order
    for (const spec of [...SPECS].reverse()) {
      const t = spec.table as unknown as Record<string, never>;
      if (spec.key === 'balance_assertions') {
        await tx
          .delete(s.balanceAssertions)
          .where(
            inArray(
              s.balanceAssertions.accountId,
              tx
                .select({ id: s.accounts.id })
                .from(s.accounts)
                .where(eq(s.accounts.userId, userId)),
            ),
          );
      }
      if (spec.owner) {
        if (spec.key === 'categories') {
          await tx
            .update(s.payees)
            .set({ defaultCategoryId: null })
            .where(eq(s.payees.userId, userId));
          await tx
            .update(s.categories)
            .set({ parentId: null })
            .where(eq(s.categories.userId, userId));
        }
        await tx.delete(spec.table as PgTable).where(eq(t[spec.owner] as never, userId as never));
      }
    }
    await tx.delete(s.fxRates).where(eq(s.fxRates.source, 'manual'));
    await tx
      .update(s.users)
      .set(doc.settings as Partial<typeof s.users.$inferInsert>)
      .where(eq(s.users.id, userId));
    for (const spec of SPECS) {
      const cols = colsOf(spec.table);
      const rows = doc.tables[spec.key] ?? [];
      const mk = (r: Row) => {
        const o: Row = {};
        for (const [k, c] of Object.entries(cols)) if (k in r) o[k] = fromJson(c, r[k]);
        if (spec.owner) o[spec.owner] = userId;
        if (spec.key === 'import_profiles' && 'mapping' in o)
          o.mapping = userCrypto(userId).encrypt(o.mapping);
        return o;
      };
      let mapped = rows.map(mk);
      // self reference (category parents) and payee -> category: insert parents first, then fix links
      if (spec.key === 'categories') {
        const parents = new Map(mapped.map((r) => [r.id as string, r.parentId as string | null]));
        const depth = (id: string): number => {
          let d = 0;
          let p = parents.get(id) ?? null;
          while (p) {
            d++;
            p = parents.get(p) ?? null;
          }
          return d;
        };
        mapped = mapped.sort((a, b) => depth(a.id as string) - depth(b.id as string));
      }
      for (let i = 0; i < mapped.length; i += 500)
        await tx.insert(spec.table as PgTable).values(mapped.slice(i, i + 500) as never);
    }
    for (const r of doc.tables.fx_rates_manual ?? [])
      await tx
        .insert(s.fxRates)
        .values(r as typeof s.fxRates.$inferInsert)
        .onConflictDoUpdate({
          target: [s.fxRates.currency, s.fxRates.rateDate],
          set: { perUsd: r.perUsd as string, source: 'manual' },
        });
  });
}

// ---- CSV export

const CSV_RESOURCES: Record<string, { table: PgTable; owner?: string }> = {
  accounts: { table: s.accounts, owner: 'userId' },
  transactions: { table: s.transactions, owner: 'userId' },
  scheduled_payments: { table: s.scheduledPayments, owner: 'userId' },
  investment_events: { table: s.investmentEvents, owner: 'userId' },
  net_worth_snapshots: { table: s.netWorthSnapshots, owner: 'userId' },
};
export const CSV_RESOURCE_NAMES = Object.keys(CSV_RESOURCES);

export function csvEscape(v: unknown): string {
  let t =
    v === null || v === undefined
      ? ''
      : typeof v === 'bigint'
        ? v.toString()
        : typeof v === 'object'
          ? JSON.stringify(v)
          : String(v);
  // Neutralize spreadsheet formula injection in text cells (leading = + @ - that are not plain numbers).
  if (/^[=+@\t\r]/.test(t) || (/^-/.test(t) && !/^-\d+(\.\d+)?$/.test(t))) t = `'${t}`;
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export async function exportCsv(db: Db, userId: string, resource: string): Promise<string> {
  const spec = CSV_RESOURCES[resource];
  if (!spec)
    throw new HttpError(422, `Unknown resource. Use one of: ${CSV_RESOURCE_NAMES.join(', ')}`);
  const cols = colsOf(spec.table);
  const t = spec.table as unknown as Record<string, never>;
  const rows = (await db
    .select()
    .from(spec.table as PgTable)
    .where(eq(t[spec.owner!] as never, userId as never))) as Row[];
  const keys = Object.keys(cols).filter((k) => k !== spec.owner);
  const head = keys.map((k) => cols[k]!.name).join(',');
  const body = rows.map((r) => keys.map((k) => csvEscape(r[k])).join(','));
  return [head, ...body].join('\r\n') + '\r\n';
}
