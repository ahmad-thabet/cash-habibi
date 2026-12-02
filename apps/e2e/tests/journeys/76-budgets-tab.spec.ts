import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Api } from './fixtures';

// #346 budgets tab: per-line progress bars with an over-budget state carried by text and icon,
// numbers matching the old Budget vs actual and Budgets sections. Fake data only.
test.describe('budgets tab (#346)', () => {
  async function seed(user: { api: Api }) {
    const acc = await user.api.post('/accounts', {
      name: 'B346 bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '1000000',
      openingDate: '2026-11-01',
    });
    const food = await user.api.post('/categories', { name: 'B346 food', kind: 'expense' });
    await user.api.post('/budgets', {
      categoryId: food.id,
      currency: 'USD',
      amount: '50000',
      startsOn: '2026-12-01',
    });
    // 600.00 spent against a 500.00 budget: 120%, over budget.
    await user.api.post('/transactions', {
      accountId: acc.id,
      postedDate: '2026-12-10',
      amount: '-60000',
      description: 'B346 big shop',
      categoryId: food.id,
    });
  }

  test('progress bars show the over-budget state as text and icon', async ({ user, app }) => {
    await seed(user);
    await app.goto('/reports/budgets?from=2026-12-01&to=2026-12-31&currency=USD');

    // Budget vs actual row: the same numbers as the old section, with a progress bar.
    const row = app.getByRole('row', { name: /B346 food 500\.00 USD/ });
    await expect(row).toContainText('500.00 USD');
    await expect(row).toContainText('600.00 USD');
    await expect(row.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
    await expect(row).toContainText('120%');

    // Over budget is conveyed by text and icon, not color alone.
    await expect(app.getByText('over budget').first()).toBeVisible();
    await expect(app.getByText('⚠').first()).toBeVisible();

    // The budget list line carries its own progress bar with the same derivation.
    await expect(app.getByRole('progressbar').nth(1)).toHaveAttribute('aria-valuenow', '100');
    await expect(app.getByText('spent 600.00 of 500.00', { exact: false })).toBeVisible();
  });

  test('budgets tab passes axe with data', async ({ user, app }) => {
    await seed(user);
    await app.goto('/reports/budgets?from=2026-12-01&to=2026-12-31&currency=USD');
    await app.waitForLoadState('networkidle');
    const r = await new AxeBuilder({ page: app }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const bad = r.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id} (${v.impact}) x${v.nodes.length}`);
    expect(bad).toEqual([]);
  });
});
