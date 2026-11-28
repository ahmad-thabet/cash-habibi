import { expect, test } from '@playwright/test';
import { login } from './helpers';

// The sample import file downloads from the Import page and is fake data only.
test.describe('sample import file', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('downloads the generated sample CSV', async ({ page }) => {
    await page.goto('/import');
    const link = page.getByRole('link', { name: 'sample file (fake data)' });
    await expect(link).toBeVisible();
    const downloadPromise = page.waitForEvent('download');
    await link.click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('ledger-import-sample.csv');
    const path = await download.path();
    const { readFileSync } = await import('node:fs');
    const body = readFileSync(path!, 'utf8');
    expect(
      body.startsWith('date,amount,direction,account,currency,category,payee,notes,tags'),
    ).toBe(true);
    expect(body).toContain('SAMPLE BAD ROW');
  });
});
