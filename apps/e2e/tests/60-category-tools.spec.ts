import { expect, test } from '@playwright/test';
import { apiWrite, login } from './helpers';

// Category tools: rename and merge in Settings, budget suggestion on Reports.
test.describe('category tools', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('rename and merge categories, then use a budget suggestion', async ({ page }) => {
    const tag = Date.now().toString(36);
    const accName = `PW CT Acc ${tag}`;
    const catA = `PW CT A ${tag}`;
    const catB = `PW CT B ${tag}`;
    const renamed = `PW CT A2 ${tag}`;

    const acc = (await apiWrite(page, 'POST', '/accounts', {
      name: accName,
      type: 'checking',
      currency: 'ILS',
      openingBalance: '0',
      openingDate: '2020-01-01',
    })) as { id: string };
    const a = (await apiWrite(page, 'POST', '/categories', {
      name: catA,
      kind: 'expense',
    })) as { id: string };
    await apiWrite(page, 'POST', '/categories', { name: catB, kind: 'expense' });
    for (const off of [-3, -2, -1]) {
      const d = new Date();
      const posted = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + off, 1))
        .toISOString()
        .slice(0, 10);
      await apiWrite(page, 'POST', '/transactions', {
        accountId: acc.id,
        amount: '-30000',
        postedDate: posted,
        categoryId: a.id,
      });
    }

    // Rename in Settings.
    await page.goto('/settings#rules');
    const row = page.locator('li', { has: page.locator('span.font-medium', { hasText: catA }) });
    await row.getByRole('button', { name: 'Rename' }).click();
    const renameForm = page.locator('form', { has: page.getByRole('button', { name: 'Save' }) });
    await renameForm.getByRole('textbox', { name: 'Name' }).fill(renamed);
    await renameForm.getByRole('button', { name: 'Save' }).click();
    await expect(
      page.locator('li', { has: page.locator('span.font-medium', { hasText: renamed }) }),
    ).toBeVisible();

    // Merge the renamed category into B.
    page.once('dialog', (d) => d.accept());
    const renamedRow = page.locator('li', {
      has: page.locator('span.font-medium', { hasText: renamed }),
    });
    await renamedRow.getByLabel('Merge into').selectOption({ label: catB });
    await renamedRow.getByRole('button', { name: 'Merge' }).click();
    await expect(
      page.locator('li', { has: page.locator('span.font-medium', { hasText: renamed }) }),
    ).toHaveCount(0);
    await expect(
      page.locator('li', { has: page.locator('span.font-medium', { hasText: catB }) }),
    ).toBeVisible();

    // Budget suggestion on Reports uses the merged category's history.
    await page.goto('/reports/budgets');
    const budgetForm = page.locator('form', {
      has: page.getByRole('button', { name: 'Add budget' }),
    });
    await budgetForm.getByLabel('Category').selectOption({ label: catB });
    await budgetForm.getByLabel('Currency').fill('ILS');
    await budgetForm.getByRole('button', { name: 'Suggest' }).click();
    await expect(budgetForm.getByLabel('Monthly amount')).toHaveValue('300.00');
  });
});
