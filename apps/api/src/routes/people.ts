import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currencyCode, dateStr, positiveMinorStr, sessionSecurity, uuidStr } from '../common.js';
import type { Database } from '../db/client.js';
import { requireUser } from '../plugins/session.js';
import {
  balances,
  createEntry,
  createPerson,
  deleteEntry,
  deletePerson,
  getPerson,
  listEntries,
  listPeople,
  payoffProjection,
  PEOPLE_KINDS,
  updateEntry,
  updatePerson,
} from '../services/people.js';

const personIn = z.object({
  name: z.string().min(1).max(200),
  notes: z.string().max(2000).nullable().optional(),
});
const personPatch = z.object({
  name: z.string().min(1).max(200).optional(),
  notes: z.string().max(2000).nullable().optional(),
});
const entryIn = z.object({
  kind: z.enum(PEOPLE_KINDS),
  amount: positiveMinorStr,
  currency: currencyCode,
  date: dateStr,
  notes: z.string().max(2000).nullable().optional(),
  transactionId: uuidStr.nullable().optional(),
});
const entryPatch = entryIn.partial();
const idParams = z.object({ id: uuidStr });
const entryParams = z.object({ id: uuidStr, entryId: uuidStr });

type EntryRow = NonNullable<Awaited<ReturnType<typeof createEntry>>>;
const entryDto = (e: EntryRow) => ({ ...e, amount: e.amount.toString() });

/** People ledger: who the user lent to, borrowed from or gifted, with per-currency balances. */
export const peopleRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get('/people', { schema: { tags: ['people'], security: sessionSecurity } }, async (req) =>
    listPeople(db, requireUser(req).id),
  );
  r.post(
    '/people',
    { schema: { tags: ['people'], security: sessionSecurity, body: personIn } },
    async (req, reply) =>
      reply.code(201).send(await createPerson(db, requireUser(req).id, req.body)),
  );
  r.get(
    '/people/balances',
    { schema: { tags: ['people'], security: sessionSecurity } },
    async (req) => balances(db, requireUser(req).id),
  );
  r.get(
    '/people/:id/payoff',
    { schema: { tags: ['people'], security: sessionSecurity, params: idParams } },
    async (req) => payoffProjection(db, requireUser(req), req.params.id),
  );
  r.get(
    '/people/:id',
    { schema: { tags: ['people'], security: sessionSecurity, params: idParams } },
    async (req) => getPerson(db, requireUser(req).id, req.params.id),
  );
  r.patch(
    '/people/:id',
    {
      schema: { tags: ['people'], security: sessionSecurity, params: idParams, body: personPatch },
    },
    async (req) => updatePerson(db, requireUser(req).id, req.params.id, req.body),
  );
  r.delete(
    '/people/:id',
    { schema: { tags: ['people'], security: sessionSecurity, params: idParams } },
    async (req, reply) => {
      await deletePerson(db, requireUser(req).id, req.params.id);
      return reply.code(204).send();
    },
  );
  r.get(
    '/people/:id/entries',
    { schema: { tags: ['people'], security: sessionSecurity, params: idParams } },
    async (req) => (await listEntries(db, requireUser(req).id, req.params.id)).map(entryDto),
  );
  r.post(
    '/people/:id/entries',
    { schema: { tags: ['people'], security: sessionSecurity, params: idParams, body: entryIn } },
    async (req, reply) =>
      reply
        .code(201)
        .send(entryDto(await createEntry(db, requireUser(req).id, req.params.id, req.body))),
  );
  r.patch(
    '/people/:id/entries/:entryId',
    {
      schema: {
        tags: ['people'],
        security: sessionSecurity,
        params: entryParams,
        body: entryPatch,
      },
    },
    async (req) =>
      entryDto(
        await updateEntry(db, requireUser(req).id, req.params.id, req.params.entryId, req.body),
      ),
  );
  r.delete(
    '/people/:id/entries/:entryId',
    { schema: { tags: ['people'], security: sessionSecurity, params: entryParams } },
    async (req, reply) => {
      await deleteEntry(db, requireUser(req).id, req.params.id, req.params.entryId);
      return reply.code(204).send();
    },
  );
};
