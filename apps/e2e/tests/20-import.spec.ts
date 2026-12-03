import { expect, test } from '@playwright/test';
import { addAccount, login, today, clickAndWaitPost, openHistory, openManage } from './helpers';

// M4 acceptance: import preview flags duplicates, commit imports, revert restores the pre-import state.
test.describe('import: duplicates, commit, revert', () => {
  test('csv with a duplicate row, committed then reverted', async ({ page }) => {
    await login(page);
    await addAccount(page, 'Import Bank', 'checking', 'JOD', '0', today());

    // One existing Coffee transaction: the statement's first twin row flags as a possible-duplicate warning (#400 A13).
    await page.goto('/transactions');
    await openManage(page);
    const txForm = page.locator('form', { has: page.locator('input[name="amount"]') });
    await txForm.getByLabel('Account').selectOption({ label: 'Import Bank (JOD)' });
    await txForm.getByLabel('Type').selectOption('out');
    await txForm.getByLabel('Amount').fill('2.5');
    await txForm.getByLabel('Date').fill(today());
    await txForm.getByLabel('Description').fill('Coffee');
    await clickAndWaitPost(page, txForm.getByRole('button', { name: 'Add transaction' }), '/api/v1/transactions');
    await openHistory(page);
    await expect(page.getByRole('listitem').filter({ hasText: 'Coffee' }).first()).toBeVisible();

    await page.goto('/import');
    const profileForm = page.locator('form', { has: page.locator('input[name="dateColumn"]') });
    await profileForm.getByLabel('Profile name').fill('Revert CSV');
    await profileForm.getByLabel('Date column (header name)').fill('date');
    await profileForm.getByLabel('Date format').selectOption('YYYY-MM-DD');
    await profileForm.getByLabel('Description column').fill('desc');
    await profileForm.getByLabel('Amount column (one signed column)').fill('amount');
    await profileForm.getByLabel('Positive amount means').selectOption('signed');
    await profileForm.getByLabel('Decimal separator').selectOption('.');
    await profileForm.getByLabel('Thousands separator').selectOption(',');
    await profileForm.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.locator('select[name="profileId"]')).toContainText('Revert CSV');

    const csv = [
      'date,desc,amount',
      `${today()},Coffee,-2.500`,
      `${today()},Coffee,-2.500`,
      `${today()},Books,-12.000`,
    ].join('\n');
    const uploadForm = page.locator('form', { has: page.locator('input[name="file"]') });
    await uploadForm
      .locator('select[name="profileId"]')
      .selectOption({ label: 'Revert CSV (csv)' });
    await uploadForm
      .locator('select[name="accountId"]')
      .selectOption({ label: 'Import Bank (JOD)' });
    await uploadForm
      .locator('input[name="file"]')
      .setInputFiles({ name: 'revert.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await uploadForm.getByRole('button', { name: 'Preview' }).click();
    await expect(
      page.getByText(/2 will import, 0 duplicates skipped, 0 rows with errors/),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Import 2 transactions' }).click();
    await expect(page.getByText(/Imported 2 transactions/)).toBeVisible();

    // The two rows are in the account; the duplicate never landed.
    await page.goto('/transactions');
    await page.getByLabel('Filter by account').selectOption({ label: 'Import Bank' });
    await expect(page.getByRole('listitem').filter({ hasText: 'Coffee' })).toHaveCount(2);
    await expect(page.getByRole('listitem').filter({ hasText: 'Books' })).toHaveCount(1);
    await page.goto('/accounts');
    await expect(page.getByRole('listitem').filter({ hasText: 'Import Bank' })).toContainText(
      '-17.000',
    );

    // Revert restores the pre-import state exactly.
    await page.goto('/import');
    page.once('dialog', (d) => d.accept());
    const batch = page.getByRole('listitem').filter({ hasText: 'revert.csv' });
    await batch.getByRole('button', { name: 'Revert' }).click();
    await expect(batch).toContainText('reverted');
    await page.goto('/transactions');
    await page.getByLabel('Filter by account').selectOption({ label: 'Import Bank' });
    await expect(page.getByRole('listitem').filter({ hasText: 'Coffee' })).toHaveCount(1);
    await expect(page.getByRole('listitem').filter({ hasText: 'Books' })).toHaveCount(0);
    await page.goto('/accounts');
    await expect(page.getByRole('listitem').filter({ hasText: 'Import Bank' })).toContainText(
      '-2.500',
    );
  });
});

// The built-in ledger template needs no profile or mapping: download it, fill it, import it.
test.describe('import: ledger template', () => {
  test('download links, preview with creates, commit', async ({ page }) => {
    await login(page);
    await addAccount(page, 'Template Bank', 'checking', 'JOD', '0', today());

    await page.goto('/import');
    await expect(page.getByRole('link', { name: 'CSV', exact: true })).toHaveAttribute(
      'href',
      '/api/v1/import-template.csv',
    );
    await expect(page.getByRole('link', { name: /Excel/ })).toHaveAttribute(
      'href',
      '/templates/ledger-import-template.xlsx',
    );

    const csv = [
      'date,amount,direction,account,currency,category,payee,notes,tags',
      `${today()},3.500,expense,Template Bank,JOD,Coffee,Corner Bakery,Morning,beans`,
      `${today()},10.00,income,Template Bank,JOD,Salary,Acme Corp,Refund,`,
    ].join('\n');
    const uploadForm = page.locator('form', { has: page.locator('input[name="file"]') });
    await expect(uploadForm.locator('select[name="profileId"]')).toHaveValue('template');
    await uploadForm
      .locator('input[name="file"]')
      .setInputFiles({ name: 'template.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await uploadForm.getByRole('button', { name: 'Preview' }).click();
    await expect(
      page.getByText(/2 will import, 0 duplicates skipped, 0 rows with errors/),
    ).toBeVisible();
    await expect(
      page.getByText(/Will create: Coffee, Corner Bakery, Acme Corp, beans/),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Import 2 transactions' }).click();
    await expect(page.getByText(/Imported 2 transactions/)).toBeVisible();

    await page.goto('/transactions');
    await page.getByLabel('Filter by account').selectOption({ label: 'Template Bank' });
    await expect(page.getByRole('listitem').filter({ hasText: 'Corner Bakery' })).toHaveCount(1);
    await expect(page.getByRole('listitem').filter({ hasText: 'Acme Corp' })).toHaveCount(1);
  });
});
