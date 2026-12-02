import { expect, test } from '@playwright/test';
import { apiWrite, login, today } from './helpers';

// I1 (#73) acceptance: allocation by instrument type and currency, reachable from
// Investments and Reports. Seeded fake multi-currency portfolio; symbols are invented.
test.describe('portfolio allocation', () => {
  test('allocation shows by type and currency on Investments and Reports', async ({ page }) => {
    await login(page);

    // Arrange via the API: fake USD stock + fake EUR fund, priced today, with an EUR rate.
    const usd = (await apiWrite(page, 'POST', '/accounts', {
      name: 'Alloc Broker USD',
      type: 'brokerage',
      currency: 'USD',
      openingBalance: '100000000',
      openingDate: '2026-01-01',
    })) as { id: string };
    const eur = (await apiWrite(page, 'POST', '/accounts', {
      name: 'Alloc Broker EUR',
      type: 'brokerage',
      currency: 'EUR',
      openingBalance: '100000000',
      openingDate: '2026-01-01',
    })) as { id: string };
    const stk = (await apiWrite(page, 'POST', '/instruments', {
      symbol: 'ALLOCSTK',
      name: 'Alloc Fake Stock',
      type: 'stock',
      currency: 'USD',
    })) as { id: string };
    const fnd = (await apiWrite(page, 'POST', '/instruments', {
      symbol: 'ALLOCFND',
      name: 'Alloc Fake Fund',
      type: 'fund',
      currency: 'EUR',
    })) as { id: string };
    await apiWrite(page, 'PUT', '/fx/rates', { currency: 'EUR', date: today(), perUsd: '0.9' });
    await apiWrite(page, 'POST', '/investment-events', {
      accountId: usd.id,
      instrumentId: stk.id,
      type: 'buy',
      tradeDate: today(),
      quantity: '10',
      unitPrice: '10',
    });
    await apiWrite(page, 'POST', '/investment-events', {
      accountId: eur.id,
      instrumentId: fnd.id,
      type: 'buy',
      tradeDate: today(),
      quantity: '5',
      unitPrice: '20',
    });
    await apiWrite(page, 'PUT', '/prices', { instrumentId: stk.id, date: today(), close: '12' });
    await apiWrite(page, 'PUT', '/prices', { instrumentId: fnd.id, date: today(), close: '22' });

    // Investments page: allocation section with both groupings and a JOD total.
    await page.goto('/investments');
    const section = page.locator('section', {
      has: page.getByRole('heading', { name: 'Allocation' }),
    });
    await expect(section.getByRole('heading', { name: 'By instrument type' })).toBeVisible();
    await expect(section.getByRole('heading', { name: 'By currency' })).toBeVisible();
    await expect(section.getByRole('row', { name: /fund/ })).toBeVisible();
    await expect(section.getByRole('row', { name: /EUR/ })).toBeVisible();
    await expect(section).toContainText('JOD');
    await expect(section).toContainText('%');
    await expect(section).toContainText('Total');

    // Reports page: the same view is reachable there.
    await page.goto('/reports/net-worth');
    await expect(page.getByRole('heading', { name: 'Allocation' })).toBeVisible();
    await expect(
      page.locator('section', { has: page.getByRole('heading', { name: 'Allocation' }) }),
    ).toContainText('EUR');
  });
});
