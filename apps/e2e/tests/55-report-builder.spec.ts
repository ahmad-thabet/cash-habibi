import { expect, test } from '@playwright/test';
import { apiWrite, login, today } from './helpers';

// The report builder: run an ad-hoc report, save it, reopen it from the saved list, delete it.
test.describe('report builder', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('build, run, save, reopen and delete a report', async ({ page }) => {
    const cat = (await apiWrite(page, 'POST', '/categories', {
      name: 'RB Groceries',
      kind: 'expense',
    })) as { id: string };
    const acc = (await apiWrite(page, 'POST', '/accounts', {
      name: 'RB Bank',
      type: 'checking',
      currency: 'JOD',
      openingBalance: '0',
      openingDate: today(),
    })) as { id: string };
    await apiWrite(page, 'POST', '/transactions', {
      accountId: acc.id,
      amount: '-15000',
      postedDate: today(),
      categoryId: cat.id,
    });

    await page.goto('/reports/custom');
    // Scope to the builder section: the saved list below it can list the same names.
    const builder = page.locator('section').filter({ hasText: 'Report builder' });
    await builder.getByLabel('Measure').selectOption('spending');
    await builder.getByLabel('Group by').selectOption('category');
    await builder.getByLabel('Range').selectOption('all_time');
    await builder.getByRole('button', { name: 'Run' }).click();
    const row = builder.getByRole('row').filter({ hasText: 'RB Groceries' });
    await expect(row).toContainText('15.000');

    // Save it, then reopen from the saved list (which re-runs it).
    await builder.getByLabel('Report name').fill('RB category spending');
    await builder.getByRole('button', { name: 'Save' }).click();
    // Saved reports are a list of links with stable URLs (#347); opening one re-runs it.
    const saved = page.getByRole('link', { name: 'RB category spending', exact: true });
    await expect(saved).toHaveCount(1);
    await saved.click();
    await expect(page).toHaveURL(/\/reports\/custom\/[0-9a-f-]+/);
    await expect(builder.getByRole('row').filter({ hasText: 'RB Groceries' })).toContainText(
      '15.000',
    );

    // Export link is wired; deleting removes it from the saved list.
    await expect(builder.getByRole('link', { name: 'Export CSV' })).toBeVisible();
    page.on('dialog', (d) => d.accept());
    await builder.getByRole('button', { name: 'Delete' }).click();
    await expect(saved).toHaveCount(0);
  });
});
