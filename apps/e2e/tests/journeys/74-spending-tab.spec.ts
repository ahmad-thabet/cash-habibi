import { expect, test, type Api } from './fixtures';

// #345 spending tab: top-N bars with Other per dimension, matrix drill-down kept, card layout
// on phones. Fake transactions only.
test.describe('spending tab (#345)', () => {
  async function seed(user: { api: Api }) {
    const acc = await user.api.post('/accounts', {
      name: 'SP bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '1000000',
      openingDate: '2026-01-01',
    });
    const cats: Record<string, { id: string }> = {};
    for (const [name, amount] of [
      ['SP food', '-50000'],
      ['SP rent', '-120000'],
      ['SP fun', '-30000'],
    ] as const) {
      cats[name] = await user.api.post('/categories', { name, kind: 'expense' });
      await user.api.post('/transactions', {
        accountId: acc.id,
        postedDate: '2026-02-10',
        amount,
        description: `${name} tx`,
        categoryId: cats[name].id,
      });
    }
  }

  test('top-N bars per dimension, matrix drill-down intact', async ({ user, app }) => {
    await seed(user);
    await app.goto('/reports/spending?from=2026-01-01&to=2026-03-31&currency=USD');

    // Bars for the category dimension with a table equivalent.
    await expect(app.getByRole('img', { name: /Spending by/ }).first()).toBeVisible();
    await app.getByRole('button', { name: 'View as table' }).first().click();
    await expect(app.getByRole('table').first()).toContainText('SP rent');
    await app.getByRole('button', { name: 'View as chart' }).first().click();

    // Switching dimension keeps the range in the URL.
    await app.getByRole('combobox', { name: 'Spending by' }).selectOption('payee');
    await expect(app).toHaveURL(/from=2026-01-01/);
    await expect(app.getByRole('img', { name: /Spending by/ }).first()).toBeVisible();

    // The matrix drill-down still returns the same transactions.
    await app.getByRole('button', { name: '1,200.00 USD' }).first().click();
    await expect(app.getByText('SP rent tx')).toBeVisible();
  });

  test('matrix becomes cards at 360px and the tab renders in RTL', async ({ user, app }) => {
    await seed(user);
    const spending = '/reports/spending?from=2026-01-01&to=2026-03-31&currency=USD';
    await app.setViewportSize({ width: 360, height: 800 });
    await app.goto(spending);
    await expect(app.getByRole('img', { name: /Spending by/ }).first()).toBeVisible();
    await expect
      .poll(() => app.locator('html').evaluate((html) => html.scrollWidth))
      .toBeLessThanOrEqual(360);

    await user.api.patch('/me', { locale: 'ar' });
    await app.goto(spending);
    await expect(app.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(app.getByRole('img', { name: /الإنفاق حسب/ }).first()).toBeVisible();
    await expect
      .poll(() => app.locator('html').evaluate((html) => html.scrollWidth))
      .toBeLessThanOrEqual(360);
  });
});
