import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';

// #339 baseline for the v1.17.0 reports rework: the current /reports page renders every section
// with data on desktop and 360px, passes the axe gate, and works in Arabic/RTL. Later issues
// restructure this page; these journeys pin what it must keep doing.

async function seedReportsData(user: { api: import('./fixtures').Api }) {
  const acc = await user.api.post('/accounts', {
    name: 'Baseline bank',
    type: 'checking',
    currency: 'USD',
    openingBalance: '100000',
    openingDate: '2026-01-01',
  });
  const food = await user.api.post('/categories', { name: 'Baseline food', kind: 'expense' });
  await user.api.post('/budgets', {
    categoryId: food.id,
    currency: 'USD',
    amount: '50000',
    startsOn: '2026-01-01',
    rollover: false,
  });
  for (const [date, amount] of [
    ['2026-01-10', '-2000'],
    ['2026-02-05', '-1500'],
    ['2026-03-05', '450000'],
  ] as const)
    await user.api.post('/transactions', {
      accountId: acc.id,
      postedDate: date,
      amount,
      categoryId: amount.startsWith('-') ? food.id : null,
      description: 'Baseline tx',
    });
}

const SECTIONS = ['Net worth', 'Cash flow', 'Income & savings', 'Budgets', 'Reconciliation'];

async function expectSections(app: import('@playwright/test').Page) {
  for (const name of SECTIONS)
    await expect(
      app.getByRole('button', { name: new RegExp(`^${name}`) }).or(app.getByRole('heading', { name })).first(),
    ).toBeVisible();
}

test.describe('reports baseline (#339)', () => {
  test('every section renders with data, desktop and 360px', async ({ user, app }) => {
    await seedReportsData(user);
    await app.goto('/reports');
    await expect(app.getByRole('heading', { name: 'Reports' })).toBeVisible();
    await expectSections(app);

    await app.setViewportSize({ width: 360, height: 800 });
    await app.goto('/reports');
    await expectSections(app);
    const scrollWidth = await app.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(360);
  });

  test('axe-clean in English and Arabic', async ({ user, app }) => {
    await seedReportsData(user);
    await app.goto('/reports');
    for (const lang of ['en', 'ar']) {
      if (lang === 'ar') {
        await user.api.patch('/me', { locale: 'ar' });
        await app.goto('/reports');
        await expect(app.locator('html')).toHaveAttribute('dir', 'rtl');
      }
      await app.waitForLoadState('networkidle');
      const r = await new AxeBuilder({ page: app }).withTags(['wcag2a', 'wcag2aa']).analyze();
      const bad = r.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id} (${v.impact}) x${v.nodes.length}`);
      expect(bad).toEqual([]);
    }
  });
});
