import { expect, test } from './fixtures';

// #139 journey: a monthly budget with rollover, spending in two months, exact carry-in and remaining, and the
// validation errors. Alert delivery needs an outbound sink, which the egress guard forbids; it is covered with a
// sink double in budget-alerts.test.ts.
test.describe('budgets journey', () => {
  test('rollover carries unspent money into the next month', async ({ user, app }) => {
    const acc = await user.api.post('/accounts', {
      name: 'Journey budget bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '1000000',
      openingDate: '2025-12-01',
    });
    const food = await user.api.post('/categories', {
      name: 'Journey budget food',
      kind: 'expense',
    });
    const pay = await user.api.post('/categories', { name: 'Journey salary', kind: 'income' });
    const spend = (postedDate: string, amount: string) =>
      user.api.post('/transactions', {
        accountId: acc.id,
        postedDate,
        amount,
        categoryId: food.id,
      });

    // Validation: an income category cannot be budgeted; the amount must be positive.
    const mk = (categoryId: string, amount: string) =>
      user.api.raw('POST', '/budgets', {
        categoryId,
        currency: 'USD',
        amount,
        startsOn: '2026-01-01',
      });
    expect((await mk(pay.id, '100')).status).toBe(422);
    expect((await mk(food.id, '0')).status).toBe(400);

    const budget = await user.api.post('/budgets', {
      categoryId: food.id,
      currency: 'USD',
      amount: '10000',
      startsOn: '2026-01-01',
      rollover: true,
    });
    await spend('2026-01-10', '-6000');
    await spend('2026-02-05', '-9000');

    const r = await user.api.get('/reports/budgets?from=2026-01-01&to=2026-02-28');
    const months = r.budgets.find((b: { id: string }) => b.id === budget.id).months;
    expect(months).toMatchObject([
      { carryIn: '0', available: '10000', spent: '6000', remaining: '4000' },
      { carryIn: '4000', available: '14000', spent: '9000', remaining: '5000' },
    ]);

    // Turning rollover off removes the carry.
    await user.api.patch(`/budgets/${budget.id}`, { rollover: false });
    const flat = await user.api.get('/reports/budgets?from=2026-02-01&to=2026-02-28');
    expect(flat.budgets[0].months[0]).toMatchObject({
      carryIn: '0',
      available: '10000',
      remaining: '1000',
    });

    await app.goto('/reports');
    await expect(app.getByRole('heading').first()).toBeVisible();
  });
});
