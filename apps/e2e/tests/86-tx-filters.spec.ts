import { expect, test } from '@playwright/test';
import { addAccount, apiWrite, login, today } from './helpers';

test('transaction filters round-trip through the URL and save by name (#387)', async ({ page }) => {
  await login(page);
  await addAccount(page, 'Filters JOD', 'checking', 'JOD', '100', today(-1));
  await apiWrite(page, 'POST', '/transactions', {
    accountId: await accountIdByName(page, 'Filters JOD'),
    postedDate: today(-1),
    amount: '-12500',
    description: 'e2e filters coffee',
  });
  await page.goto('/transactions');
  await page.locator('main').getByRole('textbox', { name: 'Search' }).fill('e2e filters');
  await expect(page).toHaveURL(/[?&]q=e2e\+filters/);
  await expect(page.locator('main').getByText('e2e filters coffee')).toBeVisible();

  // Save the filter, clear everything, then reapply it from the saved chip.
  await page.getByRole('button', { name: 'Save filter' }).click();
  await page.getByRole('textbox', { name: 'Filter name' }).fill('e2e saved');
  await page.locator('form').getByRole('button', { name: 'Save filter' }).click();
  const chip = page.getByRole('button', { name: 'e2e saved', exact: true });
  await expect(chip).toBeVisible();
  await page.getByRole('button', { name: 'Clear all' }).click();
  // Cleared: the search box empties and the URL drops the query; the unfiltered list shows the row.
  await expect(page.locator('main').getByRole('textbox', { name: 'Search' })).toHaveValue('');
  await expect(page).not.toHaveURL(/[?&]q=/);
  await chip.click();
  await expect(page.locator('main').getByRole('textbox', { name: 'Search' })).toHaveValue(
    'e2e filters',
  );
  await expect(page.locator('main').getByText('e2e filters coffee')).toBeVisible();
});

test('bulk delete removes rows and undo brings them back (#387)', async ({ page }) => {
  await login(page);
  await addAccount(page, 'Bulkdel JOD', 'checking', 'JOD', '100', today(-1));
  const accId = await accountIdByName(page, 'Bulkdel JOD');
  await apiWrite(page, 'POST', '/transactions', {
    accountId: accId,
    postedDate: today(-1),
    amount: '-1000',
    description: 'e2e bulk delete me',
  });
  await page.goto('/transactions');
  const row = page.locator('main').getByText('e2e bulk delete me');
  await expect(row).toBeVisible();
  await page.getByRole('checkbox', { name: /e2e bulk delete me/ }).check();
  await page.getByRole('button', { name: 'Delete 1' }).first().click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete 1' }).click();
  await expect(row).toHaveCount(0);
  // The undo action lives in the collapsed bulk-edit history panel.
  await page.locator('summary', { hasText: 'Recent bulk edits' }).click();
  await page.getByRole('button', { name: /Undo bulk edit/ }).click();
  await expect(page.locator('main').getByText('e2e bulk delete me')).toBeVisible();
});

/** Looks up an account id through the API inside the signed-in page. */
async function accountIdByName(page: Parameters<typeof login>[0], name: string): Promise<string> {
  const res = await page.request.get('/api/v1/accounts');
  const list = (await res.json()) as { id: string; name: string }[];
  const acc = list.find((a) => a.name === name);
  if (!acc) throw new Error(`account not found: ${name}`);
  return acc.id;
}
