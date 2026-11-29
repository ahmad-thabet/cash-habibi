import { and, eq, gte, lte, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  compareToActual,
  paymentForTerm,
  payoffPlan,
  todayIn,
  whatIf,
  type Debt,
} from '@ledger/core';
import { dateStr, idParam, positiveMinorStr, sessionSecurity } from '../common.js';
import type { Database } from '../db/client.js';
import { accounts, transactions } from '../db/schema.js';
import { requireUser } from '../plugins/session.js';
import { HttpError } from '../problem.js';
import { accountBalance, getAccount } from '../services/accounts.js';

const tags = ['loans'];
const DEBT_TYPES = new Set(['loan', 'mortgage', 'credit_card', 'other_liability']);
type AccountRow = typeof accounts.$inferSelect;

const termsBody = z
  .object({
    principal: positiveMinorStr,
    annualRateBp: z.number().int().min(0).max(100_000),
    termMonths: z.number().int().min(1).max(1200).nullable().default(null),
    payment: positiveMinorStr.nullable().default(null),
    startDate: dateStr,
    paymentDay: z.number().int().min(1).max(31),
  })
  .strict()
  .refine((b) => b.termMonths !== null || b.payment !== null, {
    message: 'Give a term or a monthly payment',
    path: ['termMonths'],
  });

/** The monthly payment: the entered one, else the level payment for the term. */
function paymentOf(a: AccountRow): bigint | null {
  if (a.loanPayment !== null) return a.loanPayment;
  if (a.loanPrincipal !== null && a.loanRateBp !== null && a.loanTermMonths !== null)
    return paymentForTerm(a.loanPrincipal, a.loanRateBp, a.loanTermMonths);
  return null;
}
const termsOf = (a: AccountRow) =>
  a.loanPrincipal === null
    ? null
    : {
        principal: a.loanPrincipal.toString(),
        annualRateBp: a.loanRateBp,
        termMonths: a.loanTermMonths,
        payment: a.loanPayment === null ? null : a.loanPayment.toString(),
        startDate: a.loanStartDate,
        paymentDay: a.loanPaymentDay,
      };
const requireDebt = (a: AccountRow) => {
  if (!DEBT_TYPES.has(a.type))
    throw new HttpError(
      422,
      'Loan terms apply to loan, mortgage, credit card and other liability accounts',
    );
};
const req2 = (v: bigint | null, what: string): bigint => {
  if (v === null) throw new HttpError(422, `${what} is missing: set the loan terms first`);
  return v;
};

/** Loan terms, amortization and the debt payoff planner. Computed at read time; nothing is created silently. */
export const loanRoutes: FastifyPluginAsync<{ database: Database }> = async (app, { database }) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.put(
    '/accounts/:id/loan-terms',
    { schema: { tags, security: sessionSecurity, params: idParam, body: termsBody } },
    async (req) => {
      const me = requireUser(req);
      const a = await getAccount(db, me.id, req.params.id);
      requireDebt(a);
      const b = req.body;
      const [u] = await db
        .update(accounts)
        .set({
          loanPrincipal: BigInt(b.principal),
          loanRateBp: b.annualRateBp,
          loanTermMonths: b.termMonths,
          loanPayment: b.payment === null ? null : BigInt(b.payment),
          loanStartDate: b.startDate,
          loanPaymentDay: b.paymentDay,
          updatedAt: new Date().toISOString(),
        })
        .where(and(eq(accounts.id, a.id), eq(accounts.userId, me.id)))
        .returning();
      return termsOf(u as AccountRow);
    },
  );
  r.delete(
    '/accounts/:id/loan-terms',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req, reply) => {
      const me = requireUser(req);
      const a = await getAccount(db, me.id, req.params.id);
      await db
        .update(accounts)
        .set({
          loanPrincipal: null,
          loanRateBp: null,
          loanTermMonths: null,
          loanPayment: null,
          loanStartDate: null,
          loanPaymentDay: null,
          updatedAt: new Date().toISOString(),
        })
        .where(and(eq(accounts.id, a.id), eq(accounts.userId, me.id)));
      return reply.code(204).send();
    },
  );

  r.get(
    '/accounts/:id/loan-plan',
    {
      schema: {
        tags,
        security: sessionSecurity,
        params: idParam,
        querystring: z.object({
          extraMonthly: z
            .string()
            .regex(/^\d{1,15}$/)
            .default('0'),
          oneTime: z
            .string()
            .regex(/^\d{1,15}$/)
            .default('0'),
        }),
      },
    },
    async (req) => {
      const me = requireUser(req);
      const a = await getAccount(db, me.id, req.params.id);
      requireDebt(a);
      const terms = termsOf(a);
      if (!terms) return { terms: null };
      const principal = req2(a.loanPrincipal, 'Principal');
      const payment = req2(paymentOf(a), 'Payment');
      const input = {
        principal,
        annualRateBp: a.loanRateBp as number,
        payment,
        startDate: a.loanStartDate as string,
        paymentDay: a.loanPaymentDay as number,
      };
      const today = todayIn(me.timezone);
      const extra = BigInt(req.query.extraMonthly);
      const one = BigInt(req.query.oneTime);
      const w = whatIf(input, extra, one);
      const rows = (s: typeof w.base) =>
        s.rows.map((x) => ({
          n: x.n,
          date: x.date,
          payment: x.payment.toString(),
          interest: x.interest.toString(),
          principal: x.principal.toString(),
          balance: x.balance.toString(),
        }));
      let comparison = null;
      if (a.valuationMode === 'transactions' && !w.base.neverPaysOff) {
        // Payments into a liability are positive amounts.
        const [paid] = await db
          .select({ s: sql<string>`coalesce(sum(${transactions.amount}), 0)::text` })
          .from(transactions)
          .where(
            and(
              eq(transactions.accountId, a.id),
              sql`${transactions.amount} > 0`,
              gte(transactions.postedDate, input.startDate),
              lte(transactions.postedDate, today),
            ),
          );
        const c = compareToActual(w.base.rows, BigInt(paid?.s ?? '0'), today);
        comparison = {
          scheduledPaid: c.scheduledPaid.toString(),
          actualPaid: c.actualPaid.toString(),
          difference: c.difference.toString(),
          status: c.status,
        };
      }
      const bal = await accountBalance(db, a, today);
      return {
        terms,
        currency: a.currency,
        monthlyPayment: payment.toString(),
        currentBalance: bal.balance,
        neverPaysOff: w.base.neverPaysOff,
        months: w.base.months,
        totalInterest: w.base.totalInterest.toString(),
        schedule: rows(w.base),
        comparison,
        whatIf:
          extra > 0n || one > 0n
            ? {
                neverPaysOff: w.withExtra.neverPaysOff,
                monthsSaved: w.monthsSaved,
                interestSaved: w.interestSaved.toString(),
                months: w.withExtra.months,
                totalInterest: w.withExtra.totalInterest.toString(),
              }
            : null,
        // Prefill for the scheduled payment form. The user reviews it; nothing is created here.
        scheduledPaymentDraft: {
          accountId: a.id,
          amount: payment.toString(),
          dayOfMonth: input.paymentDay,
          startDate: w.base.rows[0]?.date ?? null,
        },
      };
    },
  );

  r.post(
    '/loans/payoff-plan',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z
          .object({
            accountIds: z.array(z.string().uuid()).min(1).max(30),
            monthly: positiveMinorStr,
            strategy: z.enum(['snowball', 'avalanche', 'custom']),
            order: z.array(z.string().uuid()).max(30).optional(),
          })
          .strict(),
      },
    },
    async (req) => {
      const me = requireUser(req);
      const b = req.body;
      if (new Set(b.accountIds).size !== b.accountIds.length)
        throw new HttpError(422, 'List each debt once');
      const today = todayIn(me.timezone);
      const debts: Debt[] = [];
      let currency: string | null = null;
      for (const id of b.accountIds) {
        const a = await getAccount(db, me.id, id); // 404 for another user's account
        requireDebt(a);
        if (currency !== null && currency !== a.currency)
          throw new HttpError(422, 'Plan one currency at a time: no cross-currency totals');
        currency = a.currency;
        const bal = (await accountBalance(db, a, today)).balance;
        const owed = bal === null ? 0n : -BigInt(bal); // liabilities are negative
        if (owed <= 0n) continue; // already paid off
        const min = paymentOf(a);
        if (a.loanRateBp === null || min === null)
          throw new HttpError(422, `${a.name}: set the loan terms (rate and payment) first`);
        debts.push({ id: a.id, balance: owed, annualRateBp: a.loanRateBp, minPayment: min });
      }
      if (debts.length === 0) throw new HttpError(422, 'None of these accounts has a balance owed');
      let res;
      try {
        res = payoffPlan({
          debts,
          monthly: BigInt(b.monthly),
          strategy: b.strategy,
          ...(b.order ? { order: b.order.filter((o) => debts.some((d) => d.id === o)) } : {}),
          startDate: today,
        });
      } catch (e) {
        throw new HttpError(422, e instanceof Error ? e.message : 'Invalid plan');
      }
      return {
        currency,
        insufficient: res.insufficient,
        minimums: debts.reduce((s, d) => s + d.minPayment, 0n).toString(),
        neverPaysOff: res.neverPaysOff,
        months: res.months,
        totalInterest: res.totalInterest.toString(),
        payoff: res.payoff.map((p) => ({ ...p, interest: p.interest.toString() })),
      };
    },
  );
};
