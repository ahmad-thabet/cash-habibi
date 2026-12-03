import { expect, test, type Api } from './fixtures';

// #343 net worth tab: line chart on the kit, period change, and allocation as horizontal bars.
// Fake account and ticker only.
test.describe('net worth tab (#343)', () => {
  async function seed(user: { api: Api }) {
    await user.api.post('/accounts', {
      name: 'NW bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '100000',
      openingDate: '2026-01-01',
    });
    const brk = await user.api.post('/accounts', {
      name: 'NW broker',
      type: 'brokerage',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const inst = await user.api.post('/instruments', {
      symbol: 'NWQA',
      name: 'NWQA Co',
      type: 'stock',
      currency: 'USD',
    });
    await user.api.post('/investment-events', {
      accountId: brk.id,
      instrumentId: inst.id,
      type: 'buy',
      tradeDate: '2026-02-01',
      quantity: '10',
      unitPrice: '100',
    });
    await user.api.put('/prices', { instrumentId: inst.id, date: '2026-03-31', close: '100' });
  }

  test('line chart, period change and allocation bars with table toggle', async ({
    user,
    app,
  }) => {
    await seed(user);
    await app.goto('/reports/net-worth?from=2026-01-01&to=2026-03-31&currency=USD');

    await expect(app.getByRole('img', { name: /Net worth over time/ })).toBeVisible();
    await expect(app.getByText(/Change over the period:/)).toBeVisible();
    await expect(app.getByRole('img', { name: /By instrument type/ })).toBeVisible();
    await expect(app.getByRole('img', { name: /By currency/ })).toBeVisible();

    // The table toggle renders the same data as a real table with the exact values.
    await app.getByRole('button', { name: 'View as table' }).nth(2).click();
    const table = app.getByRole('table').first();
    await expect(table).toBeVisible();
    await expect(table).toContainText('USD');
    await expect(table).toContainText('1,000.00 USD');
    await expect(table).toContainText('100.0%');
  });

  test('fits a 360px screen and renders in RTL', async ({ user, app }) => {
    await seed(user);
    await app.goto('/reports/net-worth?from=2026-01-01&to=2026-03-31');
    await app.setViewportSize({ width: 360, height: 800 });
    // The chart kit re-renders at the new width from a ResizeObserver callback, which lands
    // after the resize; poll until the layout settles instead of reading the width once (#409).
    await expect
      .poll(() => app.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(360);

    await user.api.patch('/me', { locale: 'ar' });
    await app.goto('/reports/net-worth?from=2026-01-01&to=2026-03-31');
    await expect(app.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(app.getByRole('img', { name: /صافي الثروة عبر الزمن/ })).toBeVisible();
    await expect(app.getByRole('heading', { name: 'توزيع المحفظة' })).toBeVisible();
    await expect(app.getByRole('img', { name: /حسب العملة/ })).toBeVisible();
  });
});
