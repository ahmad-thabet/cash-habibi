// CHF, not EUR: the shared e2e server already has a EUR rate from the portfolio spec, so the warning would not show.
import { expect, test } from '@playwright/test';
import { addAccount, apiWrite, clickAndWaitPost, login, openManage, today } from './helpers';

test('add-transaction summary shows the amount and warns when the rate is missing (#130)', async ({
  page,
}) => {
  await login(page);
  await addAccount(page, 'Summary CHF', 'checking', 'CHF', '0', today(-1));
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

test('add form: the Advanced tab saves tags and notes (#280) @quarantine owner=ahmad expires=2027-03-01', async ({ page }) => {
  await login(page);
  await addAccount(page, 'Tabs JOD', 'checking', 'JOD', '100', today(-1));
  const tag = (await apiWrite(page, 'POST', '/tags', { name: 'tabs-tag' })) as { id: string };
  await page.goto('/transactions');
  await openManage(page);
  const form = page.locator('#add-tx-form');
  // Advanced fields stay hidden until the tab is opened.
  await expect(form.getByLabel('Notes')).toBeHidden();
  await form.getByRole('tab', { name: 'Advanced' }).click();
  await form.getByLabel('Tags').selectOption({ label: 'tabs-tag' });
  await form.getByLabel('Notes').fill('Advanced notes here');
  await form.getByRole('tab', { name: 'Basic' }).click();
  await form.getByLabel('Account').selectOption({ label: 'Tabs JOD (JOD)' });
  await form.getByLabel('Amount').fill('10');
  await form.getByLabel('Description').fill('Tabs test');
  await clickAndWaitPost(
    page,
    form.getByRole('button', { name: 'Add transaction' }),
    '/api/v1/transactions',
  );
  // Saved with the advanced fields even though the Basic tab was showing at submit. Poll: the list
  // is read on a server shared with other specs, so wait until the new row is visible.
  type Row = { description: string | null; notes: string | null; tagIds: string[] };
  let row: Row | undefined;
  await expect
    .poll(async () => {
      const res = await page.request.get('/api/v1/transactions?q=Tabs%20test&limit=50');
      const list = (await res.json()) as { items: Row[] };
      row = list.items.find((x) => x.description === 'Tabs test');
      return row !== undefined;
    })
    .toBe(true);
  expect(row?.notes).toBe('Advanced notes here');
  expect(row?.tagIds).toContain(tag.id);
});
