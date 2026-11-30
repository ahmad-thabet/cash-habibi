import { and, asc, eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import type { Db } from '../db/client.js';
import { attachments, transactions } from '../db/schema.js';
import { HttpError } from '../problem.js';
import type { Storage } from './storage.js';

export type AttachmentRow = typeof attachments.$inferSelect;

/** Allowed types and the leading bytes that must match, so a renamed executable is refused. */
const SIGNATURES: Record<string, (b: Buffer) => boolean> = {
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/png': (b) =>
    b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': (b) =>
    b.subarray(0, 4).toString('latin1') === 'RIFF' &&
    b.subarray(8, 12).toString('latin1') === 'WEBP',
};
export const ALLOWED_MIME = Object.keys(SIGNATURES);

export const attachmentDto = (a: AttachmentRow) => ({
  id: a.id,
  transactionId: a.transactionId,
  filename: a.filename,
  mime: a.mime,
  sizeBytes: a.sizeBytes,
  sha256: a.sha256,
  createdAt: a.createdAt,
});

/** Keep only a safe display name: no path parts, no control characters. */
export const cleanFilename = (n: string): string =>
  n
    .replace(/[\\/]/g, '_')
    .replace(/["]/g, '')
    .split('')
    .filter((c) => c.charCodeAt(0) >= 32)
    .join('')
    .trim()
    .slice(0, 200) || 'attachment';

export async function addAttachment(
  db: Db,
  storage: Storage,
  userId: string,
  transactionId: string,
  f: { filename: string; mime: string; data: Buffer },
  maxBytes: number,
) {
  const [t] = await db
    .select({ id: transactions.id, deletedAt: transactions.deletedAt })
    .from(transactions)
    .where(and(eq(transactions.id, transactionId), eq(transactions.userId, userId)));
  if (!t || t.deletedAt) throw new HttpError(404, 'Transaction not found');
  if (f.data.length === 0) throw new HttpError(422, 'The file is empty');
  if (f.data.length > maxBytes)
    throw new HttpError(413, `The file is larger than ${Math.floor(maxBytes / 1024 / 1024)} MB`);
  const check = SIGNATURES[f.mime];
  if (!check)
    throw new HttpError(415, `Unsupported file type. Allowed: ${ALLOWED_MIME.join(', ')}`);
  if (!check(f.data)) throw new HttpError(422, 'The file content does not match its declared type');
  const id = uuidv7();
  const storageKey = `${userId}/${id}`;
  await storage.put(storageKey, f.data);
  try {
    const [row] = await db
      .insert(attachments)
      .values({
        id,
        userId,
        transactionId,
        storageKey,
        mime: f.mime,
        sizeBytes: f.data.length,
        sha256: createHash('sha256').update(f.data).digest('hex'),
        filename: cleanFilename(f.filename),
      })
      .returning();
    return row!;
  } catch (e) {
    await storage.remove(storageKey);
    throw e;
  }
}

export async function getAttachment(db: Db, userId: string, id: string) {
  const [a] = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.id, id), eq(attachments.userId, userId)));
  if (!a) throw new HttpError(404, 'Attachment not found');
  return a;
}

export async function readAttachment(db: Db, storage: Storage, userId: string, id: string) {
  const a = await getAttachment(db, userId, id);
  const data = await storage.get(a.storageKey).catch(() => {
    throw new HttpError(410, 'The stored file is missing');
  });
  if (createHash('sha256').update(data).digest('hex') !== a.sha256)
    throw new HttpError(500, 'The stored file failed its integrity check');
  return { row: a, data };
}

export async function listAttachments(db: Db, userId: string, transactionId: string) {
  const [t] = await db
    .select({ id: transactions.id, deletedAt: transactions.deletedAt })
    .from(transactions)
    .where(and(eq(transactions.id, transactionId), eq(transactions.userId, userId)));
  if (!t || t.deletedAt) throw new HttpError(404, 'Transaction not found');
  return db
    .select()
    .from(attachments)
    .where(and(eq(attachments.userId, userId), eq(attachments.transactionId, transactionId)))
    .orderBy(asc(attachments.createdAt));
}

export async function deleteAttachment(db: Db, storage: Storage, userId: string, id: string) {
  const a = await getAttachment(db, userId, id);
  await db.delete(attachments).where(eq(attachments.id, id));
  await storage.remove(a.storageKey);
}
