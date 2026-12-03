import { createHash } from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  DATE_FORMATS,
  defaultCurrencies,
  parseAmountMinor,
  parseCsv,
  parseDateWithFormat,
  parseLedgerTemplate,
  parseOfx,
  parseQif,
  parseCamt053,
  type CamtParse,
  type QifDateOrder,
  type DateFormat,
} from '@cash-habibi/core';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import {
  accounts,
  categories,
  importBatches,
  importProfiles,
  payees,
  paymentOccurrences,
  tags,
  transactionTags,
  transactions,
} from '../db/schema.js';
import { convert, FxRateNotFoundError, money } from '@cash-habibi/core';
import { userCrypto } from './crypto.js';
import { HttpError } from '../problem.js';
import { loadRates } from './reports.js';
import { dedupeHash } from './hash.js';
import { autoMatchTransaction } from './scheduled.js';
import { isPgError } from '../common.js';
import {
  applyRules,
  loadCategoryMap,
  loadEnabledRules,
  type RuleApplication,
} from './importRules.js';

const col = z.union([z.string().min(1), z.number().int().min(0)]);
export const mappingSchema = z
  .object({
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
  })
  .strict();
export type Mapping = z.infer<typeof mappingSchema>;

export interface PreviewRow {
  line: number;
  postedDate: string | null;
  amount: string | null; // signed minor units
  description: string | null;
  /** The raw payee cell when the mapping names one (import rules can match on it). */
  payee?: string | null;
  externalId: string | null;
  /** 'warning': importable, but flagged for the user's eye - a heuristic (not bank-reference) duplicate. */
  status: 'ok' | 'duplicate' | 'warning' | 'error';
  reason?: string;
  /** #400: the cells as they appear in the file, so the preview can show raw vs parsed side by side. */
  rawDate?: string | null;
  rawAmount?: string | null;
  /** Set by import rules (#76) when IMPORT_RULES_ENABLED: the proposed category, the rule that produced it, or why none applied. */
  rule?: RuleApplication;
}

/** A template row carries everything needed to place it: its own account, category, payee, notes and tags. */
export interface TemplatePreviewRow extends PreviewRow {
  accountId: string | null;
  accountName: string | null;
  currency: string | null;
  /** Set when the row's currency differed from the account's and the amount was converted. */
  foreignAmount?: string | null;
  foreignCurrency?: string | null;
  category: string | null;
  payee: string | null;
  notes: string | null;
  tags: string[];
}

export interface TemplateCreates {
  categories: { name: string; kind: 'expense' | 'income' }[];
  payees: string[];
  tags: string[];
}

function resolveCol(ref: string | number | undefined, header: string[] | null): number | null {
  if (ref === undefined) return null;
  if (typeof ref === 'number') return ref;
  if (!header) return /^\d+$/.test(ref) ? Number(ref) : null; // float-ok: column index
  const i = header.findIndex((h) => h.trim().toLowerCase() === ref.trim().toLowerCase());
  return i === -1 ? null : i;
}

export const STATEMENT_ENCODINGS = [
  'utf-8',
  'utf-16le',
  'utf-16be',
  'windows-1252',
  'windows-1256',
] as const;
export type StatementEncoding = (typeof STATEMENT_ENCODINGS)[number];

/**
 * Decode a bank statement. BOMs win, then a NUL-byte heuristic catches BOM-less UTF-16,
 * then strict UTF-8, then the legacy single-byte page: windows-1256 when the decoded text
 * actually contains Arabic letters (Arabic bank exports), else windows-1252. An explicit
 * override from the preview request always wins over detection.
 */
export function decodeStatement(
  buf: Buffer,
  override?: StatementEncoding,
): { text: string; encoding: StatementEncoding } {
  if (override) return { text: new TextDecoder(override).decode(buf), encoding: override };
  const as = (enc: StatementEncoding) => ({ text: new TextDecoder(enc).decode(buf), encoding: enc });
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return as('utf-8');
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return as('utf-16le');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return as('utf-16be');
  const sample = buf.subarray(0, 4096);
  let evenNul = 0,
    oddNul = 0;
  for (let i = 0; i + 1 < sample.length; i += 2) {
    if (sample[i] === 0) evenNul++;
    if (sample[i + 1] === 0) oddNul++;
  }
  const pairs = sample.length / 2;
  if (pairs > 8 && evenNul / pairs > 0.3 && oddNul === 0) return as('utf-16be');
  if (pairs > 8 && oddNul / pairs > 0.3 && evenNul === 0) return as('utf-16le');
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return as('utf-8');
  } catch {
    const ar = new TextDecoder('windows-1256').decode(buf);
    const arabic = (ar.match(/[\u0600-\u06ff]/g) ?? []).length;
    if (arabic >= 2) return { text: ar, encoding: 'windows-1256' };
    return as('windows-1252');
  }
}

export interface ParsedRows {
  rows: PreviewRow[];
  /** CAMT.053 only: the statement's closing balance as decimal text, when the file carries one. */
  closingBalance: string | null;
}

export function parseRows(
  format: 'csv' | 'ofx' | 'qif' | 'camt',
  text: string,
  m: Mapping,
  digits: number,
  dateOrder?: QifDateOrder,
): ParsedRows {
  if (format === 'qif' || format === 'camt') {
    const parsed = format === 'qif' ? parseQif(text, dateOrder ?? 'dmy') : parseCamt053(text);
    const ok = parsed.rows.map((t, i): PreviewRow => {
      const amt = parseAmountMinor(t.amount, digits, {
        decimalSeparator: '.',
        thousandsSeparator: '',
      });
      const base = {
        line: i + 1,
        postedDate: t.date,
        description: [t.name, t.memo].filter(Boolean).join(' ') || null,
        externalId: t.ref,
      };
      if (amt === null) return { ...base, amount: null, status: 'error', reason: 'Invalid amount' };
      return { ...base, amount: amt.toString(), status: 'ok' };
    });
    const bad = parsed.errors.map((e): PreviewRow => ({
      line: e.line,
      postedDate: null,
      amount: null,
      description: null,
      externalId: null,
      status: 'error',
      reason: e.message,
    }));
    return {
      rows: [...ok, ...bad],
      closingBalance: format === 'camt' ? (parsed as CamtParse).closingBalance : null,
    };
  }
  if (format === 'ofx') {
    const { transactions: txs } = parseOfx(text);
    return {
      closingBalance: null,
      rows: txs.map((t, i) => {
      const amt = parseAmountMinor(t.amount, digits, {
        decimalSeparator: '.',
        thousandsSeparator: '',
      });
      const base = {
        line: i + 1,
        postedDate: t.date,
        description: [t.name, t.memo].filter(Boolean).join(' ') || null,
        externalId: t.fitId,
      };
      if (amt === null)
        return { ...base, amount: null, status: 'error' as const, reason: 'Invalid amount' };
      return { ...base, amount: amt.toString(), status: 'ok' as const };
      }),
    };
  }
  const rows = parseCsv(text, m.delimiter).slice(m.skipRows);
  const header = m.hasHeader ? (rows.shift() ?? []) : null;
  const di = resolveCol(m.dateColumn, header),
    ei = resolveCol(m.descriptionColumn, header),
    pi = resolveCol(m.payeeColumn, header),
    xi = resolveCol(m.externalIdColumn, header);
  const ai = resolveCol(m.amountColumn, header),
    debi = resolveCol(m.debitColumn, header),
    crei = resolveCol(m.creditColumn, header);
  if (di === null) throw new HttpError(422, 'Mapping: date column not found');
  if (ai === null && debi === null && crei === null)
    throw new HttpError(422, 'Mapping: amount (or debit/credit) columns not found');
  const lineBase = m.skipRows + (m.hasHeader ? 1 : 0);
  const fmt = { decimalSeparator: m.decimalSeparator, thousandsSeparator: m.thousandsSeparator };
  const mapped = rows.map((r, idx): PreviewRow => {
    const line = lineBase + idx + 1;
    const cell = (i: number | null) => (i === null ? '' : (r[i] ?? '').trim());
    const description =
      [cell(ei), cell(pi) && cell(pi) !== cell(ei) ? cell(pi) : ''].filter(Boolean).join(' ') ||
      null;
    const out = {
      line,
      postedDate: null as string | null,
      amount: null as string | null,
      description,
      payee: cell(pi) || null,
      externalId: cell(xi) || null,
      rawDate: cell(di) || null,
      rawAmount:
        ai !== null
          ? cell(ai) || null
          : [cell(debi), cell(crei)].filter(Boolean).join(' / ') || null,
    };
    const date = parseDateWithFormat(cell(di), m.dateFormat as DateFormat);
    if (!date)
      return {
        ...out,
        status: 'error',
        reason: `Invalid date "${cell(di)}" (expected ${m.dateFormat})`,
      };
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
  return { rows: mapped, closingBalance: null };
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/**
 * Mark duplicates. External id first (exact match on account + external_id, deleted rows included because the
 * unique index covers them), then dedupe_hash: with k existing rows and m identical rows in the file, the first k
 * are duplicates and the surplus imports, so two real coffees on one day are not collapsed into one.
 */
export async function markDuplicates(
  db: Db,
  acc: typeof accounts.$inferSelect,
  rows: PreviewRow[],
): Promise<PreviewRow[]> {
  const out = rows.map((r) => ({ ...r }));
  const ext = out.filter((r) => r.status === 'ok' && r.externalId);
  if (ext.length) {
    const found = await db
      .select({ e: transactions.externalId })
      .from(transactions)
      .where(
        and(
          eq(transactions.accountId, acc.id),
          inArray(
            transactions.externalId,
            ext.map((r) => r.externalId!),
          ),
        ),
      );
    const have = new Set(found.map((f) => f.e));
    const seen = new Set<string>();
    for (const r of ext) {
      if (have.has(r.externalId!)) {
        r.status = 'duplicate';
        r.reason = 'Already imported (same external id)';
      } else if (seen.has(r.externalId!)) {
        r.status = 'duplicate';
        r.reason = 'Repeated external id in this file';
      }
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
      where account_id = ${acc.id} and deleted_at is null and external_id is null and dedupe_hash in (${sql.join(
        [...groups.keys()].map((h) => sql`${h}`),
        sql`, `,
      )})
      group by dedupe_hash`);
    const counts = new Map(res.rows.map((r) => [r.dedupe_hash, r.n]));
    for (const [h, rs] of groups) {
      const k = counts.get(h) ?? 0;
      // A13: a same-day same-amount match is a warning the user can override at commit,
      // not an automatic skip; only a bank reference (external id) is a hard duplicate.
      rs.slice(0, k).forEach((r) => {
        r.status = 'warning';
        r.reason = 'Possible duplicate: matches an existing transaction (same date, amount and description)';
      });
    }
  }
  return out;
}

const summarize = (rows: PreviewRow[]) => ({
  rowsTotal: rows.length,
  rowsImported: rows.filter((r) => r.status === 'ok' || r.status === 'warning').length,
  rowsDuplicate: rows.filter((r) => r.status === 'duplicate').length,
  rowsWarning: rows.filter((r) => r.status === 'warning').length,
  rowsError: rows.filter((r) => r.status === 'error').length,
});

export async function loadMapping(
  db: Db,
  userId: string,
  profileId: string | undefined,
  inline: unknown | undefined,
  statement = false,
) {
  // QIF and CAMT.053 are self-describing: no mapping or profile needed.
  if (statement && !profileId && !inline)
    return { format: 'csv' as const, mapping: mappingSchema.parse({}) };
  if (profileId) {
    const [p] = await db
      .select()
      .from(importProfiles)
      .where(and(eq(importProfiles.id, profileId), eq(importProfiles.userId, userId)));
    if (!p) throw new HttpError(404, 'Import profile not found');
    return {
      format: p.format as 'csv' | 'xlsx' | 'ofx',
      mapping: mappingSchema.parse(userCrypto(p.userId).decrypt(p.mapping)),
    };
  }
  if (inline) return { format: 'csv' as const, mapping: mappingSchema.parse(inline) };
  throw new HttpError(422, 'Provide a profile or a mapping');
}

export async function previewImport(
  db: Db,
  userId: string,
  input: {
    accountId: string;
    filename: string;
    file: Buffer;
    format: 'csv' | 'xlsx' | 'ofx' | 'qif' | 'camt';
    mapping: Mapping;
    /** QIF only: caller-chosen date order, never guessed. */
    dateOrder?: QifDateOrder;
    /** #76: apply import categorization rules to the preview rows (never writes transactions). */
    importRulesEnabled?: boolean;
    /** #400: caller-chosen decoding; beats detection (A12). */
    encoding?: StatementEncoding;
  },
) {
  const [acc] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, input.accountId), eq(accounts.userId, userId)));
  if (!acc) throw new HttpError(404, 'Account not found');
  if (acc.valuationMode === 'manual')
    throw new HttpError(409, 'Manual-valuation accounts do not accept transactions');
  if (input.format === 'xlsx')
    throw new HttpError(422, 'XLSX import is not supported yet; export the sheet as CSV');
  const digits = defaultCurrencies.digits(acc.currency);
  const hash = sha(input.file);
  const [existing] = await db
    .select()
    .from(importBatches)
    .where(and(eq(importBatches.accountId, acc.id), eq(importBatches.fileSha256, hash)));
  if (existing?.status === 'committed')
    throw new HttpError(
      409,
      `This file was already imported (batch ${existing.id}). Revert that batch first to import it again.`,
    );
  if (input.format === 'qif' && !input.dateOrder)
    throw new HttpError(422, 'Choose the QIF date order (dmy, mdy or ymd)');
  const decoded = decodeStatement(input.file, input.encoding);
  const text = decoded.text;
  const parsed = parseRows(input.format, text, input.mapping, digits, input.dateOrder);
  let rows = parsed.rows;
  rows = rows
    .map((r) =>
      r.status === 'ok' && r.postedDate! < acc.openingDate
        ? {
            ...r,
            status: 'error' as const,
            reason: `Before the account opening date (${acc.openingDate})`,
          }
        : r,
    )
    .map((r) =>
      r.status === 'ok' && BigInt(r.amount!) === 0n
        ? { ...r, status: 'error' as const, reason: 'Zero amount' }
        : r,
    );
  rows = await markDuplicates(db, acc, rows);
  let rulesSummary:
    { matched: number; unmatched: number; skipped: number; conflicting: number } | undefined;
  if (input.importRulesEnabled) {
    const applied = applyRules(
      rows,
      await loadEnabledRules(db, userId),
      await loadCategoryMap(db, userId),
    );
    rows = applied.rows;
    rulesSummary = {
      matched: applied.matched,
      unmatched: applied.unmatched,
      skipped: applied.skipped,
      conflicting: applied.conflicting,
    };
  }
  const s = summarize(rows);
  // #120: when the statement carries a closing balance (CAMT.053), say whether it matches the
  // account after this import: current balance (opening + non-deleted transactions) plus the rows
  // this file would import. Information only; it never blocks anything.
  let statement:
    | { closingBalance: string; expectedBalance: string; matchesBalance: boolean }
    | null = null;
  if (parsed.closingBalance) {
    const closingMinor = parseAmountMinor(parsed.closingBalance, digits, {
      decimalSeparator: '.',
      thousandsSeparator: '',
    });
    if (closingMinor !== null) {
      const res = await db.execute<{ s: string | null }>(
        sql`select coalesce(sum(amount), 0)::text as s from transactions where account_id = ${acc.id} and deleted_at is null`,
      );
      const current = acc.openingBalance + BigInt(res.rows[0]?.s ?? '0');
      const toImport = rows
        .filter((r) => r.status === 'ok')
        .reduce((a, r) => a + BigInt(r.amount!), 0n);
      const expected = current + toImport;
      statement = {
        closingBalance: closingMinor.toString(),
        expectedBalance: expected.toString(),
        matchesBalance: expected === closingMinor,
      };
    }
  }
  const vals = {
    rowsTotal: s.rowsTotal,
    rowsImported: s.rowsImported,
    rowsDuplicate: s.rowsDuplicate,
    status: 'previewed',
    preview: { format: input.format, rows },
    filename: input.filename,
    updatedAt: new Date().toISOString(),
  };
  const [batch] = existing
    ? await db.update(importBatches).set(vals).where(eq(importBatches.id, existing.id)).returning()
    : await db
        .insert(importBatches)
        .values({ id: uuidv7(), userId, accountId: acc.id, fileSha256: hash, ...vals })
        .returning();
  return { batch: batch!, ...s, rules: rulesSummary, rows, statement, encoding: decoded.encoding };
}

// ---- ledger template: the built-in format. Each row names its account; no mapping or profile needed. ----

const asError = <T extends PreviewRow>(r: T, reason: string): T => ({
  ...r,
  status: 'error',
  reason,
});

/** Merge duplicate-marking results back onto the original row objects (markDuplicates returns copies). */
function applyMarks<T extends PreviewRow>(originals: T[], marked: PreviewRow[]): T[] {
  const byLine = new Map(originals.map((r) => [r.line, r]));
  for (const m of marked) {
    const o = byLine.get(m.line);
    if (o) {
      o.status = m.status;
      if (m.reason) o.reason = m.reason;
    }
  }
  return originals;
}

export async function previewTemplateImport(
  db: Db,
  userId: string,
  input: { filename: string; file: Buffer },
) {
  let parsed: ReturnType<typeof parseLedgerTemplate>;
  try {
    parsed = parseLedgerTemplate(new TextDecoder('utf-8').decode(input.file));
  } catch (e) {
    throw new HttpError(422, e instanceof Error ? e.message : 'Could not read the template file');
  }
  if (parsed.length === 0) throw new HttpError(422, 'The template has no rows');
  let rows: TemplatePreviewRow[] = parsed.map((r) => ({
    line: r.line,
    postedDate: r.date,
    amount: r.amount,
    description: r.payee,
    externalId: null,
    status: r.error ? ('error' as const) : ('ok' as const),
    ...(r.error ? { reason: r.error } : {}),
    accountId: null,
    accountName: r.account || null,
    currency: r.currency,
    foreignAmount: null,
    foreignCurrency: null,
    category: r.category,
    payee: r.payee,
    notes: r.notes,
    tags: r.tags,
  }));

  const accs = await db.select().from(accounts).where(eq(accounts.userId, userId));
  const accByName = new Map(accs.map((a) => [a.name.trim().toLowerCase(), a]));
  const cats = await db.select().from(categories).where(eq(categories.userId, userId));
  const catByName = new Map(
    cats.filter((cat) => !cat.isArchived).map((cat) => [cat.name.trim().toLowerCase(), cat]),
  );
  const payeeRows = await db.select().from(payees).where(eq(payees.userId, userId));
  const payeeByName = new Map(payeeRows.map((p) => [p.name.trim().toLowerCase(), p]));
  const tagRows = await db.select().from(tags).where(eq(tags.userId, userId));
  const tagByName = new Map(tagRows.map((t) => [t.name.trim().toLowerCase(), t]));

  // Currency mismatches convert at the row date's rate instead of rejecting (#63).
  const rateTable = await loadRates(db);

  // Unknown names collect into creation lists, keeping the casing of their first occurrence.
  const catCreates = new Map<string, { name: string; kind: 'expense' | 'income' }>();
  const payeeCreates = new Map<string, string>();
  const tagCreates = new Map<string, string>();

  rows = rows.map((r) => {
    if (r.status !== 'ok') return r;
    const acc = accByName.get((r.accountName ?? '').toLowerCase());
    if (!acc) return asError(r, `Unknown account "${r.accountName ?? ''}"`);
    if (acc.isArchived) return asError(r, `Account "${acc.name}" is archived`);
    if (acc.valuationMode === 'manual')
      return asError(r, `Account "${acc.name}" does not accept transactions`);
    if (r.currency !== acc.currency) {
      try {
        const c = convert(
          money(BigInt(r.amount!), r.currency!),
          acc.currency,
          r.postedDate!,
          rateTable,
        );
        r.foreignAmount = r.amount;
        r.foreignCurrency = r.currency;
        r.amount = c.result.amount.toString();
      } catch (e) {
        if (e instanceof FxRateNotFoundError)
          return asError(
            r,
            `No exchange rate for ${e.currency} on or before ${r.postedDate} to convert into ${acc.currency}`,
          );
        throw e;
      }
    }
    if (r.postedDate! < acc.openingDate)
      return asError(r, `Before the opening date of account "${acc.name}" (${acc.openingDate})`);
    r.accountId = acc.id;
    const dir = BigInt(r.amount!) < 0n ? ('expense' as const) : ('income' as const);
    if (r.category) {
      const key = r.category.toLowerCase();
      const found = catByName.get(key);
      if (found) {
        if (found.kind !== dir)
          return asError(
            r,
            `Category "${found.name}" is an ${found.kind} category, but this row is ${dir}`,
          );
      } else {
        const pending = catCreates.get(key);
        if (pending && pending.kind !== dir)
          return asError(
            r,
            `Category "${pending.name}" is already used as ${pending.kind} in this file`,
          );
        catCreates.set(key, { name: r.category, kind: dir });
      }
    }
    if (r.payee && !payeeByName.has(r.payee.toLowerCase()))
      payeeCreates.set(r.payee.toLowerCase(), r.payee);
    for (const t of r.tags) if (!tagByName.has(t.toLowerCase())) tagCreates.set(t.toLowerCase(), t);
    return r;
  });

  const byAccount = new Map<string, TemplatePreviewRow[]>();
  for (const r of rows)
    if (r.status === 'ok') byAccount.set(r.accountId!, [...(byAccount.get(r.accountId!) ?? []), r]);
  for (const [accId, rs] of byAccount) {
    const acc = accs.find((a) => a.id === accId)!;
    applyMarks(rs, await markDuplicates(db, acc, rs));
  }

  const hash = sha(input.file);
  const [existing] = await db
    .select()
    .from(importBatches)
    .where(
      and(
        eq(importBatches.userId, userId),
        eq(importBatches.fileSha256, hash),
        isNull(importBatches.accountId),
      ),
    );
  if (existing?.status === 'committed')
    throw new HttpError(
      409,
      `This file was already imported (batch ${existing.id}). Revert that batch first to import it again.`,
    );
  const creates: TemplateCreates = {
    categories: [...catCreates.values()],
    payees: [...payeeCreates.values()],
    tags: [...tagCreates.values()],
  };
  const s = summarize(rows);
  const vals = {
    rowsTotal: s.rowsTotal,
    rowsImported: s.rowsImported,
    rowsDuplicate: s.rowsDuplicate,
    status: 'previewed',
    preview: { format: 'ledger-template', rows, creates },
    filename: input.filename,
    updatedAt: new Date().toISOString(),
  };
  const [batch] = existing
    ? await db.update(importBatches).set(vals).where(eq(importBatches.id, existing.id)).returning()
    : await db
        .insert(importBatches)
        .values({ id: uuidv7(), userId, accountId: null, fileSha256: hash, ...vals })
        .returning();
  return { batch: batch!, ...s, rows, creates };
}

/** Commit a template preview: create the promised categories, payees and tags, then insert per account. */
async function commitTemplateImport(
  db: Db,
  userId: string,
  batchId: string,
  stored: { rows: TemplatePreviewRow[]; creates?: TemplateCreates },
) {
  const inserted = await db.transaction(async (tx) => {
    const d = tx as unknown as Db;
    // #294: one commit per batch at a time. The advisory lock serializes concurrent commits of
    // the same batch; the status re-check inside it turns the loser into a 409, never a double import.
    await d.execute(sql`select pg_advisory_xact_lock(hashtext(${batchId}))`);
    const [cur] = await d
      .select({ status: importBatches.status })
      .from(importBatches)
      .where(eq(importBatches.id, batchId));
    if (!cur) throw new HttpError(404, 'Import not found');
    if (cur.status !== 'previewed')
      throw new HttpError(409, `Import is ${cur.status}, not previewed`);
    for (const c of stored.creates?.categories ?? []) {
      await d
        .insert(categories)
        .values({ id: uuidv7(), userId, name: c.name, kind: c.kind, sortOrder: 1000 });
    }
    for (const p of stored.creates?.payees ?? [])
      await d.insert(payees).values({ id: uuidv7(), userId, name: p });
    for (const t of stored.creates?.tags ?? [])
      await d.insert(tags).values({ id: uuidv7(), userId, name: t });
    // Resolve names against the now-current taxonomy (covers anything created between preview and commit).
    const catIds = new Map(
      (await d.select().from(categories).where(eq(categories.userId, userId))).map(
        (c) => [c.name.trim().toLowerCase(), c.id] as const,
      ),
    );
    const payeeIds = new Map(
      (await d.select().from(payees).where(eq(payees.userId, userId))).map(
        (p) => [p.name.trim().toLowerCase(), p.id] as const,
      ),
    );
    const tagIds = new Map(
      (await d.select().from(tags).where(eq(tags.userId, userId))).map(
        (t) => [t.name.trim().toLowerCase(), t.id] as const,
      ),
    );
    const accs = await d.select().from(accounts).where(eq(accounts.userId, userId));

    const live = stored.rows.filter((r) => r.status !== 'error');
    const byAccount = new Map<string, TemplatePreviewRow[]>();
    for (const r of live)
      if (r.accountId) byAccount.set(r.accountId, [...(byAccount.get(r.accountId) ?? []), r]);
    const all: (typeof transactions.$inferInsert)[] = [];
    const tagLinks: (typeof transactionTags.$inferInsert)[] = [];
    let lastSummary = { rowsTotal: stored.rows.length, rowsImported: 0, rowsDuplicate: 0 };
    for (const [accId, rs] of byAccount) {
      const acc = accs.find((a) => a.id === accId);
      if (!acc) continue;
      const marked = applyMarks(
        rs,
        await markDuplicates(
          d,
          acc,
          rs.map((r) =>
            r.status === 'duplicate' || r.status === 'warning'
              ? { ...r, status: 'ok' as const }
              : r,
          ),
        ),
      );
      const ok = marked.filter((r) => r.status === 'ok');
      for (const r of ok) {
        const id = uuidv7();
        all.push({
          id,
          userId,
          accountId: acc.id,
          currency: acc.currency,
          amount: BigInt(r.amount!),
          postedDate: r.postedDate!,
          foreignAmount: r.foreignAmount ? BigInt(r.foreignAmount) : null,
          foreignCurrency: r.foreignCurrency ?? null,
          kind: 'standard',
          status: 'cleared',
          payeeId: r.payee ? (payeeIds.get(r.payee.toLowerCase()) ?? null) : null,
          categoryId: r.category ? (catIds.get(r.category.toLowerCase()) ?? null) : null,
          description: r.description,
          notes: r.notes,
          externalId: null,
          dedupeHash: dedupeHash(acc.id, r.postedDate!, BigInt(r.amount!), r.description),
          importBatchId: batchId,
        });
        for (const t of r.tags) {
          const tagId = tagIds.get(t.toLowerCase());
          if (tagId) tagLinks.push({ transactionId: id, tagId });
        }
      }
      const s = summarize(marked);
      lastSummary = {
        rowsTotal: lastSummary.rowsTotal,
        rowsImported: lastSummary.rowsImported + ok.length,
        rowsDuplicate: lastSummary.rowsDuplicate + s.rowsDuplicate,
      };
    }
    for (let i = 0; i < all.length; i += 500)
      await d.insert(transactions).values(all.slice(i, i + 500));
    if (tagLinks.length)
      for (let i = 0; i < tagLinks.length; i += 500)
        await d.insert(transactionTags).values(tagLinks.slice(i, i + 500));
    await d
      .update(importBatches)
      .set({
        status: 'committed',
        rowsTotal: stored.rows.length,
        rowsImported: all.length,
        rowsDuplicate: lastSummary.rowsDuplicate,
        preview: null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(importBatches.id, batchId));
    return all;
  });
  let matched = 0;
  for (const t of inserted) {
    const m = await autoMatchTransaction(db, userId, {
      ...t,
      amount: BigInt(t.amount),
      description: t.description ?? null,
      kind: t.kind ?? 'standard',
      transferId: t.transferId ?? null,
      payeeId: t.payeeId ?? null,
    });
    if (m) matched++;
  }
  return {
    batch: await getBatch(db, userId, batchId),
    imported: inserted.length,
    autoMatched: matched,
  };
}

export const batchDto = (b: typeof importBatches.$inferSelect) => ({
  id: b.id,
  accountId: b.accountId,
  filename: b.filename,
  fileSha256: b.fileSha256,
  rowsTotal: b.rowsTotal,
  rowsImported: b.rowsImported,
  rowsDuplicate: b.rowsDuplicate,
  status: b.status,
  createdAt: b.createdAt,
});

export async function getBatch(db: Db, userId: string, id: string) {
  const [b] = await db
    .select()
    .from(importBatches)
    .where(and(eq(importBatches.id, id), eq(importBatches.userId, userId)));
  if (!b) throw new HttpError(404, 'Import not found');
  return b;
}

/** Commit atomically: every importable row is inserted in one database transaction or none are. Then auto-match runs. */
/** Commits a previewed import. Two commits of one batch at once: one wins, the other gets a 409 (#136). */
export async function commitImport(...args: Parameters<typeof commitImportOnce>) {
  try {
    return await commitImportOnce(...args);
  } catch (e) {
    if (isPgError(e, '23505')) throw new HttpError(409, 'This import is already being committed');
    throw e;
  }
}

async function commitImportOnce(
  db: Db,
  userId: string,
  batchId: string,
  opts: {
    /** #76: re-apply import categorization rules deterministically at commit time. */
    importRulesEnabled?: boolean;
    /** #76: explicit per-line category choice (null clears); beats any rule result for that row. */
    overrides?: Record<string, string | null>;
    /** #400 (A13): also import rows flagged as possible duplicates (heuristic matches only;
        bank-reference duplicates never import). */
    includeWarnings?: boolean;
  } = {},
) {
  const batch = await getBatch(db, userId, batchId);
  if (batch.status !== 'previewed')
    throw new HttpError(409, `Import is ${batch.status}, not previewed`);
  const stored = batch.preview as {
    format?: string;
    rows: PreviewRow[];
    creates?: TemplateCreates;
  } | null;
  if (!stored) throw new HttpError(409, 'Import has no preview to commit');
  if (stored.format === 'ledger-template')
    return commitTemplateImport(
      db,
      userId,
      batch.id,
      stored as { rows: TemplatePreviewRow[]; creates?: TemplateCreates },
    );
  // Validate overrides up front: every category must belong to the user and not be archived.
  const overrides = opts.importRulesEnabled ? (opts.overrides ?? {}) : {};
  const overrideCats = new Map<string, typeof categories.$inferSelect>();
  if (Object.keys(overrides).length) {
    const catById = await loadCategoryMap(db, userId);
    for (const [line, categoryId] of Object.entries(overrides)) {
      if (categoryId === null) continue;
      const cat = catById.get(categoryId);
      if (!cat) throw new HttpError(422, `Override for row ${line}: category not found`);
      if (cat.isArchived)
        throw new HttpError(422, `Override for row ${line}: category "${cat.name}" is archived`);
      overrideCats.set(line, cat);
    }
  }
  const inserted = await db.transaction(async (tx) => {
    const d = tx as unknown as Db;
    // #294: one commit per batch at a time. The advisory lock serializes concurrent commits of
    // the same batch; the status re-check inside it turns the loser into a 409, never a double import.
    await d.execute(sql`select pg_advisory_xact_lock(hashtext(${batch.id}))`);
    const [cur] = await d
      .select({ status: importBatches.status })
      .from(importBatches)
      .where(eq(importBatches.id, batch.id));
    if (!cur) throw new HttpError(404, 'Import not found');
    if (cur.status !== 'previewed')
      throw new HttpError(409, `Import is ${cur.status}, not previewed`);
    if (!batch.accountId) throw new HttpError(409, 'Import batch has no account');
    const [acc] = await d.select().from(accounts).where(eq(accounts.id, batch.accountId));
    if (!acc) throw new HttpError(404, 'Account not found');
    // Re-check duplicates: the data may have changed since the preview.
    let rows = await markDuplicates(
      d,
      acc,
      stored.rows.map((r) =>
        r.status === 'duplicate' || r.status === 'warning' ? { ...r, status: 'ok' as const } : r,
      ),
    );
    // Re-apply rules at commit (rules may have changed since the preview); an explicit row override wins.
    let categoryByLine = new Map<number, string | null>();
    if (opts.importRulesEnabled) {
      const applied = applyRules(
        rows,
        await loadEnabledRules(d, userId),
        await loadCategoryMap(d, userId),
      );
      rows = applied.rows;
      categoryByLine = new Map(
        applied.rows.map((r) => [r.line, r.rule.categoryId] as [number, string | null]),
      );
    }
    for (const [line, cat] of overrideCats) {
      const n = Number(line); // float-ok: row line number
      const row = rows.find((r) => r.line === n);
      if (row && row.status === 'ok') {
        const dir = BigInt(row.amount!) < 0n ? 'expense' : 'income';
        if (cat.kind !== dir)
          throw new HttpError(
            422,
            `Override for row ${line}: category "${cat.name}" is a ${cat.kind} category, but this row is ${dir}`,
          );
        categoryByLine.set(n, cat.id);
      }
    }
    for (const [line, categoryId] of Object.entries(overrides))
      if (categoryId === null) categoryByLine.set(Number(line), null); // float-ok: row line number
    const ok = rows.filter(
      (r) => r.status === 'ok' || (opts.includeWarnings && r.status === 'warning'),
    );
    const values = ok.map((r) => ({
      id: uuidv7(),
      userId,
      accountId: acc.id,
      currency: acc.currency,
      amount: BigInt(r.amount!),
      postedDate: r.postedDate!,
      kind: 'standard',
      status: 'cleared',
      description: r.description,
      externalId: r.externalId,
      categoryId: categoryByLine.get(r.line) ?? null,
      dedupeHash: dedupeHash(acc.id, r.postedDate!, BigInt(r.amount!), r.description),
      importBatchId: batch.id,
    }));
    for (let i = 0; i < values.length; i += 500)
      await d.insert(transactions).values(values.slice(i, i + 500));
    const s = summarize(rows);
    await d
      .update(importBatches)
      .set({
        status: 'committed',
        rowsTotal: s.rowsTotal,
        rowsImported: values.length,
        rowsDuplicate: s.rowsDuplicate,
        preview: null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(importBatches.id, batch.id));
    return values;
  });
  let matched = 0;
  for (const t of inserted) {
    const m = await autoMatchTransaction(db, userId, { ...t, payeeId: null });
    if (m) matched++;
  }
  return {
    batch: await getBatch(db, userId, batch.id),
    imported: inserted.length,
    autoMatched: matched,
  };
}

/**
 * Revert restores the database to its pre-import state: occurrences linked to imported transactions return to
 * pending, the imported transactions are deleted outright (not soft-deleted), and the batch is marked reverted.
 */
export async function revertImport(db: Db, userId: string, batchId: string) {
  const batch = await getBatch(db, userId, batchId);
  if (batch.status !== 'committed')
    throw new HttpError(409, `Import is ${batch.status}, not committed`);
  return db.transaction(async (tx) => {
    const ids = (
      await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(eq(transactions.importBatchId, batch.id))
    ).map((r) => r.id);
    if (ids.length)
      await tx.delete(transactionTags).where(inArray(transactionTags.transactionId, ids));
    if (ids.length) {
      await tx
        .update(paymentOccurrences)
        .set({
          status: 'pending',
          transactionId: null,
          paidOn: null,
          actualAmount: null,
          matchedBy: null,
          matchScore: null,
          needsReview: false,
          skippedReason: null,
          updatedAt: new Date().toISOString(),
        })
        .where(inArray(paymentOccurrences.transactionId, ids));
      await tx.delete(transactions).where(inArray(transactions.id, ids));
    }
    const [b] = await tx
      .update(importBatches)
      .set({ status: 'reverted', rowsImported: 0, updatedAt: new Date().toISOString() })
      .where(and(eq(importBatches.id, batch.id), eq(importBatches.status, 'committed')))
      .returning();
    // A concurrent revert got there first: undo this transaction's deletes and answer 409.
    if (!b) throw new HttpError(409, 'Import is already reverted');
    return { batch: b, removed: ids.length };
  });
}
