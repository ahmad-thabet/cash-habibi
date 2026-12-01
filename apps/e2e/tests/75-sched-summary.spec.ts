import { expect, test } from '@playwright/test';
import { addAccount, login, openManage } from './helpers';

test('scheduled form shows the next five due dates (#130)', async ({ page }) => {
  await login(page);
  await addAccount(page, 'Sched Sum', 'checking', 'USD', '0');
  await page.goto('/scheduled');
  await openManage(page);
  await page.getByLabel('Account').selectOption({ label: 'Sched Sum (USD)' });
  await page.getByLabel('Repeats').selectOption('monthly');
  await page.getByLabel('First due date').fill('2027-01-15');
  await page.getByLabel('Amount', { exact: true }).fill('30');
  const summary = page.getByRole('complementary', { name: 'Summary' });
  await expect(summary.getByRole('listitem')).toHaveCount(5);
  await expect(summary.getByRole('listitem').first()).toHaveText('2027-01-15');
  await expect(summary).toContainText('-30.00 USD');
});
