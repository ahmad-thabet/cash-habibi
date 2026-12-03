import { emitWebhook } from '../services/webhooks.js';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import { idParam, sessionSecurity, uuidStr } from '../common.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { importBatches, importProfiles } from '../db/schema.js';
import { userCrypto } from '../services/crypto.js';
import { requireUser } from '../plugins/session.js';
import { HttpError } from '../problem.js';
import { ledgerTemplateCsv, peopleTemplateCsv, sampleLedgerCsv } from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import { CSV_RESOURCE_NAMES, exportCsv, exportJson } from '../services/export.js';
import {
  batchDto,
  commitImport,
  getBatch,
  loadMapping,
  mappingSchema,
  previewImport,
  STATEMENT_ENCODINGS,
  previewTemplateImport,
  revertImport,
} from '../services/imports.js';

const batchOut = z.object({
  id: z.string(),
  accountId: z.string().nullable(),
  filename: z.string(),
  fileSha256: z.string(),
  rowsTotal: z.number(),
  rowsImported: z.number(),
  rowsDuplicate: z.number(),
  status: z.string(),
  createdAt: z.string(),
});
const profileOut = z.object({
  id: z.string(),
  name: z.string(),
  format: z.string(),
  mapping: z.record(z.string(), z.unknown()),
});
const rowOut = z.object({
  line: z.number(),
  postedDate: z.string().nullable(),
  amount: z.string().nullable(),
  description: z.string().nullable(),
  externalId: z.string().nullable(),
  status: z.string(),
  reason: z.string().optional(),
  // #400: raw file cells for the raw-vs-parsed preview columns
  rawDate: z.string().nullish(),
  rawAmount: z.string().nullish(),
  // import rules (#76), present only when IMPORT_RULES_ENABLED:
  rule: z
    .object({
      ruleStatus: z.enum(['matched', 'unmatched', 'skipped']),
      categoryId: z.string().nullable(),
      ruleId: z.string().nullable(),
      ruleSkipReason: z.string().optional(),
    })
    .optional(),
  // ledger-template rows also carry their placement:
  accountId: z.string().nullable().optional(),
  accountName: z.string().nullable().optional(),
  currency: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  payee: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
});
const name = z.string().trim().min(1).max(100);

export const importRoutes: FastifyPluginAsync<{ database: Database; config: Config }> = async (
  app,
  { database, config },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  // ---- profiles
  r.get(
    '/import-profiles',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        response: { 200: z.array(profileOut) },
      },
    },
    async (req) =>
      (
        await db
          .select()
          .from(importProfiles)
          .where(eq(importProfiles.userId, requireUser(req).id))
          .orderBy(importProfiles.name)
      ).map((p) => ({
        id: p.id,
        name: p.name,
        format: p.format,
        mapping: userCrypto(p.userId).decrypt<Record<string, unknown>>(p.mapping),
      })),
  );

  r.post(
    '/import-profiles',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        body: z.object({
          name,
          format: z.enum(['csv', 'xlsx', 'ofx']).default('csv'),
          mapping: mappingSchema.default({} as never),
        }),
        response: { 201: profileOut },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const dup = await db
        .select({ id: importProfiles.id })
        .from(importProfiles)
        .where(and(eq(importProfiles.userId, me.id), eq(importProfiles.name, req.body.name)));
      if (dup.length) throw new HttpError(409, 'A profile with this name already exists');
      const [p] = await db
        .insert(importProfiles)
        .values({
          id: uuidv7(),
          userId: me.id,
          name: req.body.name,
          format: req.body.format,
          mapping: userCrypto(me.id).encrypt(req.body.mapping),
        })
        .returning();
      return reply.code(201).send({
        id: p!.id,
        name: p!.name,
        format: p!.format,
        mapping: req.body.mapping as Record<string, unknown>,
      });
    },
  );

  const ownedProfile = async (userId: string, id: string) => {
    const [p] = await db
      .select()
      .from(importProfiles)
      .where(and(eq(importProfiles.id, id), eq(importProfiles.userId, userId)));
    if (!p) throw new HttpError(404, 'Import profile not found');
    return p;
  };
  r.patch(
    '/import-profiles/:id',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        params: idParam,
        body: z
          .object({ name, format: z.enum(['csv', 'xlsx', 'ofx']), mapping: mappingSchema })
          .partial()
          .strict(),
        response: { 200: profileOut },
      },
    },
    async (req) => {
      const p = await ownedProfile(requireUser(req).id, req.params.id);
      const { mapping, ...rest } = req.body;
      const [row] = await db
        .update(importProfiles)
        .set({
          ...rest,
          ...(mapping ? { mapping: userCrypto(p.userId).encrypt(mapping) } : {}),
          updatedAt: new Date().toISOString(),
        })
        .where(eq(importProfiles.id, p.id))
        .returning();
      return {
        id: row!.id,
        name: row!.name,
        format: row!.format,
        mapping: userCrypto(row!.userId).decrypt<Record<string, unknown>>(row!.mapping),
      };
    },
  );
  r.delete(
    '/import-profiles/:id',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        params: idParam,
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const p = await ownedProfile(requireUser(req).id, req.params.id);
      await db.delete(importProfiles).where(eq(importProfiles.id, p.id));
      return reply.code(204).send(null);
    },
  );

  // ---- imports. Multipart is parsed by hand so Zod stays the single validator.
  app.post(
    '/imports/preview',
    { schema: { tags: ['imports'], security: sessionSecurity, consumes: ['multipart/form-data'] } },
    async (req, reply) => {
      const me = requireUser(req);
      if (!req.isMultipart())
        throw new HttpError(415, 'Send multipart/form-data with a file field');
      const fields: Record<string, string> = {};
      let file: { buf: Buffer; filename: string } | undefined;
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          if (part.fieldname !== 'file') {
            await part.toBuffer();
            continue;
          }
          const buf = await part.toBuffer();
          if (part.file.truncated) throw new HttpError(413, 'File is too large (10 MB max)');
          file = { buf, filename: part.filename || 'upload' };
        } else fields[part.fieldname] = String(part.value);
      }
      if (!file || file.buf.length === 0) throw new HttpError(422, 'A non-empty file is required');
      if (fields.format === 'ledger-template') {
        const res = await previewTemplateImport(db, me.id, {
          filename: file.filename,
          file: file.buf,
        });
        return reply.send({
          batch: batchDto(res.batch),
          summary: {
            rowsTotal: res.rowsTotal,
            willImport: res.rowsImported,
            duplicates: res.rowsDuplicate,
            warnings: res.rowsWarning,
            errors: res.rowsError,
            creates: res.creates,
          },
          rows: res.rows,
        });
      }
      const accountId = uuidStr.safeParse(fields.accountId);
      if (!accountId.success) throw new HttpError(422, 'accountId is required');
      let inline: unknown;
      if (fields.mapping) {
        try {
          inline = JSON.parse(fields.mapping);
        } catch {
          throw new HttpError(422, 'mapping must be JSON');
        }
      }
      const { format, mapping } = await loadMapping(
        db,
        me.id,
        fields.profileId,
        inline,
        fields.format === 'qif' || fields.format === 'camt',
      ).catch((e: unknown) => {
        if (e instanceof z.ZodError)
          throw new HttpError(
            422,
            `Invalid mapping: ${e.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
          );
        throw e;
      });
      const res = await previewImport(db, me.id, {
        accountId: accountId.data,
        filename: file.filename,
        file: file.buf,
        format:
          fields.format === 'ofx' || fields.format === 'qif' || fields.format === 'camt'
            ? fields.format
            : format,
        ...(['dmy', 'mdy', 'ymd'].includes(fields.dateOrder ?? '')
          ? { dateOrder: fields.dateOrder as 'dmy' | 'mdy' | 'ymd' }
          : {}),
        mapping,
        importRulesEnabled: config.IMPORT_RULES_ENABLED,
        ...(STATEMENT_ENCODINGS.includes(fields.encoding as (typeof STATEMENT_ENCODINGS)[number])
          ? { encoding: fields.encoding as (typeof STATEMENT_ENCODINGS)[number] }
          : {}),
      });
      return reply.send({
        batch: batchDto(res.batch),
        summary: {
          rowsTotal: res.rowsTotal,
          willImport: res.rowsImported,
          duplicates: res.rowsDuplicate,
          warnings: res.rowsWarning,
          errors: res.rowsError,
          ...(res.rules ? { rules: res.rules } : {}),
        },
        rows: res.rows,
        statement: res.statement,
        encoding: res.encoding,
      });
    },
  );

  r.post(
    '/imports/:id/commit',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        params: idParam,
        body: z
          .object({
            // #76: explicit per-line category choice (null clears); beats the rule result for that row.
            overrides: z.record(z.string(), z.string().uuid().nullable()).default({}),
            // #400 (A13): opt the possible-duplicate warnings into the import.
            includeWarnings: z.boolean().default(false),
          })
          .strict()
          .nullish(),
        response: {
          200: z.object({ batch: batchOut, imported: z.number(), autoMatched: z.number() }),
        },
      },
    },
    async (req) => {
      const res = await commitImport(db, requireUser(req).id, req.params.id, {
        importRulesEnabled: config.IMPORT_RULES_ENABLED,
        overrides: req.body?.overrides ?? {},
        includeWarnings: req.body?.includeWarnings ?? false,
      });
      emitWebhook(db, requireUser(req).id, 'import.committed', {
        batchId: req.params.id,
        imported: res.imported,
        autoMatched: res.autoMatched,
      });
      return { batch: batchDto(res.batch), imported: res.imported, autoMatched: res.autoMatched };
    },
  );
  r.post(
    '/imports/:id/revert',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: z.object({ batch: batchOut, removed: z.number() }) },
      },
    },
    async (req) => {
      const res = await revertImport(db, requireUser(req).id, req.params.id);
      return { batch: batchDto(res.batch), removed: res.removed };
    },
  );
  r.get(
    '/imports',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        response: { 200: z.array(batchOut) },
      },
    },
    async (req) =>
      (
        await db
          .select()
          .from(importBatches)
          .where(eq(importBatches.userId, requireUser(req).id))
          .orderBy(desc(importBatches.createdAt))
      ).map(batchDto),
  );
  r.get(
    '/imports/:id',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: z.object({ batch: batchOut, rows: z.array(rowOut).nullable() }) },
      },
    },
    async (req) => {
      const b = await getBatch(db, requireUser(req).id, req.params.id);
      return {
        batch: batchDto(b),
        rows: (b.preview as { rows?: z.infer<typeof rowOut>[] } | null)?.rows ?? null,
      };
    },
  );

  // The downloadable ledger template (header + example rows). The XLSX version is a static asset served by the web app.
  r.get(
    '/import-template.csv',
    { schema: { tags: ['imports'], security: sessionSecurity } },
    async (_req, reply) =>
      reply
        .header('content-disposition', 'attachment; filename="ledger-import-template.csv"')
        .type('text/csv; charset=utf-8')
        .send(ledgerTemplateCsv()),
  );

  // The downloadable people-entries template (header + example rows).
  r.get(
    '/people-import-template.csv',
    { schema: { tags: ['imports'], security: sessionSecurity } },
    async (_req, reply) =>
      reply
        .header('content-disposition', 'attachment; filename="people-import-template.csv"')
        .type('text/csv; charset=utf-8')
        .send(peopleTemplateCsv()),
  );

  // A generated sample file (~400 fake rows, incl. a few marked bad rows) for trying the import flow.
  r.get(
    '/import-sample.csv',
    { schema: { tags: ['imports'], security: sessionSecurity } },
    async (req, reply) =>
      reply
        .header('content-disposition', 'attachment; filename="ledger-import-sample.csv"')
        .type('text/csv; charset=utf-8')
        .send(sampleLedgerCsv(todayIn(requireUser(req).timezone))),
  );

  // ---- export
  r.get(
    '/export/json',
    { schema: { tags: ['export'], security: sessionSecurity } },
    async (req, reply) =>
      reply
        .header('content-disposition', 'attachment; filename="cash-habibi-export.json"')
        .type('application/json')
        .send(JSON.stringify(await exportJson(db, requireUser(req).id))),
  );
  r.get(
    '/export/csv',
    {
      schema: {
        tags: ['export'],
        security: sessionSecurity,
        querystring: z.object({ resource: z.enum(CSV_RESOURCE_NAMES as [string, ...string[]]) }),
      },
    },
    async (req, reply) =>
      reply
        .header('content-disposition', `attachment; filename="${req.query.resource}.csv"`)
        .type('text/csv; charset=utf-8')
        .send(await exportCsv(db, requireUser(req).id, req.query.resource)),
  );
};
