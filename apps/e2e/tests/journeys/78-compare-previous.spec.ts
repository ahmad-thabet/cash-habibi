import { expect, test, type Api } from './fixtures';

// #348 previous-period comparison on Net worth, Cash flow and Spending. Fake data only.
test.describe('previous-period comparison (#348)', () => {
  async function seed(user: { api: Api }) {
    const acc = await user.api.post('/accounts', {
      name: 'P348 bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '1000000',
      openingDate: '2026-01-01',
    });
    const food = await user.api.post('/categories', { name: 'P348 food', kind: 'expense' });
    const pay = await user.api.post('/categories', { name: 'P348 pay', kind: 'income' });
    const tx = (postedDate: string, amount: string, categoryId: string) =>
      user.api.post('/transactions', { accountId: acc.id, postedDate, amount, categoryId });
    await tx('2026-01-10', '-30000', food.id);
    await tx('2026-02-10', '-45000', food.id);
    await tx('2026-01-15', '100000', pay.id);
    await tx('2026-02-15', '120000', pay.id);
  }
  const win = 'from=2026-02-01&to=2026-02-28&currency=USD';

  test('toggle lives in the URL and shows per-currency deltas on all three tabs', async ({
    user,
    app,
  }) => {
    await seed(user);
    await app.goto(`/reports/spending?${win}`);
    await expect(app.getByText('Compared with')).toHaveCount(0);
    await app.getByLabel('Compare to previous period').check();
    await expect(app).toHaveURL(/compare=/);
    await expect(app.getByText('Compared with 2026-01-01 to 2026-01-31')).toBeVisible();
    // #409: the percent is bidi-isolated, so invisible ⁦/⁩ can sit next to the parens.
    await expect(app.getByText(/Total: .*450\.00 USD.*before: .*300\.00 USD.*change .?\+150\.00 USD.*\(\u2066?\+50\.0%\u2069?\)/)).toBeVisible();

    // The URL carries the state to the other tabs.
    await app.getByRole('tab', { name: 'Cash flow' }).click();
    await expect(app.getByText(/Income: .*1,200\.00 USD.*before: .*1,000\.00 USD.*change .?\+200\.00 USD.*\(\u2066?\+20\.0%\u2069?\)/)).toBeVisible();
    await app.getByRole('tab', { name: 'Net worth' }).click();
    await expect(app.getByText('Compared with 2026-01-01 to 2026-01-31')).toBeVisible();

    // A reload keeps it; the toggle is not offered on tabs that cannot compare.
    await app.reload();
    await expect(app.getByLabel('Compare to previous period')).toBeChecked();
    await app.getByRole('tab', { name: 'Budgets' }).click();
    await expect(app.getByLabel('Compare to previous period')).toHaveCount(0);
  });
});
