import { expect, test } from '@playwright/test';
import { addAccount, login, openManage } from './helpers';

test('add-transaction summary shows the amount and warns when the rate is missing (#130)', async ({ page }) => {
  await login(page);
  await addAccount(page, 'Summary EUR', 'checking', 'EUR', '0');
  await page.goto('/transactions');
  await openManage(page);
  await page.locator('#add-tx-form').getByLabel('Account').selectOption({ label: 'Summary EUR (EUR)' });
  await page.locator('#add-tx-form').getByLabel('Amount').fill('12.5');
  const summary = page.getByRole('complementary', { name: 'Summary' });
  await expect(summary).toContainText('-12.50 EUR');
  await expect(summary.getByRole('alert')).toContainText('No exchange rate');
});
