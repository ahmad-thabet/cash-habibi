import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { addAccount, login, today, clickAndWaitPost, openHistory, openManage } from './helpers';

// M7/M9: attachments through the new UI — upload, download (bytes intact), delete.
test.describe('attachments', () => {
  test('upload, download and delete on a transaction', async ({ page }) => {
    await login(page);
    await addAccount(page, 'Receipts Bank', 'checking', 'JOD', '50', today());

    await page.goto('/transactions');
    await openManage(page);
    const txForm = page.locator('form', { has: page.locator('input[name="amount"]') });
    await txForm.getByLabel('Account').selectOption({ label: 'Receipts Bank (JOD)' });
    await txForm.getByLabel('Type').selectOption('out');
    await txForm.getByLabel('Amount').fill('7.5');
    await txForm.getByLabel('Date').fill(today());
    await txForm.getByLabel('Description').fill('Dinner');
    await clickAndWaitPost(page, txForm.getByRole('button', { name: 'Add transaction' }), '/api/v1/transactions');
    await openHistory(page);
    const row = page.getByRole('listitem').filter({ hasText: 'Dinner' });
    await expect(row).toBeVisible();

    // Upload a PNG.
    await row.getByRole('button', { name: 'Attachments for Dinner' }).click();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5]);
    await row
      .locator('input[type="file"]')
      .setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: png });
    const link = row.getByRole('link', { name: 'receipt.png' });
    await expect(link).toBeVisible();

    // Download: the bytes come back unchanged.
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
    expect(download.suggestedFilename()).toBe('receipt.png');
    const saved = await download.path();
    expect(Buffer.compare(await readFile(saved!), png)).toBe(0);

    // Delete.
    await row.getByRole('button', { name: 'Delete receipt.png' }).click();
    await expect(row.getByText('No attachments.')).toBeVisible();
  });
});
