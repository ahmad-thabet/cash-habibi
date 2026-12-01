import { expect, test } from '@playwright/test';
import { addAccount, login, today } from './helpers';

// M5 acceptance: buy -> sell -> split -> dividend, with positions, P/L and cash legs matching.
test.describe('investments: buy, sell, split, dividend', () => {
  test('positions and cash reconcile through the event flow', async ({ page }) => {
    await login(page);
    await addAccount(page, 'Broker USD', 'brokerage', 'USD', '10000', today());

    await page.goto('/investments');
    const instForm = page.locator('form', { has: page.locator('input[name="symbol"]') });
    await instForm.locator('input[name="symbol"]').fill('ACME');
    await instForm.locator('input[name="name"]').fill('Acme Corp');
    await instForm.locator('select[name="type"]').selectOption('stock');
    await instForm.locator('input[name="currency"]').fill('USD');
    await instForm.locator('select[name="priceSource"]').selectOption('manual');
    await instForm.getByRole('button', { name: 'Add instrument' }).click();
    await expect(page.locator('select[name="instrumentId"]').first()).toContainText('ACME');

    const eventForm = page.locator('form', { has: page.locator('input[name="quantity"]') });
    let savedCount = 0;
    const record = async (type: string, fields: Record<string, string>) => {
      await eventForm
        .locator('select[name="accountId"]')
        .selectOption({ label: 'Broker USD (USD)' });
      await eventForm.locator('select[name="instrumentId"]').selectOption({ label: 'ACME · USD' });
      await eventForm.locator('select[name="type"]').selectOption(type);
      await eventForm.locator('input[name="tradeDate"]').fill(today());
      for (const [k, v] of Object.entries(fields))
        await eventForm.locator(`input[name="${k}"]`).fill(v);
      // No r.ok() in the predicate: a rejected save must surface its real status
      // immediately instead of hanging the wait until the 60s timeout.
      const saved = page.waitForResponse(
        (r) => r.url().includes('/api/v1/investment-events') && r.request().method() === 'POST',
      );
      await eventForm.getByRole('button', { name: 'Save event' }).click();
      // A split asks for confirmation after showing its effect.
      if (type === 'split') await eventForm.getByRole('button', { name: 'Add this split' }).click();
      expect((await saved).status()).toBe(201);
      // The form resets in onSuccess after the POST; matching `.first()` would pass
      // against the previous event's row and let the next fill race that reset.
      // Waiting for the row count requires the post-save refetch, i.e. after reset.
      savedCount += 1;
      await expect(
        page.getByRole('listitem').filter({ hasText: `ACME` }).filter({ hasText: today() }),
      ).toHaveCount(savedCount);
    };

    // Buy 10 @ 100, sell 4 @ 120, split 2:1, dividend 30.
    await record('buy', { quantity: '10', unitPrice: '100' });
    await record('sell', { quantity: '4', unitPrice: '120' });
    await record('split', { splitRatio: '2' });
    await record('dividend', { gross: '30' });

    // Position: (10-4)*2 = 12 shares, cost basis 600, realized 80, dividends 30.
    const row = page.getByRole('row').filter({ hasText: 'ACME' });
    await expect(row).toContainText('12');
    await expect(row).toContainText('600.00 USD');
    await expect(row).toContainText('80.00 USD');
    await expect(row).toContainText('30.00 USD');

    // Cash legs reconcile: 10000 - 1000 + 480 + 30 = 9,510.00 USD.
    await page.goto('/accounts');
    await expect(page.getByRole('listitem').filter({ hasText: 'Broker USD' })).toContainText(
      '9,510.00',
    );
  });
});
