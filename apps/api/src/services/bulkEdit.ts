import { and, desc, eq, inArray } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Db } from '../db/client.js';
import {
  bulkEditBatches,
  bulkEditItems,
  categories,
  payees,
  tags,
  transactionSplits,
  transactions,
  transactionTags,
} from '../db/schema.js';
import { HttpError } from '../problem.js';

/** Largest bulk edit in one request. */
export const BULK_EDIT_CAP = 500;

export interface BulkChanges {
  /** Set the category (null clears it). */
  categoryId?: string | null | undefined;
  /** Set the payee (null clears it). */
  payeeId?: string | null | undefined;
  addTagIds?: string[] | undefined;
  removeTagIds?: string[] | undefined;
  /** Soft-delete the rows instead of editing them. Cannot be combined with other changes. */
  delete?: true | undefined;
}
interface Before {
  categoryId?: string | null;
  payeeId?: string | null;
  tagIds?: string[];
  deleted?: boolean;
}
export interface Skipped {
  id: string;
  reason: 'missing' | 'notStandard' | 'split' | 'incomeNeedsInflow';
}

/**
 * Applies category, payee and tag changes to many transactions in one database transaction and stores
 * the previous values so it can be undone. Amount, currency, date and account are never touched.
 * Split transactions are skipped for a category change, transfers and investment legs are skipped entirely.
 */
export async function bulkEdit(db: Db, userId: string, ids: string[], c: BulkChanges) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) throw new HttpError(422, 'Select at least one transaction');
  if (unique.length > BULK_EDIT_CAP)
    throw new HttpError(422, `A bulk edit is limited to ${BULK_EDIT_CAP} transactions`);
  const add = [...new Set(c.addTagIds ?? [])];
  const remove = [...new Set(c.removeTagIds ?? [])];
  if (c.categoryId === undefined && c.payeeId === undefined && !add.length && !remove.length && !c.delete)
    throw new HttpError(422, 'Choose something to change');
  if (c.delete && (c.categoryId !== undefined || c.payeeId !== undefined || add.length || remove.length))
    throw new HttpError(422, 'Delete cannot be combined with other changes');
  if (add.some((t) => remove.includes(t)))
    throw new HttpError(422, 'A tag cannot be both added and removed');

  return db.transaction(async (tx) => {
    let catKind: string | null = null;
    if (c.categoryId) {
      const [cat] = await tx
        .select()
        .from(categories)
        .where(and(eq(categories.id, c.categoryId), eq(categories.userId, userId)));
      if (!cat) throw new HttpError(422, 'Unknown category');
      catKind = cat.kind;
    }
    if (c.payeeId) {
      const [p] = await tx
        .select({ id: payees.id })
        .from(payees)
        .where(and(eq(payees.id, c.payeeId), eq(payees.userId, userId)));
      if (!p) throw new HttpError(422, 'Unknown payee');
    }
    const tagIds = [...add, ...remove];
    if (tagIds.length) {
      const found = await tx
        .select({ id: tags.id })
        .from(tags)
        .where(and(inArray(tags.id, tagIds), eq(tags.userId, userId)));
      if (found.length !== tagIds.length) throw new HttpError(422, 'Unknown tag');
    }
    const rows = await tx
      .select()
      .from(transactions)
      .where(and(inArray(transactions.id, unique), eq(transactions.userId, userId)));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const splitIds = new Set(
      (
        await tx
          .selectDistinct({ id: transactionSplits.transactionId })
          .from(transactionSplits)
          .where(inArray(transactionSplits.transactionId, unique))
      ).map((r) => r.id),
    );
    const existingTags = rows.length
      ? await tx
          .select()
          .from(transactionTags)
          .where(
            inArray(
              transactionTags.transactionId,
              rows.map((r) => r.id),
            ),
          )
      : [];
    const tagsOf = new Map<string, string[]>();
    for (const t of existingTags)
      tagsOf.set(t.transactionId, [...(tagsOf.get(t.transactionId) ?? []), t.tagId]);

    const batchId = uuidv7();
    const skipped: Skipped[] = [];
    const items: { transactionId: string; before: Before; afterUpdatedAt: string }[] = [];
    const now = new Date().toISOString();
    for (const id of unique) {
      const t = byId.get(id);
      if (!t || t.deletedAt) {
        skipped.push({ id, reason: 'missing' });
        continue;
      }
      if (t.kind !== 'standard' || t.transferId) {
        skipped.push({ id, reason: 'notStandard' });
        continue;
      }
      if (c.categoryId !== undefined && splitIds.has(id)) {
        skipped.push({ id, reason: 'split' });
        continue;
      }
      if (catKind === 'income' && t.amount <= 0n) {
        skipped.push({ id, reason: 'incomeNeedsInflow' });
        continue;
      }
      const before: Before = {};
      const set: Record<string, unknown> = { updatedAt: now };
      if (c.delete) {
        before.deleted = true;
        set.deletedAt = now;
        await tx.update(transactions).set(set).where(eq(transactions.id, id));
        items.push({ transactionId: id, before, afterUpdatedAt: now });
        continue;
      }
      if (c.categoryId !== undefined) {
        before.categoryId = t.categoryId;
        set.categoryId = c.categoryId;
      }
      if (c.payeeId !== undefined) {
        before.payeeId = t.payeeId;
        set.payeeId = c.payeeId;
      }
      if (add.length || remove.length) {
        const cur = tagsOf.get(id) ?? [];
        before.tagIds = cur;
        const next = new Set([...cur, ...add].filter((x) => !remove.includes(x)));
        const drop = cur.filter((x) => !next.has(x));
        const keep = new Set(cur);
        const insert = [...next].filter((x) => !keep.has(x));
        if (drop.length)
          await tx
            .delete(transactionTags)
            .where(
              and(eq(transactionTags.transactionId, id), inArray(transactionTags.tagId, drop)),
            );
        if (insert.length)
          await tx
            .insert(transactionTags)
            .values(insert.map((tagId) => ({ transactionId: id, tagId })));
      }
      await tx.update(transactions).set(set).where(eq(transactions.id, id));
      items.push({ transactionId: id, before, afterUpdatedAt: now });
    }
    await tx.insert(bulkEditBatches).values({
      id: batchId,
      userId,
      changes: c.delete
        ? { delete: true }
        : {
            categoryId: c.categoryId,
            payeeId: c.payeeId,
            addTagIds: add,
            removeTagIds: remove,
          },
      updatedCount: items.length,
      skippedCount: skipped.length,
    });
    if (items.length) await tx.insert(bulkEditItems).values(items.map((i) => ({ batchId, ...i })));
    return { batchId, updated: items.length, skipped };
  });
}

/**
 * Restores the values a batch changed. A transaction edited since (its updated_at moved) or deleted is
 * skipped and reported, never overwritten.
 */
export async function undoBulkEdit(db: Db, userId: string, batchId: string) {
  return db.transaction(async (tx) => {
    const [b] = await tx
      .select()
      .from(bulkEditBatches)
      .where(and(eq(bulkEditBatches.id, batchId), eq(bulkEditBatches.userId, userId)));
    if (!b) throw new HttpError(404, 'Bulk edit not found');
    if (b.status === 'undone') throw new HttpError(409, 'This bulk edit was already undone');
    const items = await tx.select().from(bulkEditItems).where(eq(bulkEditItems.batchId, batchId));
    const rows = items.length
      ? await tx
          .select()
          .from(transactions)
          .where(
            inArray(
              transactions.id,
              items.map((i) => i.transactionId),
            ),
          )
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const now = new Date().toISOString();
    let restored = 0;
    const skipped: { id: string; reason: 'editedSince' | 'missing' }[] = [];
    const isDelete = (b.changes as { delete?: boolean }).delete === true;
    for (const i of items) {
      const t = byId.get(i.transactionId);
      if (isDelete) {
        if (!t || !t.deletedAt) {
          skipped.push({ id: i.transactionId, reason: 'missing' });
          continue;
        }
        if (new Date(t.updatedAt).getTime() !== new Date(i.afterUpdatedAt).getTime()) {
          skipped.push({ id: i.transactionId, reason: 'editedSince' });
          continue;
        }
        await tx
          .update(transactions)
          .set({ deletedAt: null, updatedAt: now })
          .where(eq(transactions.id, t.id));
        restored++;
        continue;
      }
      if (!t || t.deletedAt) {
        skipped.push({ id: i.transactionId, reason: 'missing' });
        continue;
      }
      if (new Date(t.updatedAt).getTime() !== new Date(i.afterUpdatedAt).getTime()) {
        skipped.push({ id: i.transactionId, reason: 'editedSince' });
        continue;
      }
      const before = i.before as Before;
      const set: Record<string, unknown> = { updatedAt: now };
      if (before.categoryId !== undefined) set.categoryId = before.categoryId;
      if (before.payeeId !== undefined) set.payeeId = before.payeeId;
      if (before.tagIds) {
        await tx.delete(transactionTags).where(eq(transactionTags.transactionId, t.id));
        if (before.tagIds.length)
          await tx
            .insert(transactionTags)
            .values(before.tagIds.map((tagId) => ({ transactionId: t.id, tagId })));
      }
      await tx.update(transactions).set(set).where(eq(transactions.id, t.id));
      restored++;
    }
    await tx
      .update(bulkEditBatches)
      .set({ status: 'undone', undoneAt: now, updatedAt: now })
      .where(eq(bulkEditBatches.id, batchId));
    return { restored, skipped };
  });
}

export async function listBulkEdits(db: Db, userId: string, limit = 20) {
  const rows = await db
    .select()
    .from(bulkEditBatches)
    .where(eq(bulkEditBatches.userId, userId))
    .orderBy(desc(bulkEditBatches.createdAt))
    .limit(limit);
  return rows.map((b) => ({
    id: b.id,
    createdAt: b.createdAt,
    status: b.status,
    updated: b.updatedCount,
    skipped: b.skippedCount,
    changes: b.changes,
  }));
}
