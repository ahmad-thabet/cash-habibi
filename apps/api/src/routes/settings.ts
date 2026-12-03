import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { eq, sql } from 'drizzle-orm';
import { sessionSecurity } from '../common.js';
import { jobState } from '../db/schema.js';
import { JOB_LABELS, type JobName } from '../services/jobState.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { requireAdmin, requireUser } from '../plugins/session.js';
import { getProviderSettings, refreshFx, setProviderSettings } from '../services/providers.js';
import {
  addSelectedCurrency,
  removeSelectedCurrency,
  selectedCurrencyCodes,
} from '../services/currencySelection.js';

const flags = z.object({
  fxFrankfurter: z.boolean(),
  fxErapi: z.boolean(),
  priceYahoo: z.boolean(),
  priceCoingecko: z.boolean(),
  lockedOff: z.array(z.string()),
});

export const settingsRoutes: FastifyPluginAsync<{ database: Database; config: Config }> = async (
  app,
  { database, config },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['settings'];
  // #401: job status + storage usage for the settings page. One row per known job, even
  // when it never ran, so the page can show "never ran" instead of hiding it.
  const statusOut = z.object({
    jobs: z.array(
      z.object({
        name: z.string(),
        label: z.string(),
        lastRunAt: z.string().nullable(),
        lastError: z.string().nullable(),
        lastErrorAt: z.string().nullable(),
      }),
    ),
    storage: z.object({ attachmentsBytes: z.string() }),
  });
  r.get(
    '/settings/status',
    { schema: { tags, security: sessionSecurity, response: { 200: statusOut } } },
    async (req) => {
      const me = requireUser(req);
      const rows = await db.select().from(jobState).where(eq(jobState.userId, me.id));
      const byName = new Map(rows.map((x) => [x.name, x]));
      const jobs = (Object.entries(JOB_LABELS) as [JobName, string][]).map(([name, label]) => {
        const x = byName.get(name);
        return {
          name,
          label,
          lastRunAt: x?.lastRunAt ?? null,
          lastError: x?.lastError ?? null,
          lastErrorAt: x?.lastErrorAt ?? null,
        };
      });
      const res = await db.execute<{ t: string }>(
        sql`select coalesce(sum(size_bytes), 0)::text as t from attachments where user_id = ${me.id}`,
      );
      return { jobs, storage: { attachmentsBytes: res.rows[0]?.t ?? '0' } };
    },
  );
  r.get(
    '/settings/providers',
    { schema: { tags, security: sessionSecurity, response: { 200: flags } } },
    async (req) => getProviderSettings(db, config, requireUser(req).id),
  );
  r.patch(
    '/settings/providers',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z
          .object({
            fxFrankfurter: z.boolean(),
            fxErapi: z.boolean(),
            priceYahoo: z.boolean(),
            priceCoingecko: z.boolean(),
          })
          .partial()
          .strict(),
        response: { 200: flags },
      },
    },
    async (req) =>
      setProviderSettings(
        db,
        config,
        requireUser(req).id,
        Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined)) as never,
      ),
  );
  const codesOut = z.object({ codes: z.array(z.string()) });
  r.get(
    '/settings/currencies',
    { schema: { tags, security: sessionSecurity, response: { 200: codesOut } } },
    async (req) => ({ codes: await selectedCurrencyCodes(db, requireUser(req).id) }),
  );
  r.post(
    '/settings/currencies',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z.object({ code: z.string().regex(/^[A-Z]{3}$/) }).strict(),
        response: { 200: codesOut },
      },
    },
    async (req) => {
      const me = requireUser(req);
      await addSelectedCurrency(db, me.id, req.body.code);
      return { codes: await selectedCurrencyCodes(db, me.id) };
    },
  );
  r.delete(
    '/settings/currencies/:code',
    {
      schema: {
        tags,
        security: sessionSecurity,
        params: z.object({ code: z.string().regex(/^[A-Z]{3}$/) }),
        response: { 200: codesOut },
      },
    },
    async (req) => {
      const me = requireUser(req);
      await removeSelectedCurrency(db, me.id, req.params.code);
      return { codes: await selectedCurrencyCodes(db, me.id) };
    },
  );
  r.post('/fx/refresh', { schema: { tags: ['fx'], security: sessionSecurity } }, async (req) =>
    refreshFx(
      db,
      await getProviderSettings(db, config, requireAdmin(req).id),
      requireAdmin(req).id,
    ),
  );
};
