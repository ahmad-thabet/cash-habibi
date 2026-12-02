import { expect, test, type Api } from './fixtures';

// #344 cash flow tab: merged income & savings on the kit (grouped bars + table with net and
// savings rate), fake transactions only.
test.describe('cash flow tab (#344)', () => {
  async function seed(user: { api: Api }) {
    const acc = await user.api.post('/accounts', {
      name: 'CF bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const salary = await user.api.post('/categories', { name: 'CF salary', kind: 'income' });
    const food = await user.api.post('/categories', { name: 'CF food', kind: 'expense' });
    for (const month of ['01', '02']) {
      await user.api.post('/transactions', {
        accountId: acc.id,
        postedDate: `2026-${month}-10`,
        amount: '300000',
        description: 'CF salary',
        categoryId: salary.id,
      });
      await user.api.post('/transactions', {
        accountId: acc.id,
        postedDate: `2026-${month}-15`,
        amount: '-100000',
        description: 'CF groceries',
        categoryId: food.id,
      });
    }
  }

  test('grouped bars plus table with net and savings rate', async ({ user, app }) => {
    await seed(user);
    await app.goto('/reports/cash-flow?from=2026-01-01&to=2026-03-31&currency=USD');

    await expect(app.getByRole('img', { name: /Cash flow/ })).toBeVisible();
    const table = app.getByRole('table').first();
    await expect(table).toBeVisible();
    await expect(table).toContainText('3,000.00 USD');
    await expect(table).toContainText('1,000.00 USD');
    await expect(table).toContainText('2,000.00 USD'); // net per month
    await expect(table).toContainText('66.7%'); // savings rate
    await expect(app.getByText(/Savings rate is net divided by income/)).toBeVisible();
    await expect(app.getByText('CF salary')).toBeVisible();

    // The chart has a table equivalent via the toggle.
    await app.getByRole('button', { name: 'View as table' }).first().click();
    await expect(app.getByRole('table').first()).toContainText('2026-01');

    // The period selector regroups to quarters.
    await app.getByLabel('Period', { exact: true }).selectOption('quarter');
    await expect(app.getByRole('table').first()).toContainText('2026-Q1');
  });

  test('fits a 360px screen and renders in RTL', async ({ user, app }) => {
    await seed(user);
    await app.goto('/reports/cash-flow?from=2026-01-01&to=2026-03-31');
    await app.setViewportSize({ width: 360, height: 800 });
    const scrollWidth = await app.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(360);

    await user.api.patch('/me', { locale: 'ar' });
    await app.goto('/reports/cash-flow?from=2026-01-01&to=2026-03-31');
    await expect(app.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(app.getByRole('img', { name: /التدفق النقدي/ })).toBeVisible();
  });
});
