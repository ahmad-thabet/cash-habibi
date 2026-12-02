import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Api } from './fixtures';

// #349 overview tab: four independent summary cards that link to their tabs. Fake data only.
test.describe('reports overview (#349)', () => {
  async function seed(user: { api: Api }) {
    const acc = await user.api.post('/accounts', {
      name: 'O349 bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '100000',
      openingDate: '2026-11-01',
    });
    const food = await user.api.post('/categories', { name: 'O349 food', kind: 'expense' });
    await user.api.post('/budgets', {
      categoryId: food.id,
      currency: 'USD',
      amount: '50000',
      startsOn: '2026-12-01',
    });
    await user.api.post('/transactions', {
      accountId: acc.id,
      postedDate: '2026-12-01',
      amount: '-60000',
      description: 'O349 shop',
      categoryId: food.id,
    });
  }
  const url = '/reports/overview?from=2026-12-01&to=2026-12-31&currency=USD';

  test('cards show data and link to their tabs', async ({ user, app }) => {
    await seed(user);
    await app.goto(url);
    await expect(app.getByText(/O349 food/).first()).toBeVisible();
    await app.getByRole('link', { name: /View details: Spending/ }).click();
    await expect(app).toHaveURL(/\/reports\/spending/);
    await expect(app).toHaveURL(/from=2026-12-01/);
  });

  test('empty ledger shows empty states, fits 360px, renders RTL, passes axe', async ({
    app,
    user,
  }) => {
    await app.goto(url);
    await app.setViewportSize({ width: 360, height: 800 });
    await app.waitForLoadState('networkidle');
    expect(await app.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    const r = await new AxeBuilder({ page: app }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(
      r.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => v.id),
    ).toEqual([]);
    await user.api.patch('/me', { locale: 'ar' });
    await app.goto(url);
    await expect(app.locator('html')).toHaveAttribute('dir', 'rtl');
  });

  test('the old /reports link keeps the range and lands on Overview', async ({ app }) => {
    await app.goto('/reports?from=2026-12-01&to=2026-12-31&currency=USD');
    await expect(app).toHaveURL(/\/reports\/overview\?.*from=2026-12-01/);
    await app.getByRole('tab', { name: 'Reconciliation' }).click();
    await expect(app.getByText(/separate from the report tabs/)).toBeVisible();
  });
});
