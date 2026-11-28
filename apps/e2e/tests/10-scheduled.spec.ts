import { expect, test } from '@playwright/test';
import { addAccount, addDays, login, today, clickAndWaitPost, openHistory, openManage } from './helpers';

// M3 acceptance: pay, link existing and skip on occurrences of a monthly rule.
test.describe('scheduled payments: pay, link, skip', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('mark paid creates and links the transaction', async ({ page }) => {
    await addAccount(page, 'Gym Bank', 'checking', 'JOD', '100', today());
    await page.goto('/scheduled');
    await openManage(page);
    await page.getByLabel('Name').fill('Gym');
    await page.getByLabel('Direction').selectOption('expense');
    await page.getByLabel('Amount', { exact: true }).fill('10');
    await page.getByLabel('Account').selectOption({ label: 'Gym Bank (JOD)' });
    await page.getByLabel('Repeats').selectOption('monthly');
    await page.getByLabel('First due date').fill(addDays(today(), 3));
    await clickAndWaitPost(page, page.getByRole('button', { name: 'Add', exact: true }), '/api/v1/scheduled-payments');
    await openHistory(page);

    const upcoming = page.locator('section', { hasText: 'Upcoming, next 30 days' });
    const occ = upcoming.getByRole('listitem').filter({ hasText: 'Gym' }).first();
    await expect(occ).toBeVisible();
    await occ.getByRole('button', { name: 'Mark paid' }).click();
    await expect(upcoming.getByRole('listitem').filter({ hasText: 'Gym' })).toHaveCount(0);

    await page.goto('/transactions');
    await expect(page.getByRole('listitem').filter({ hasText: 'Gym' }).first()).toBeVisible();
    await page.goto('/accounts');
    await expect(page.getByRole('listitem').filter({ hasText: 'Gym Bank' })).toContainText(
      '90.000',
    );
  });

  test('link existing links a matching transaction without review', async ({ page }) => {
    await addAccount(page, 'Phone Bank', 'checking', 'JOD', '100', today());
    // Transaction first, so the rule's auto-match cannot claim it before the manual link.
    const due = addDays(today(), 4);
    await page.goto('/transactions');
    await openManage(page);
    const txForm = page.locator('form', { has: page.locator('input[name="amount"]') });
    await txForm.getByLabel('Account').selectOption({ label: 'Phone Bank (JOD)' });
    await txForm.getByLabel('Type').selectOption('out');
    await txForm.getByLabel('Amount').fill('20');
    await txForm.getByLabel('Date').fill(due);
    await txForm.getByLabel('Description').fill('Phone');
    await clickAndWaitPost(page, txForm.getByRole('button', { name: 'Add transaction' }), '/api/v1/transactions');
    await openHistory(page);
    await expect(page.getByRole('listitem').filter({ hasText: 'Phone' })).toBeVisible();

    await page.goto('/scheduled');
    await openManage(page);
    await page.getByLabel('Name').fill('Phone');
    await page.getByLabel('Direction').selectOption('expense');
    await page.getByLabel('Amount', { exact: true }).fill('20');
    await page.getByLabel('Account').selectOption({ label: 'Phone Bank (JOD)' });
    await page.getByLabel('Repeats').selectOption('monthly');
    await page.getByLabel('First due date').fill(due);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('listitem').filter({ hasText: 'Phone' }).first()).toBeVisible();
    await page.goto('/scheduled');
    const upcoming = page.locator('section', { hasText: 'Upcoming, next 30 days' });
    const occ = upcoming.getByRole('listitem').filter({ hasText: 'Phone' }).first();
    await occ.getByRole('button', { name: 'Link existing' }).click();
    await occ
      .getByRole('listitem')
      .filter({ hasText: 'Phone' })
      .getByRole('button', { name: 'Link' })
      .click();
    await expect(upcoming.getByRole('listitem').filter({ hasText: 'Phone' })).toHaveCount(0);
    // linked manually: nothing lands in needs review
    await expect(page.getByText(/Needs review \([1-9]/)).toBeHidden();
  });

  test('skip removes the occurrence with a reason', async ({ page }) => {
    await addAccount(page, 'Mag Bank', 'checking', 'JOD', '100', today());
    await page.goto('/scheduled');
    await openManage(page);
    await page.getByLabel('Name').fill('Magazine');
    await page.getByLabel('Direction').selectOption('expense');
    await page.getByLabel('Amount', { exact: true }).fill('5');
    await page.getByLabel('Account').selectOption({ label: 'Mag Bank (JOD)' });
    await page.getByLabel('Repeats').selectOption('monthly');
    await page.getByLabel('First due date').fill(addDays(today(), 5));
    await clickAndWaitPost(page, page.getByRole('button', { name: 'Add', exact: true }), '/api/v1/scheduled-payments');
    await openHistory(page);

    page.once('dialog', (d) => d.accept('Not reading it this month'));
    const upcoming = page.locator('section', { hasText: 'Upcoming, next 30 days' });
    const occ = upcoming.getByRole('listitem').filter({ hasText: 'Magazine' }).first();
    await expect(occ).toBeVisible();
    await occ.getByRole('button', { name: 'Skip' }).click();
    await expect(upcoming.getByRole('listitem').filter({ hasText: 'Magazine' })).toHaveCount(0);
  });
});
