import { expect, test } from './fixtures';

// #340 reports shell: route tabs, URL window state, redirects, keyboard and RTL behaviour.

test.describe('reports shell (#340)', () => {
  test('/reports redirects to the first tab and tabs deep-link', async ({ user, app }) => {
    await user.api.post('/accounts', {
      name: 'Shell bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '100000',
      openingDate: '2026-01-01',
    });
    await app.goto('/reports');
    await expect(app).toHaveURL(/\/reports\/net-worth/);
    await expect(app.getByRole('tab', { name: 'Net worth' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    await app.getByRole('tab', { name: 'Spending' }).click();
    await expect(app).toHaveURL(/\/reports\/spending/);
    await expect(app.getByRole('tab', { name: 'Spending' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    await app.goBack();
    await expect(app).toHaveURL(/\/reports\/net-worth/);
    await expect(app.getByRole('tab', { name: 'Net worth' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  test('the range lives in the URL and currency reaches the API', async ({ user, app }) => {
    await user.api.post('/accounts', {
      name: 'Shell bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '100000',
      openingDate: '2026-01-01',
    });
    await app.goto('/reports/net-worth');
    await app.getByLabel('From').fill('2026-01-01');
    await app.getByLabel('To').fill('2026-03-31');
    await expect(app).toHaveURL(/from=2026-01-01/);
    await expect(app).toHaveURL(/to=2026-03-31/);

    // Reload keeps the window: the URL is the single source of truth.
    await app.reload();
    await expect(app.getByLabel('From')).toHaveValue('2026-01-01');
    await expect(app.getByLabel('To')).toHaveValue('2026-03-31');

    // A deep link opens the right tab with the window applied, and currency reaches the API.
    const req = app.waitForResponse((r) =>
      /\/api\/v1\/reports\/net-worth\?.*currency=EUR/.test(r.url()),
    );
    await app.goto('/reports/spending?from=2026-01-01&to=2026-03-31&currency=EUR');
    await expect(app.getByRole('tab', { name: 'Spending' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(app.getByLabel('From')).toHaveValue('2026-01-01');
    await app.goto('/reports/net-worth?from=2026-01-01&to=2026-03-31&currency=EUR');
    await req;
  });

  test('the tab bar fits a 360px screen and arrows move tabs in RTL', async ({ user, app }) => {
    await app.goto('/reports/net-worth');
    await app.setViewportSize({ width: 360, height: 800 });
    const scrollWidth = await app.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(360);

    await user.api.patch('/me', { locale: 'ar' });
    await app.goto('/reports/net-worth');
    await expect(app.locator('html')).toHaveAttribute('dir', 'rtl');
    const active = app.getByRole('tab', { name: 'صافي الثروة' });
    await expect(active).toHaveAttribute('aria-selected', 'true');
    await active.press('ArrowLeft'); // mirrored in RTL: left moves to the next tab
    await expect(app).toHaveURL(/\/reports\/cash-flow/);
    await expect(app.getByRole('tab', { name: 'التدفق النقدي' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  test('the old collapse-state keys are cleared once', async ({ app }) => {
    await app.addInitScript(() => {
      localStorage.setItem(
        'ledger.collapsed',
        JSON.stringify({ 'reports.netWorth': true, 'reports.budgets': true, 'accounts.list': true }),
      );
    });
    await app.goto('/reports/net-worth');
    await expect(app.getByRole('heading', { name: 'Reports' })).toBeVisible();
    const kept = await app.evaluate(() => JSON.parse(localStorage.getItem('ledger.collapsed')!));
    expect(kept).toEqual({ 'accounts.list': true });
  });
});
