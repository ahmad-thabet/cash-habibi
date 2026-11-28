import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { idParam, sessionSecurity } from '../common.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { requireUser } from '../plugins/session.js';
import { HttpError } from '../problem.js';
import {
  addAttachment,
  attachmentDto,
  deleteAttachment,
  listAttachments,
  readAttachment,
} from '../services/attachments.js';
import type { Storage } from '../services/storage.js';

const out = z.object({
  id: z.string(),
  transactionId: z.string(),
  filename: z.string(),
  mime: z.string(),
  sizeBytes: z.number(),
  sha256: z.string(),
  createdAt: z.string(),
});

export const attachmentRoutes: FastifyPluginAsync<{
  database: Database;
  config: Config;
  storage: Storage;
}> = async (app, { database, config, storage }) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/transactions/:id/attachments',
    {
      schema: {
        tags: ['attachments'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: z.array(out) },
      },
    },
    async (req) =>
      (await listAttachments(db, requireUser(req).id, req.params.id)).map(attachmentDto),
  );

  app.post(
    '/transactions/:id/attachments',
    {
      schema: {
        tags: ['attachments'],
        security: sessionSecurity,
        consumes: ['multipart/form-data'],
        params: idParam,
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const { id } = idParam.parse(req.params);
      if (!req.isMultipart())
        throw new HttpError(415, 'Send multipart/form-data with a file field');
      let file: { filename: string; mime: string; data: Buffer } | undefined;
      for await (const part of req.parts({
        limits: { fileSize: config.ATTACHMENT_MAX_BYTES, files: 1 },
      })) {
        if (part.type !== 'file') continue;
        const data = await part.toBuffer();
        if (part.file.truncated)
          throw new HttpError(
            413,
            `The file is larger than ${Math.floor(config.ATTACHMENT_MAX_BYTES / 1024 / 1024)} MB`,
          );
        if (part.fieldname === 'file' && !file)
          file = { filename: part.filename, mime: part.mimetype, data };
      }
      if (!file) throw new HttpError(422, 'Missing file field');
      return reply
        .code(201)
        .send(
          attachmentDto(
            await addAttachment(db, storage, me.id, id, file, config.ATTACHMENT_MAX_BYTES),
          ),
        );
    },
  );

  // Downloads are forced to save-as with the stored type and no sniffing, so an attachment can never run as a page.
  app.get(
    '/attachments/:id',
    { schema: { tags: ['attachments'], security: sessionSecurity, params: idParam } },
    async (req, reply) => {
      const me = requireUser(req);
      const { id } = idParam.parse(req.params);
      const { row, data } = await readAttachment(db, storage, me.id, id);
      return reply
        .header('content-type', row.mime)
        .header(
          'content-disposition',
          `attachment; filename="${row.filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(row.filename)}`,
        )
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', "default-src 'none'; sandbox")
        .header('cache-control', 'private, no-store')
        .send(data);
    },
  );

  r.delete(
    '/attachments/:id',
    { schema: { tags: ['attachments'], security: sessionSecurity, params: idParam } },
    async (req, reply) => {
      await deleteAttachment(db, storage, requireUser(req).id, req.params.id);
      return reply.code(204).send();
    },
  );
};
