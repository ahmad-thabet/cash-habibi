import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';

// #339 baseline for the v1.17.0 reports rework, updated for the #340 tab shell: every reports tab
// renders its sections with data on desktop and 360px and passes the axe gate. Later issues
// restructure the tab contents; these journeys pin what the shell must keep doing.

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

// Each tab and the section headings it must render with seeded data.
const TABS: { path: string; sections: string[] }[] = [
  { path: '/reports/net-worth', sections: ['Net worth', 'Allocation'] },
  { path: '/reports/cash-flow', sections: ['Cash flow', 'Income & savings'] },
  { path: '/reports/spending', sections: ['Spending by', 'Spending by month'] },
  { path: '/reports/budgets', sections: ['Budget vs actual', 'Budgets'] },
  { path: '/reports/custom', sections: ['Report builder'] },
  { path: '/reports/reconciliation', sections: ['Reconciliation'] },
];

async function expectSections(app: import('@playwright/test').Page, sections: string[]) {
  for (const name of sections)
    await expect(app.getByRole('heading', { name: new RegExp(`^${name}`) }).first()).toBeVisible();
}

test.describe('reports baseline (#339, tabs #340)', () => {
  test('every tab renders its sections with data, desktop and 360px', async ({ user, app }) => {
    await seedReportsData(user);
    for (const { path, sections } of TABS) {
      await app.goto(path);
      await expect(app.getByRole('heading', { name: 'Reports' })).toBeVisible();
      await expectSections(app, sections);

      await app.setViewportSize({ width: 360, height: 800 });
      await app.goto(path);
      await expectSections(app, sections);
      const scrollWidth = await app.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth).toBeLessThanOrEqual(360);
      await app.setViewportSize({ width: 1280, height: 800 });
    }
  });

  test('axe-clean per tab in English, and on the default tab in Arabic', async ({
    user,
    app,
  }) => {
    await seedReportsData(user);
    for (const { path } of TABS) {
      await app.goto(path);
      await app.waitForLoadState('networkidle');
      const r = await new AxeBuilder({ page: app }).withTags(['wcag2a', 'wcag2aa']).analyze();
      const bad = r.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id} (${v.impact}) x${v.nodes.length}`);
      expect(bad, `axe violations on ${path}`).toEqual([]);
    }
    await user.api.patch('/me', { locale: 'ar' });
    await app.goto('/reports/net-worth');
    await expect(app.locator('html')).toHaveAttribute('dir', 'rtl');
    await app.waitForLoadState('networkidle');
    const r = await new AxeBuilder({ page: app }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const bad = r.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id} (${v.impact}) x${v.nodes.length}`);
    expect(bad, 'axe violations on Arabic net-worth tab').toEqual([]);
  });
});
