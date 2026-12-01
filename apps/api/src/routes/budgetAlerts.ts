import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { todayIn } from '../clock.js';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { sessionSecurity } from '../common.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { users } from '../db/schema.js';
import { requireUser } from '../plugins/session.js';
import {
  currentAlertStates,
  deliver,
  getAlertSettings,
  saveAlertSettings,
} from '../services/budgetAlerts.js';
import { HttpError } from '../problem.js';

const bodySchema = z
  .object({
    enabled: z.boolean(),
    thresholds: z.array(z.number().int().min(1).max(500)).min(1).max(5),
  })
  .strict();

/** Budget alerts (#96). Registered only when BUDGET_ALERTS_ENABLED is on, so the kill-switch hides the whole surface. */
export const budgetAlertRoutes: FastifyPluginAsync<{ database: Database; config: Config }> = async (
  app,
  { database, config },
) => {
  if (!config.BUDGET_ALERTS_ENABLED) return;
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/budget-alerts',
    { schema: { tags: ['budgets'], security: sessionSecurity } },
    async (req) => {
      const user = requireUser(req);
      const settings = await getAlertSettings(db, user.id);
      const [u] = await db.select({ tz: users.timezone }).from(users).where(eq(users.id, user.id));
      const today = todayIn(u?.tz ?? 'UTC');
      const states = settings.accepted
        ? await currentAlertStates(db, user.id, settings.thresholds, today)
        : [];
      return { ...settings, states };
    },
  );

  r.put(
    '/budget-alerts',
    { schema: { tags: ['budgets'], security: sessionSecurity, body: bodySchema } },
    async (req) => saveAlertSettings(db, requireUser(req).id, req.body),
  );

  r.post(
    '/budget-alerts/test',
    { schema: { tags: ['budgets'], security: sessionSecurity } },
    async (req) => {
      const res = await deliver(db, requireUser(req).id, {
        title: 'Budget alert test',
        body: 'Test alert from Cash-habibi. Budget alerts can reach you here.',
      });
      if (res.channels === 0) throw new HttpError(422, 'Add an active notification channel first');
      return { ok: res.ok, error: res.ok ? null : res.errors.join('; ') };
    },
  );
};
