// CHF, not EUR: the shared e2e server already has a EUR rate from the portfolio spec, so the warning would not show.
import { expect, test } from '@playwright/test';
import { addAccount, login, openManage } from './helpers';

test('add-transaction summary shows the amount and warns when the rate is missing (#130)', async ({
  page,
}) => {
  await login(page);
  await addAccount(page, 'Summary CHF', 'checking', 'CHF', '0');
  await page.goto('/transactions');
  await openManage(page);
  await page
    .locator('#add-tx-form')
    .getByLabel('Account')
    .selectOption({ label: 'Summary CHF (CHF)' });
  await page.locator('#add-tx-form').getByLabel('Amount').fill('12.5');
  const summary = page.getByRole('complementary', { name: 'Summary' });
  await expect(summary).toContainText('-12.50 CHF');
  await expect(summary.getByRole('alert')).toContainText('No exchange rate');
});
