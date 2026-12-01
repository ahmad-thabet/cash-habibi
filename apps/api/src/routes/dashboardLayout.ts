import { eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sessionSecurity } from '../common.js';
import type { Database } from '../db/client.js';
import { dashboardLayouts } from '../db/schema.js';
import { requireUser } from '../plugins/session.js';

/** The widgets a layout may hold. The web app owns how each one looks; adding a widget adds an id here. */
export const DASHBOARD_WIDGETS = [
  'goals',
  'recentTransactions',
  'upcoming',
  'savingsRate',
  'allocation',
] as const;

const tags = ['dashboard'];

/** Per-user dashboard layout (#114). No row means the default: today's dashboard with no extra widgets. */
export const dashboardLayoutRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/dashboard/layout', { schema: { tags, security: sessionSecurity } }, async (req) => {
    const me = requireUser(req);
    const [row] = await db
      .select()
      .from(dashboardLayouts)
      .where(eq(dashboardLayouts.userId, me.id));
    return { widgets: row?.widgets ?? [], available: DASHBOARD_WIDGETS };
  });
  r.put(
    '/dashboard/layout',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z
          .object({
            widgets: z
              .array(z.enum(DASHBOARD_WIDGETS))
              .max(DASHBOARD_WIDGETS.length)
              .refine((w) => new Set(w).size === w.length, 'Each widget can be added once'),
          })
          .strict(),
      },
    },
    async (req) => {
      const me = requireUser(req);
      const now = new Date().toISOString();
      const values = { widgets: req.body.widgets, updatedAt: now };
      await db
        .insert(dashboardLayouts)
        .values({ userId: me.id, ...values })
        .onConflictDoUpdate({ target: dashboardLayouts.userId, set: values });
      return { widgets: req.body.widgets, available: DASHBOARD_WIDGETS };
    },
  );
  r.delete(
    '/dashboard/layout',
    { schema: { tags, security: sessionSecurity } },
    async (req, reply) => {
      const me = requireUser(req);
      await db.delete(dashboardLayouts).where(eq(dashboardLayouts.userId, me.id));
      return reply.code(204).send();
    },
  );
};
