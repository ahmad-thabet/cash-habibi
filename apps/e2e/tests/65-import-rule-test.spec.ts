import { expect, test } from '@playwright/test';
import { apiWrite, login } from './helpers';

// #93: dry-run a rule draft against existing transactions from the editor. Fake data only.
test.describe('import rule dry-run (#93)', () => {
  test('test a draft rule: match summary, empty state', async ({ page }) => {
    await login(page);

    const account = (await apiWrite(page, 'POST', '/accounts', {
      name: 'Fake Dry-Run Bank',
      type: 'checking',
      currency: 'JOD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    })) as { id: string };
    await apiWrite(page, 'POST', '/categories', { name: 'Fake Dry-Run Groceries', kind: 'expense' });
    await apiWrite(page, 'POST', '/transactions', {
      accountId: account.id,
      amount: '-2500',
      postedDate: '2026-10-01',
      description: 'FAKEDRYRUN weekly shop',
    });

    await page.goto('/settings#rules');
    await expect(page.getByRole('heading', { name: 'Import rules' })).toBeVisible();
    const form = page.locator('form', { has: page.getByPlaceholder('Pattern') });

    // A draft that matches nothing shows the empty state.
    await form.getByPlaceholder('Pattern').fill('no-such-thing');
    await form.getByRole('button', { name: 'Test rule' }).click();
    await expect(page.getByText('No transactions match this rule')).toBeVisible();

    // A matching draft shows the count and the matching transaction.
    await form.getByPlaceholder('Pattern').fill('fakedryrun');
    await form.getByLabel('Category', { exact: true }).selectOption({ label: 'Fake Dry-Run Groceries' });
    await form.getByRole('button', { name: 'Test rule' }).click();
    await expect(page.getByText(/1 matching transactions/)).toBeVisible();
    await expect(page.getByText(/proposed category: Fake Dry-Run Groceries/)).toBeVisible();
    await expect(page.getByText('FAKEDRYRUN weekly shop')).toBeVisible();

    // Nothing was saved: the rules list is still empty.
    await expect(page.getByText('fakedryrun-rule')).toBeHidden();
  });
});
