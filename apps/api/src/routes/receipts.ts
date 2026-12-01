import type { FastifyPluginAsync } from 'fastify';
import { parseReceiptText, type Field } from '@cash-habibi/core';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { sessionSecurity } from '../common.js';
import { requireUser } from '../plugins/session.js';
import { HttpError } from '../problem.js';
import { applyRules, loadCategoryMap, loadEnabledRules } from '../services/importRules.js';

const MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const MAX_BYTES = 10 * 1024 * 1024;
let busy = false; // one job at a time on the whole server

const out = <T>(f: Field<T> | null, map: (v: T) => string = String) =>
  f ? { value: map(f.value), confidence: f.confidence, note: f.note ?? null } : null;

/**
 * Receipt scanning (#119). OCR runs in the optional "ocr" compose sidecar on the same host; this route only
 * forwards the uploaded file there and returns a draft for the user to review. Nothing is created, nothing
 * is stored, and the text is not kept. GET /receipts/status always answers so the UI can hide itself when off.
 */
export const receiptRoutes: FastifyPluginAsync<{ database: Database; config: Config }> = async (
  app,
  { database, config },
) => {
  app.get(
    '/receipts/status',
    { schema: { tags: ['receipts'], security: sessionSecurity } },
    async (req) => {
      requireUser(req);
      return {
        enabled: config.RECEIPT_OCR_ENABLED,
        maxBytes: MAX_BYTES,
        languages: config.RECEIPT_OCR_LANGS,
      };
    },
  );
  if (!config.RECEIPT_OCR_ENABLED) return;

  app.post(
    '/receipts/scan',
    {
      schema: { tags: ['receipts'], security: sessionSecurity, consumes: ['multipart/form-data'] },
    },
    async (req) => {
      const me = requireUser(req);
      if (!req.isMultipart())
        throw new HttpError(415, 'Send multipart/form-data with a file field');
      let file: { mime: string; data: Buffer } | undefined;
      let currencyDigits = 2;
      for await (const part of req.parts({
        limits: { fileSize: MAX_BYTES, files: 1, fields: 3 },
      })) {
        if (part.type === 'field') {
          if (part.fieldname === 'digits' && /^[0-4]$/.test(String(part.value)))
            currencyDigits = Number(part.value);
          continue;
        }
        const data = await part.toBuffer();
        if (part.file.truncated) throw new HttpError(413, 'The file is larger than 10 MB');
        if (!file) file = { mime: part.mimetype, data };
      }
      if (!file) throw new HttpError(422, 'Missing file field');
      if (!MIME.has(file.mime)) throw new HttpError(415, 'Use a JPEG, PNG, WebP or PDF file');
      if (busy) throw new HttpError(429, 'Another receipt is being read. Try again in a moment.');
      busy = true;
      let text: string;
      try {
        const res = await fetch(
          `${config.RECEIPT_OCR_URL}/ocr?lang=${encodeURIComponent(config.RECEIPT_OCR_LANGS)}`,
          {
            method: 'POST',
            headers: { 'content-type': file.mime },
            body: new Uint8Array(file.data),
            signal: AbortSignal.timeout(config.RECEIPT_OCR_TIMEOUT_SECONDS * 1000),
          },
        );
        if (!res.ok) throw new Error(`ocr ${res.status}`);
        const j = (await res.json()) as { text?: unknown };
        if (typeof j.text !== 'string') throw new Error('bad ocr reply');
        text = j.text.slice(0, 20000);
      } catch (e) {
        req.log.warn({ err: e instanceof Error ? e.message : 'ocr failed' }, 'receipt ocr failed');
        throw new HttpError(
          502,
          'The receipt could not be read. You can still enter it by hand and attach the file.',
        );
      } finally {
        busy = false;
      }
      const d = parseReceiptText(text, currencyDigits);
      // category suggestion reuses the user's import rules, as an expense
      let categoryId: string | null = null;
      if (config.IMPORT_RULES_ENABLED && d.merchant) {
        const [rules, cats] = await Promise.all([
          loadEnabledRules(database.db, me.id),
          loadCategoryMap(database.db, me.id),
        ]);
        const hit = applyRules(
          [{ line: 1, status: 'ok' as const, amount: '-1', description: d.merchant.value }],
          rules,
          cats,
        ).rows[0]!.rule;
        categoryId = hit.ruleStatus === 'matched' ? hit.categoryId : null;
      }
      return {
        merchant: out(d.merchant),
        date: out(d.date),
        total: out(d.total),
        currency: out(d.currency),
        categoryId,
        readable: Boolean(d.total || d.date || d.merchant),
      };
    },
  );
};
