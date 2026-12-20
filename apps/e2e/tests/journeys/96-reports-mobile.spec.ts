import { expect, test, type Api } from './fixtures';

const arabicCategory = 'المصروفات المنزلية الشهرية للأسرة والاحتياجات اليومية المتنوعة';

// #484: every reports tab must fit a 360px phone without sideways scrolling, with data present.
test.describe('reports mobile fit (#484)', () => {
  async function seed(user: { api: Api }, admin: { api: Api }) {
    const acc = await user.api.post('/accounts', {
      name: 'M484 checking',
      type: 'checking',
      currency: 'USD',
      openingBalance: '250000',
      openingDate: '2026-11-01',
    });
    const eur = await user.api.post('/accounts', {
      name: 'M484 euro',
      type: 'checking',
      currency: 'EUR',
      openingBalance: '80000',
      openingDate: '2026-11-01',
    });
    await admin.api.put('/fx/rates', { currency: 'EUR', date: '2026-11-01', perUsd: '1.1' });
    await admin.api.put('/fx/rates', { currency: 'EUR', date: '2026-12-01', perUsd: '1.2' });
    for (const [currency, openingBalance, perUsd] of [
      ['KWD', '9876543210987', '0.3065'],
      ['JPY', '987654321098', '150'],
    ] as const) {
      const account = await user.api.post('/accounts', {
        name: `M484 ${currency}`,
        type: 'checking',
        currency,
        openingBalance,
        openingDate: '2026-11-01',
      });
      await admin.api.put('/fx/rates', { currency, date: '2026-11-01', perUsd });
      await user.api.post('/transactions', {
        accountId: account.id,
        postedDate: '2026-12-05',
        amount: '-12345',
        description: `M484 ${currency} fixture`,
      });
    }
    const food = await user.api.post('/categories', { name: arabicCategory, kind: 'expense' });
    const salary = await user.api.post('/categories', { name: 'M484 salary', kind: 'income' });
    await user.api.post('/budgets', {
      categoryId: food.id,
      currency: 'USD',
      amount: '50000',
      startsOn: '2026-12-01',
    });
    await user.api.post('/transactions', {
      accountId: acc.id,
      postedDate: '2026-11-15',
      amount: '300000',
      description: 'M484 pay',
      categoryId: salary.id,
    });
    for (const [d, amt] of [
      ['2026-12-01', '-60000'],
      ['2026-12-05', '-45000'],
      ['2026-12-09', '-32000'],
    ] as const) {
      await user.api.post('/transactions', {
        accountId: acc.id,
        postedDate: d,
        amount: amt,
        description: 'M484 shop',
        categoryId: food.id,
      });
    }
    await user.api.post('/transfers', {
      fromAccountId: acc.id,
      toAccountId: eur.id,
      postedDate: '2026-12-03',
      outAmount: '100000',
      inAmount: '83330',
      fxRate: '0.8333',
    });
  }

  const range = 'from=2026-11-01&to=2026-12-31&currency=USD';
  const tabs = [
    'overview',
    'net-worth',
    'cash-flow',
    'spending',
    'budgets',
    'custom',
    'reconciliation',
  ] as const;

  for (const tab of tabs) {
    test(`${tab} fits a 360px Arabic RTL phone with data @mobile`, async ({
      user,
      server,
      app,
    }, info) => {
      await user.api.patch('/me', { locale: 'ar' });
      await seed(user, server.admin);
      await app.setViewportSize({ width: 360, height: 800 });
      await app.goto(`/reports/${tab}?${range}`);
      await expect(app.locator('html')).toHaveAttribute('dir', 'rtl');
      await app.waitForLoadState('networkidle');
      if (tab === 'spending') {
        const notes = app.getByRole('complementary', {
          name: 'تستخدم بعض مجاميع الإنفاق أسعار صرف من تواريخ سابقة:',
        });
        await expect(notes).toContainText('KWD · 2026-11-01');
        await expect(notes).toContainText('سعر صرف يدوي');
      }
      if (tab === 'net-worth') {
        const chart = app.locator('svg[role="img"]').first();
        const ticks = chart.locator('text[dominant-baseline="central"]');
        await expect(ticks.first()).toBeVisible();
        const clippedTicks = await ticks.evaluateAll((nodes) =>
          nodes
            .filter((node) => {
              const bounds = node.getBoundingClientRect();
              const canvas = node.closest('svg')!.getBoundingClientRect();
              return bounds.left < canvas.left - 1 || bounds.right > canvas.right + 1;
            })
            .map((node) => node.textContent),
        );
        expect(clippedTicks).toEqual([]);
      }
      await app.screenshot({ path: info.outputPath(`reports-mobile-${tab}.png`), fullPage: true });
      await expect
        .poll(() => app.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(360);
    });
  }
});
