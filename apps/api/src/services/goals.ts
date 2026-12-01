import { and, asc, eq, inArray } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { addMonths, goalProgress, trailingMonthlyTrend } from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import type { Db } from '../db/client.js';
import { accounts, savingsGoalAccounts, savingsGoals, users } from '../db/schema.js';
import { HttpError } from '../problem.js';
import { accountValue, converter, loadRates } from './reports.js';

export interface GoalInput {
  name: string;
  targetAmount: bigint;
  currency: string;
  targetDate: string | null;
  accountIds: string[];
}

async function checkAccounts(db: Db, userId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) throw new HttpError(422, 'Link at least one account');
  const rows = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), inArray(accounts.id, unique)));
  if (rows.length !== unique.length) throw new HttpError(422, 'Unknown account');
  return unique;
}

async function setLinks(db: Db, goalId: string, ids: string[]) {
  await db.delete(savingsGoalAccounts).where(eq(savingsGoalAccounts.goalId, goalId));
  await db.insert(savingsGoalAccounts).values(ids.map((accountId) => ({ goalId, accountId })));
}

export async function createGoal(db: Db, userId: string, input: GoalInput) {
  const ids = await checkAccounts(db, userId, input.accountIds);
  const id = uuidv7();
  await db.transaction(async (tx) => {
    await tx.insert(savingsGoals).values({
      id,
      userId,
      name: input.name,
      targetAmount: input.targetAmount,
      currency: input.currency,
      targetDate: input.targetDate,
    });
    await setLinks(tx as unknown as Db, id, ids);
  });
  return (await listGoals(db, userId, true)).find((g) => g.id === id)!;
}

export async function updateGoal(
  db: Db,
  userId: string,
  id: string,
  patch: {
    name?: string | undefined;
    targetAmount?: bigint | undefined;
    targetDate?: string | null | undefined;
    accountIds?: string[] | undefined;
    isArchived?: boolean | undefined;
  },
) {
  const [g] = await db
    .select()
    .from(savingsGoals)
    .where(and(eq(savingsGoals.id, id), eq(savingsGoals.userId, userId)));
  if (!g) throw new HttpError(404, 'Goal not found');
  const ids = patch.accountIds ? await checkAccounts(db, userId, patch.accountIds) : null;
  await db.transaction(async (tx) => {
    await tx
      .update(savingsGoals)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.targetAmount !== undefined ? { targetAmount: patch.targetAmount } : {}),
        ...(patch.targetDate !== undefined ? { targetDate: patch.targetDate } : {}),
        ...(patch.isArchived !== undefined ? { isArchived: patch.isArchived } : {}),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(savingsGoals.id, id));
    if (ids) await setLinks(tx as unknown as Db, id, ids);
  });
  return (await listGoals(db, userId, true)).find((x) => x.id === id)!;
}

/**
 * Goals with progress. Each linked account's value is converted to the goal currency at today's rate.
 * An account with no rate adds nothing and its currency is listed in missingRates, never guessed.
 * The trend is the average change of the linked total over the last 3 months; it is null when a rate is missing.
 */
export async function listGoals(db: Db, userId: string, includeArchived = false) {
  const [u] = await db.select({ tz: users.timezone }).from(users).where(eq(users.id, userId));
  const today = todayIn(u?.tz ?? 'UTC');
  const past = addMonths(today, -3);
  const goals = await db
    .select()
    .from(savingsGoals)
    .where(
      includeArchived
        ? eq(savingsGoals.userId, userId)
        : and(eq(savingsGoals.userId, userId), eq(savingsGoals.isArchived, false)),
    )
    .orderBy(asc(savingsGoals.createdAt));
  if (goals.length === 0) return [];
  const links = await db
    .select()
    .from(savingsGoalAccounts)
    .where(
      inArray(
        savingsGoalAccounts.goalId,
        goals.map((g) => g.id),
      ),
    );
  const accIds = [...new Set(links.map((l) => l.accountId))];
  const accRows = accIds.length
    ? await db.select().from(accounts).where(inArray(accounts.id, accIds))
    : [];
  const accById = new Map(accRows.map((a) => [a.id, a]));
  const rates = await loadRates(db);
  const out = [];
  for (const g of goals) {
    const { conv, missing } = converter(rates, g.currency);
    let current = 0n;
    let before = 0n;
    let trendKnown = true;
    const linked = [];
    for (const l of links.filter((x) => x.goalId === g.id)) {
      const a = accById.get(l.accountId);
      if (!a) continue;
      linked.push({ id: a.id, name: a.name, currency: a.currency });
      const now = await accountValue(db, userId, a, today);
      const then = await accountValue(db, userId, a, past);
      const nowC = conv(now.balance ?? 0n, a.currency, today);
      const thenC = conv(then.balance ?? 0n, a.currency, past);
      if (nowC !== null) current += nowC;
      if (thenC === null || nowC === null) trendKnown = false;
      else before += thenC;
    }
    const p = goalProgress({
      target: g.targetAmount,
      current,
      monthlyTrend: trendKnown ? trailingMonthlyTrend(current, before) : null,
      targetDate: g.targetDate,
      today,
    });
    out.push({
      id: g.id,
      name: g.name,
      currency: g.currency,
      targetAmount: g.targetAmount.toString(),
      targetDate: g.targetDate,
      isArchived: g.isArchived,
      accounts: linked,
      current: current.toString(),
      percent: p.percent,
      reached: p.reached,
      remaining: p.remaining.toString(),
      projectedDate: p.projectedDate,
      noTrend: p.noTrend,
      neededPerMonth: p.neededPerMonth === null ? null : p.neededPerMonth.toString(),
      overdue: p.overdue,
      missingRates: [...missing],
    });
  }
  return out;
}
