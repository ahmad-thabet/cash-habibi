import { and, eq, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { addMonths, monthStart, rollUp } from '@cash-habibi/core';
import type { Db } from '../db/client.js';
import { accounts, categories, payees, savedReports, tags, transactionTags } from '../db/schema.js';
import { HttpError } from '../problem.js';
import { converter, loadRates } from './reports.js';

type Conn = Db;

// ------------------------------------------------------------- the definition
export const MEASURES = ['spending', 'income', 'net'] as const;
export const GROUPINGS = ['category', 'month', 'payee', 'tag', 'account'] as const;
export const PRESETS = [
  'last_3_months',
  'last_6_months',
  'last_12_months',
  'year_to_date',
  'all_time',
  'custom',
] as const;
export const VIEWS = ['table', 'bar'] as const;

export type Measure = (typeof MEASURES)[number];
export type Grouping = (typeof GROUPINGS)[number];

export interface ReportDefinition {
  measure: Measure;
  groupBy: Grouping;
  preset: (typeof PRESETS)[number];
  /** Required when the preset is `custom`. */
  from?: string | undefined;
  to?: string | undefined;
  filters?:
    | {
        accountIds?: string[] | undefined;
        categoryIds?: string[] | undefined;
        payeeIds?: string[] | undefined;
        tagIds?: string[] | undefined;
      }
    | undefined;
  view: (typeof VIEWS)[number];
}

/** Turns a preset into a concrete range. `today` is the user's local date. */
export function resolveCustomRange(
  def: ReportDefinition,
  today: string,
): { from: string; to: string } {
  switch (def.preset) {
    case 'custom': {
      if (!def.from || !def.to)
        throw new HttpError(422, 'A custom range needs both from and to dates');
      if (def.from > def.to) throw new HttpError(422, 'from is after to');
      return { from: def.from, to: def.to };
    }
    case 'last_3_months':
      return { from: monthStart(addMonths(today, -2)), to: today };
    case 'last_6_months':
      return { from: monthStart(addMonths(today, -5)), to: today };
    case 'last_12_months':
      return { from: monthStart(addMonths(today, -11)), to: today };
    case 'year_to_date':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case 'all_time':
      return { from: '1970-01-01', to: today };
  }
}

// ------------------------------------------------------------------ the lines
interface BLine {
  txId: string;
  accountId: string;
  date: string;
  currency: string;
  amount: bigint;
  categoryId: string | null;
  payeeId: string | null;
}

/** Split-aware lines, like the spending report, but keeping the account so reports can group or filter on it. */
async function builderLines(db: Conn, userId: string, from: string, to: string): Promise<BLine[]> {
  const r = await db.execute<{
    id: string;
    account_id: string;
    d: string;
    currency: string;
    amount: string;
    category_id: string | null;
    payee_id: string | null;
  }>(sql`
    select t.id, t.account_id, t.posted_date::text d, t.currency, s.amount::text amount, s.category_id, t.payee_id
      from transactions t join accounts a on a.id = t.account_id join transaction_splits s on s.transaction_id = t.id
      where t.user_id = ${userId} and t.deleted_at is null and t.kind = 'standard' and a.include_in_net_worth and t.posted_date >= ${from} and t.posted_date <= ${to}
    union all
    select t.id, t.account_id, t.posted_date::text, t.currency, t.amount::text, t.category_id, t.payee_id
      from transactions t join accounts a on a.id = t.account_id
      where t.user_id = ${userId} and t.deleted_at is null and t.kind = 'standard' and a.include_in_net_worth and t.posted_date >= ${from} and t.posted_date <= ${to}
        and not exists (select 1 from transaction_splits s where s.transaction_id = t.id)`);
  return r.rows.map((x) => ({
    txId: x.id,
    accountId: x.account_id,
    date: x.d,
    currency: x.currency,
    amount: BigInt(x.amount),
    categoryId: x.category_id,
    payeeId: x.payee_id,
  }));
}

/** The signed value a line contributes to a measure, or null when the line is not part of it. */
const valueOf = (l: BLine, kind: Map<string, string>, measure: Measure): bigint | null => {
  const income = l.categoryId ? kind.get(l.categoryId) === 'income' : l.amount > 0n;
  const spend = l.categoryId ? kind.get(l.categoryId) === 'expense' : l.amount < 0n;
  if (measure === 'income') return income ? l.amount : null;
  if (measure === 'spending') return spend ? -l.amount : null;
  if (income) return l.amount;
  if (spend) return l.amount; // negative, so the group sums to income minus spending
  return null;
};

export interface CustomReportItem {
  key: string | null;
  name: string;
  parentId?: string | null;
  amount: string;
}
export interface CustomReportResult {
  currency: string;
  from: string;
  to: string;
  measure: Measure;
  groupBy: Grouping;
  total: string;
  incomplete: boolean;
  missingRates: string[];
  items: CustomReportItem[];
}

/** Runs a report-builder definition: filter lines, value them by the measure, convert and group. */
export async function runCustomReport(
  db: Conn,
  userId: string,
  def: ReportDefinition,
  currency: string,
  today: string,
): Promise<CustomReportResult> {
  const { from, to } = resolveCustomRange(def, today);
  const cats = await db.select().from(categories).where(eq(categories.userId, userId));
  const kind = new Map(cats.map((c) => [c.id, c.kind]));
  const { conv, missing } = converter(await loadRates(db), currency);
  let lines = await builderLines(db, userId, from, to);
  const f = def.filters ?? {};
  if (f.accountIds?.length) {
    const s = new Set(f.accountIds);
    lines = lines.filter((l) => s.has(l.accountId));
  }
  if (f.categoryIds?.length) {
    const s = new Set(f.categoryIds);
    lines = lines.filter((l) => l.categoryId !== null && s.has(l.categoryId));
  }
  if (f.payeeIds?.length) {
    const s = new Set(f.payeeIds);
    lines = lines.filter((l) => l.payeeId !== null && s.has(l.payeeId));
  }
  const tagRows =
    (def.groupBy === 'tag' || f.tagIds?.length) && lines.length
      ? await db.select().from(transactionTags)
      : [];
  const tagsOf = new Map<string, string[]>();
  for (const tr of tagRows) {
    const list = tagsOf.get(tr.transactionId) ?? [];
    list.push(tr.tagId);
    tagsOf.set(tr.transactionId, list);
  }
  if (f.tagIds?.length) {
    const s = new Set(f.tagIds);
    lines = lines.filter((l) => (tagsOf.get(l.txId) ?? []).some((id) => s.has(id)));
  }

  const own = new Map<string, bigint>();
  const add = (key: string, v: bigint) => own.set(key, (own.get(key) ?? 0n) + v);
  let total = 0n,
    incomplete = false;
  for (const l of lines) {
    const v = valueOf(l, kind, def.measure);
    if (v === null) continue;
    const c = conv(v, l.currency, l.date);
    if (c === null) {
      incomplete = true;
      continue;
    }
    total += c;
    switch (def.groupBy) {
      case 'category':
        add(l.categoryId ?? '', c);
        break;
      case 'month':
        add(l.date.slice(0, 7), c);
        break;
      case 'payee':
        add(l.payeeId ?? '', c);
        break;
      case 'account':
        add(l.accountId, c);
        break;
      case 'tag': {
        const ids = tagsOf.get(l.txId) ?? [''];
        for (const id of ids) add(id, c);
        break;
      }
    }
  }

  let items: CustomReportItem[];
  if (def.groupBy === 'category') {
    const uncategorized = own.get('') ?? 0n;
    const tree = new Map(own);
    tree.delete('');
    const rolled = rollUp(cats, tree);
    if (uncategorized) rolled.set('', uncategorized);
    const byId = new Map(cats.map((c) => [c.id, c]));
    items = [...rolled].map(([id, v]) => ({
      key: id || null,
      name: id ? (byId.get(id)?.name ?? 'Unknown') : 'Uncategorized',
      parentId: id ? (byId.get(id)?.parentId ?? null) : null,
      amount: v.toString(),
    }));
  } else if (def.groupBy === 'month') {
    items = [...own]
      .map(([k, v]) => ({ key: k, name: k, amount: v.toString() }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } else {
    const names = new Map<string, string>();
    if (def.groupBy === 'payee')
      for (const p of await db.select().from(payees).where(eq(payees.userId, userId)))
        names.set(p.id, p.name);
    else if (def.groupBy === 'tag')
      for (const tg of await db.select().from(tags).where(eq(tags.userId, userId)))
        names.set(tg.id, tg.name);
    else
      for (const a of await db.select().from(accounts).where(eq(accounts.userId, userId)))
        names.set(a.id, a.name);
    const blank =
      def.groupBy === 'payee' ? 'No payee' : def.groupBy === 'tag' ? 'Untagged' : 'Unknown';
    items = [...own].map(([k, v]) => ({
      key: k || null,
      name: k ? (names.get(k) ?? 'Unknown') : blank,
      amount: v.toString(),
    }));
    items.sort((a, b) => {
      const d = BigInt(b.amount) - BigInt(a.amount);
      return d > 0n ? 1 : d < 0n ? -1 : a.name.localeCompare(b.name);
    });
  }
  return {
    currency,
    from,
    to,
    measure: def.measure,
    groupBy: def.groupBy,
    total: total.toString(),
    incomplete,
    missingRates: [...missing].sort(),
    items,
  };
}

/** CSV of a run's result: one row per group plus a total row. */
export function customReportCsv(r: CustomReportResult): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = [[r.groupBy, 'amount', 'currency'].map(esc).join(',')];
  for (const i of r.items) rows.push([i.name, i.amount, r.currency].map(esc).join(','));
  rows.push(['Total', r.total, r.currency].map(esc).join(','));
  return rows.join('\n') + '\n';
}

// --------------------------------------------------------------- saved reports
export type SavedReportRow = typeof savedReports.$inferSelect;
export const savedReportDto = (s: SavedReportRow) => ({
  id: s.id,
  name: s.name,
  definition: s.definition as ReportDefinition,
  createdAt: s.createdAt,
  updatedAt: s.updatedAt,
});

export async function listSavedReports(db: Conn, userId: string) {
  const rows = await db.select().from(savedReports).where(eq(savedReports.userId, userId));
  return rows.sort((a, b) => a.name.localeCompare(b.name)).map(savedReportDto);
}

export async function createSavedReport(
  db: Db,
  userId: string,
  name: string,
  definition: ReportDefinition,
) {
  const [row] = await db
    .insert(savedReports)
    .values({
      id: uuidv7(),
      userId,
      name,
      definition: definition as unknown as Record<string, unknown>,
    })
    .returning()
    .catch(() => {
      throw new HttpError(409, 'A saved report with this name already exists');
    });
  return savedReportDto(row!);
}

export async function getSavedReport(db: Conn, userId: string, id: string) {
  const [row] = await db
    .select()
    .from(savedReports)
    .where(and(eq(savedReports.id, id), eq(savedReports.userId, userId)));
  if (!row) throw new HttpError(404, 'Saved report not found');
  return savedReportDto(row);
}

export async function patchSavedReport(
  db: Db,
  userId: string,
  id: string,
  p: { name?: string | undefined; definition?: ReportDefinition | undefined },
) {
  await getSavedReport(db, userId, id);
  const set: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  if (p.name !== undefined) set['name'] = p.name;
  if (p.definition !== undefined) set['definition'] = p.definition;
  const [row] = await db
    .update(savedReports)
    .set(set)
    .where(eq(savedReports.id, id))
    .returning()
    .catch(() => {
      throw new HttpError(409, 'A saved report with this name already exists');
    });
  return savedReportDto(row!);
}

export async function deleteSavedReport(db: Db, userId: string, id: string) {
  await getSavedReport(db, userId, id);
  await db.delete(savedReports).where(eq(savedReports.id, id));
}
