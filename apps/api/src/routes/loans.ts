import { v7 as uuidv7 } from 'uuid';
import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  amortizeVariable,
  compareToActual,
  rateSensitivity,
  type RateChange,
  paymentForTerm,
  payoffPlan,
  whatIf,
  type Debt,
} from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import { dateStr, idParam, positiveMinorStr, sessionSecurity } from '../common.js';
import type { Database } from '../db/client.js';
import { accounts, loanRateChanges, transactions } from '../db/schema.js';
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
    convention: z.enum(['monthly-12', 'daily-365']).default('monthly-12'),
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
        convention: a.loanConvention,
      };
const requireDebt = (a: AccountRow) => {
  if (!DEBT_TYPES.has(a.type))
    throw new HttpError(
      422,
      'Loan terms apply to loan, mortgage, credit card and other liability accounts',
    );
};
async function ratesOf(db: Database['db'], accountId: string): Promise<RateChange[]> {
  const rows = await db
    .select()
    .from(loanRateChanges)
    .where(eq(loanRateChanges.accountId, accountId))
    .orderBy(asc(loanRateChanges.effectiveDate));
  return rows.map((x) => ({ effective: x.effectiveDate, annualRateBp: x.annualRateBp }));
}
/** The rate in force on a day: the latest change on or before it, else the initial rate. */
const rateOn = (initial: number, changes: RateChange[], day: string) =>
  changes.filter((c) => c.effective <= day).pop()?.annualRateBp ?? initial;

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
          loanConvention: b.convention,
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
    '/accounts/:id/loan-rate-changes',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req) => {
      const me = requireUser(req);
      const a = await getAccount(db, me.id, req.params.id);
      requireDebt(a);
      return {
        mode: a.loanRateMode,
        changes: (await ratesOf(db, a.id)).map((c) => ({
          effectiveDate: c.effective,
          annualRateBp: c.annualRateBp,
        })),
      };
    },
  );
  r.put(
    '/accounts/:id/loan-rate-changes',
    {
      schema: {
        tags,
        security: sessionSecurity,
        params: idParam,
        body: z
          .object({
            mode: z.enum(['keep_payment', 'keep_term']),
            changes: z
              .array(
                z
                  .object({
                    effectiveDate: dateStr,
                    annualRateBp: z.number().int().min(0).max(100_000),
                  })
                  .strict(),
              )
              .max(120),
          })
          .strict(),
      },
    },
    async (req) => {
      const me = requireUser(req);
      const a = await getAccount(db, me.id, req.params.id);
      requireDebt(a);
      if (a.loanPrincipal === null) throw new HttpError(422, 'Set the loan terms first');
      const b = req.body;
      if (new Set(b.changes.map((c) => c.effectiveDate)).size !== b.changes.length)
        throw new HttpError(422, 'Each effective date can appear once');
      await db.transaction(async (tx) => {
        await tx.delete(loanRateChanges).where(eq(loanRateChanges.accountId, a.id));
        if (b.changes.length)
          await tx.insert(loanRateChanges).values(
            b.changes.map((c) => ({
              id: uuidv7(),
              accountId: a.id,
              effectiveDate: c.effectiveDate,
              annualRateBp: c.annualRateBp,
            })),
          );
        await tx
          .update(accounts)
          .set({ loanRateMode: b.mode, updatedAt: new Date().toISOString() })
          .where(and(eq(accounts.id, a.id), eq(accounts.userId, me.id)));
      });
      return {
        mode: b.mode,
        changes: [...b.changes].sort((x, y) => x.effectiveDate.localeCompare(y.effectiveDate)),
      };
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
          /** Sensitivity: raise every rate from rateFrom (default today) by this many basis points. */
          rateDeltaBp: z.coerce.number().int().min(-100_000).max(100_000).optional(),
          rateFrom: dateStr.optional(),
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
        convention: a.loanConvention as 'monthly-12' | 'daily-365',
      };
      const today = todayIn(me.timezone);
      const extra = BigInt(req.query.extraMonthly);
      const one = BigInt(req.query.oneTime);
      const changes = await ratesOf(db, a.id);
      const variable = { ...input, changes, mode: a.loanRateMode as 'keep_payment' | 'keep_term' };
      let w = whatIf(input, extra, one);
      if (changes.length > 0) {
        // Rates change over time: replace both schedules with the variable-rate ones.
        const base = amortizeVariable({ ...variable });
        const withExtra = amortizeVariable({ ...variable, extraMonthly: extra, oneTime: one });
        const ok = !base.neverPaysOff && !withExtra.neverPaysOff;
        w = {
          base,
          withExtra,
          monthsSaved: ok ? base.months - withExtra.months : 0,
          interestSaved: ok ? base.totalInterest - withExtra.totalInterest : 0n,
        };
      }
      const sensitivity =
        req.query.rateDeltaBp !== undefined
          ? (() => {
              const s = rateSensitivity(
                variable,
                req.query.rateFrom ?? today,
                req.query.rateDeltaBp,
              );
              return {
                deltaBp: req.query.rateDeltaBp,
                from: req.query.rateFrom ?? today,
                neverPaysOff: s.shocked.neverPaysOff,
                months: s.shocked.months,
                monthsDifference: s.monthsDifference,
                totalInterest: s.shocked.totalInterest.toString(),
                extraInterest: s.extraInterest.toString(),
                firstPayment: (s.shocked.rows[0]?.payment ?? 0n).toString(),
                lastPayment: (s.shocked.rows.at(-1)?.payment ?? 0n).toString(),
              };
            })()
          : null;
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
        rateMode: a.loanRateMode,
        rateChanges: changes.map((c) => ({
          effectiveDate: c.effective,
          annualRateBp: c.annualRateBp,
        })),
        currentRateBp: rateOn(input.annualRateBp, changes, today),
        sensitivity,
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
      const futureChange: Record<string, string> = {};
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
        const ch = await ratesOf(db, a.id);
        const next = ch.find((c) => c.effective > today);
        if (next) futureChange[a.id] = next.effective;
        debts.push({
          id: a.id,
          balance: owed,
          annualRateBp: rateOn(a.loanRateBp, ch, today),
          minPayment: min,
          convention: a.loanConvention as 'monthly-12' | 'daily-365',
        });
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
        // Debts whose rate changes later: the plan uses today's rate, so it is only an estimate for them.
        futureRateChanges: futureChange,
        payoff: res.payoff.map((p) => ({ ...p, interest: p.interest.toString() })),
      };
    },
  );
};
