import { createHash } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DATE_FORMATS, defaultCurrencies, parseAmountMinor, parseCsv, parseDateWithFormat, parseOfx, type DateFormat } from '@ledger/core';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { accounts, importBatches, importProfiles, paymentOccurrences, transactions } from '../db/schema.js';
import { appCrypto } from './crypto.js';
import { HttpError } from '../problem.js';
import { dedupeHash } from './hash.js';
import { autoMatchTransaction } from './scheduled.js';

const col = z.union([z.string().min(1), z.number().int().min(0)]);
export const mappingSchema = z.object({
  delimiter: z.enum([',', ';', '\t', '|']).default(','),
  hasHeader: z.boolean().default(true),
  /** Rows to drop before the header (bank preambles). */
  skipRows: z.number().int().min(0).max(200).default(0),
  dateColumn: col.optional(),
  dateFormat: z.enum(DATE_FORMATS).default('YYYY-MM-DD'),
  descriptionColumn: col.optional(),
  payeeColumn: col.optional(),
  externalIdColumn: col.optional(),
  /** One signed amount column, or separate debit/credit columns. */
  amountColumn: col.optional(),
  debitColumn: col.optional(),
  creditColumn: col.optional(),
  /** 'inverted': a positive number in the amount column is money out (typical for card statements). */
  signRule: z.enum(['signed', 'inverted']).default('signed'),
  decimalSeparator: z.enum(['.', ',']).default('.'),
  thousandsSeparator: z.enum([',', '.', ' ', '']).default(','),
}).strict();
export type Mapping = z.infer<typeof mappingSchema>;

export interface PreviewRow {
  line: number;
  postedDate: string | null;
  amount: string | null; // signed minor units
  description: string | null;
  externalId: string | null;
  status: 'ok' | 'duplicate' | 'error';
  reason?: string;
}

function resolveCol(ref: string | number | undefined, header: string[] | null): number | null {
  if (ref === undefined) return null;
  if (typeof ref === 'number') return ref;
  if (!header) return /^\d+$/.test(ref) ? Number(ref) : null;
  const i = header.findIndex((h) => h.trim().toLowerCase() === ref.trim().toLowerCase());
  return i === -1 ? null : i;
}

export function parseRows(format: 'csv' | 'ofx', text: string, m: Mapping, digits: number): PreviewRow[] {
  if (format === 'ofx') {
    const { transactions: txs } = parseOfx(text);
    return txs.map((t, i) => {
      const amt = parseAmountMinor(t.amount, digits, { decimalSeparator: '.', thousandsSeparator: '' });
      const base = { line: i + 1, postedDate: t.date, description: [t.name, t.memo].filter(Boolean).join(' ') || null, externalId: t.fitId };
      if (amt === null) return { ...base, amount: null, status: 'error' as const, reason: 'Invalid amount' };
      return { ...base, amount: amt.toString(), status: 'ok' as const };
    });
  }
  const rows = parseCsv(text, m.delimiter).slice(m.skipRows);
  const header = m.hasHeader ? (rows.shift() ?? []) : null;
  const di = resolveCol(m.dateColumn, header), ei = resolveCol(m.descriptionColumn, header), pi = resolveCol(m.payeeColumn, header), xi = resolveCol(m.externalIdColumn, header);
  const ai = resolveCol(m.amountColumn, header), debi = resolveCol(m.debitColumn, header), crei = resolveCol(m.creditColumn, header);
  if (di === null) throw new HttpError(422, 'Mapping: date column not found');
  if (ai === null && debi === null && crei === null) throw new HttpError(422, 'Mapping: amount (or debit/credit) columns not found');
  const lineBase = m.skipRows + (m.hasHeader ? 1 : 0);
  const fmt = { decimalSeparator: m.decimalSeparator, thousandsSeparator: m.thousandsSeparator };
  return rows.map((r, idx): PreviewRow => {
    const line = lineBase + idx + 1;
    const cell = (i: number | null) => (i === null ? '' : (r[i] ?? '').trim());
    const description = [cell(ei), cell(pi) && cell(pi) !== cell(ei) ? cell(pi) : ''].filter(Boolean).join(' ') || null;
    const out = { line, postedDate: null as string | null, amount: null as string | null, description, externalId: cell(xi) || null };
    const date = parseDateWithFormat(cell(di), m.dateFormat as DateFormat);
    if (!date) return { ...out, status: 'error', reason: `Invalid date "${cell(di)}" (expected ${m.dateFormat})` };
    out.postedDate = date;
    let amt: bigint | null;
    if (ai !== null) {
      amt = parseAmountMinor(cell(ai), digits, fmt);
      if (amt !== null && m.signRule === 'inverted') amt = -amt;
    } else {
      const deb = cell(debi) ? parseAmountMinor(cell(debi), digits, fmt) : 0n;
      const cre = cell(crei) ? parseAmountMinor(cell(crei), digits, fmt) : 0n;
      amt = deb === null || cre === null ? null : (cre < 0n ? -cre : cre) - (deb < 0n ? -deb : deb);
    }
    if (amt === null) return { ...out, status: 'error', reason: 'Invalid amount' };
    return { ...out, amount: amt.toString(), status: 'ok' };
  });
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/**
 * Mark duplicates. External id first (exact match on account + external_id, deleted rows included because the
 * unique index covers them), then dedupe_hash: with k existing rows and m identical rows in the file, the first k
 * are duplicates and the surplus imports, so two real coffees on one day are not collapsed into one.
 */
export async function markDuplicates(db: Db, acc: typeof accounts.$inferSelect, rows: PreviewRow[]): Promise<PreviewRow[]> {
  const out = rows.map((r) => ({ ...r }));
  const ext = out.filter((r) => r.status === 'ok' && r.externalId);
  if (ext.length) {
    const found = await db.select({ e: transactions.externalId }).from(transactions).where(and(eq(transactions.accountId, acc.id), inArray(transactions.externalId, ext.map((r) => r.externalId!))));
    const have = new Set(found.map((f) => f.e));
    const seen = new Set<string>();
    for (const r of ext) {
      if (have.has(r.externalId!)) { r.status = 'duplicate'; r.reason = 'Already imported (same external id)'; }
      else if (seen.has(r.externalId!)) { r.status = 'duplicate'; r.reason = 'Repeated external id in this file'; }
      seen.add(r.externalId!);
    }
  }
  const groups = new Map<string, PreviewRow[]>();
  for (const r of out) {
    if (r.status !== 'ok' || r.externalId) continue;
    const h = dedupeHash(acc.id, r.postedDate!, BigInt(r.amount!), r.description);
    groups.set(h, [...(groups.get(h) ?? []), r]);
  }
  if (groups.size) {
    const res = await db.execute<{ dedupe_hash: string; n: number }>(sql`
      select dedupe_hash, count(*)::int n from transactions
      where account_id = ${acc.id} and deleted_at is null and external_id is null and dedupe_hash in (${sql.join([...groups.keys()].map((h) => sql`${h}`), sql`, `)})
      group by dedupe_hash`);
    const counts = new Map(res.rows.map((r) => [r.dedupe_hash, r.n]));
    for (const [h, rs] of groups) {
      const k = counts.get(h) ?? 0;
      rs.slice(0, k).forEach((r) => { r.status = 'duplicate'; r.reason = 'Matches an existing transaction (same date, amount and description)'; });
    }
  }
  return out;
}

const summarize = (rows: PreviewRow[]) => ({
  rowsTotal: rows.length,
  rowsImported: rows.filter((r) => r.status === 'ok').length,
  rowsDuplicate: rows.filter((r) => r.status === 'duplicate').length,
  rowsError: rows.filter((r) => r.status === 'error').length,
});

export async function loadMapping(db: Db, userId: string, profileId: string | undefined, inline: unknown | undefined) {
  if (profileId) {
    const [p] = await db.select().from(importProfiles).where(and(eq(importProfiles.id, profileId), eq(importProfiles.userId, userId)));
    if (!p) throw new HttpError(404, 'Import profile not found');
    return { format: p.format as 'csv' | 'xlsx' | 'ofx', mapping: mappingSchema.parse(appCrypto().decrypt(p.mapping)) };
  }
  if (inline) return { format: 'csv' as const, mapping: mappingSchema.parse(inline) };
  throw new HttpError(422, 'Provide a profile or a mapping');
}

export async function previewImport(db: Db, userId: string, input: { accountId: string; filename: string; file: Buffer; format: 'csv' | 'xlsx' | 'ofx'; mapping: Mapping }) {
  const [acc] = await db.select().from(accounts).where(and(eq(accounts.id, input.accountId), eq(accounts.userId, userId)));
  if (!acc) throw new HttpError(404, 'Account not found');
  if (acc.valuationMode === 'manual') throw new HttpError(409, 'Manual-valuation accounts do not accept transactions');
  if (input.format === 'xlsx') throw new HttpError(422, 'XLSX import is not supported yet; export the sheet as CSV');
  const digits = defaultCurrencies.digits(acc.currency);
  const hash = sha(input.file);
  const [existing] = await db.select().from(importBatches).where(and(eq(importBatches.accountId, acc.id), eq(importBatches.fileSha256, hash)));
  if (existing?.status === 'committed') throw new HttpError(409, `This file was already imported (batch ${existing.id}). Revert that batch first to import it again.`);
  const text = new TextDecoder('utf-8').decode(input.file);
  let rows = parseRows(input.format, text, input.mapping, digits);
  rows = rows.map((r) => (r.status === 'ok' && r.postedDate! < acc.openingDate ? { ...r, status: 'error' as const, reason: `Before the account opening date (${acc.openingDate})` } : r))
    .map((r) => (r.status === 'ok' && BigInt(r.amount!) === 0n ? { ...r, status: 'error' as const, reason: 'Zero amount' } : r));
  rows = await markDuplicates(db, acc, rows);
  const s = summarize(rows);
  const vals = { rowsTotal: s.rowsTotal, rowsImported: s.rowsImported, rowsDuplicate: s.rowsDuplicate, status: 'previewed', preview: { format: input.format, rows }, filename: input.filename, updatedAt: new Date().toISOString() };
  const [batch] = existing
    ? await db.update(importBatches).set(vals).where(eq(importBatches.id, existing.id)).returning()
    : await db.insert(importBatches).values({ id: uuidv7(), userId, accountId: acc.id, fileSha256: hash, ...vals }).returning();
  return { batch: batch!, ...s, rows };
}

export const batchDto = (b: typeof importBatches.$inferSelect) => ({
  id: b.id, accountId: b.accountId, filename: b.filename, fileSha256: b.fileSha256, rowsTotal: b.rowsTotal, rowsImported: b.rowsImported, rowsDuplicate: b.rowsDuplicate, status: b.status, createdAt: b.createdAt,
});

export async function getBatch(db: Db, userId: string, id: string) {
  const [b] = await db.select().from(importBatches).where(and(eq(importBatches.id, id), eq(importBatches.userId, userId)));
  if (!b) throw new HttpError(404, 'Import not found');
  return b;
}

/** Commit atomically: every importable row is inserted in one database transaction or none are. Then auto-match runs. */
export async function commitImport(db: Db, userId: string, batchId: string) {
  const batch = await getBatch(db, userId, batchId);
  if (batch.status !== 'previewed') throw new HttpError(409, `Import is ${batch.status}, not previewed`);
  const stored = batch.preview as { rows: PreviewRow[] } | null;
  if (!stored) throw new HttpError(409, 'Import has no preview to commit');
  const inserted = await db.transaction(async (tx) => {
    const d = tx as unknown as Db;
    const [acc] = await d.select().from(accounts).where(eq(accounts.id, batch.accountId));
    if (!acc) throw new HttpError(404, 'Account not found');
    // Re-check duplicates: the data may have changed since the preview.
    const rows = await markDuplicates(d, acc, stored.rows.map((r) => (r.status === 'duplicate' ? { ...r, status: 'ok' as const } : r)));
    const ok = rows.filter((r) => r.status === 'ok');
    const values = ok.map((r) => ({
      id: uuidv7(), userId, accountId: acc.id, currency: acc.currency, amount: BigInt(r.amount!), postedDate: r.postedDate!, kind: 'standard', status: 'cleared',
      description: r.description, externalId: r.externalId, dedupeHash: dedupeHash(acc.id, r.postedDate!, BigInt(r.amount!), r.description), importBatchId: batch.id,
    }));
    for (let i = 0; i < values.length; i += 500) await d.insert(transactions).values(values.slice(i, i + 500));
    const s = summarize(rows);
    await d.update(importBatches).set({ status: 'committed', rowsTotal: s.rowsTotal, rowsImported: values.length, rowsDuplicate: s.rowsDuplicate, preview: null, updatedAt: new Date().toISOString() }).where(eq(importBatches.id, batch.id));
    return values;
  });
  let matched = 0;
  for (const t of inserted) {
    const m = await autoMatchTransaction(db, userId, { ...t, payeeId: null });
    if (m) matched++;
  }
  return { batch: await getBatch(db, userId, batch.id), imported: inserted.length, autoMatched: matched };
}

/**
 * Revert restores the database to its pre-import state: occurrences linked to imported transactions return to
 * pending, the imported transactions are deleted outright (not soft-deleted), and the batch is marked reverted.
 */
export async function revertImport(db: Db, userId: string, batchId: string) {
  const batch = await getBatch(db, userId, batchId);
  if (batch.status !== 'committed') throw new HttpError(409, `Import is ${batch.status}, not committed`);
  return db.transaction(async (tx) => {
    const ids = (await tx.select({ id: transactions.id }).from(transactions).where(eq(transactions.importBatchId, batch.id))).map((r) => r.id);
    if (ids.length) {
      await tx.update(paymentOccurrences).set({ status: 'pending', transactionId: null, paidOn: null, actualAmount: null, matchedBy: null, matchScore: null, needsReview: false, skippedReason: null, updatedAt: new Date().toISOString() }).where(inArray(paymentOccurrences.transactionId, ids));
      await tx.delete(transactions).where(inArray(transactions.id, ids));
    }
    const [b] = await tx.update(importBatches).set({ status: 'reverted', rowsImported: 0, updatedAt: new Date().toISOString() }).where(eq(importBatches.id, batch.id)).returning();
    return { batch: b!, removed: ids.length };
  });
}


