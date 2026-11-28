import { expect, test } from '@playwright/test';
import { apiWrite, login } from './helpers';

// People follow-ups: rename a person in the UI, and link an entry to a transaction.
test.describe('people follow-ups', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('rename a person and link an entry to a transaction', async ({ page }) => {
    const tag = Date.now().toString(36);
    const accName = `PW FU Acc ${tag}`;
    const personName = `PW FU Person ${tag}`;
    const renamed = `PW FU Renamed ${tag}`;
    const txDesc = `PW FU Link ${tag}`;

    const acc = (await apiWrite(page, 'POST', '/accounts', {
      name: accName,
      type: 'checking',
      currency: 'ILS',
      openingBalance: '0',
      openingDate: '2026-01-01',
    })) as { id: string };
    await apiWrite(page, 'POST', '/transactions', {
      accountId: acc.id,
      amount: '-3000',
      postedDate: '2026-01-10',
      description: txDesc,
    });
    await apiWrite(page, 'POST', '/people', { name: personName });

    await page.goto('/people');
    await expect(page.getByRole('heading', { name: 'People' })).toBeVisible();
    const card = page.locator('li', { hasText: personName });

    // Rename in place. Once the form opens, the name lives in the input value,
    // not text content, so re-scope by the Save button (unique to this form).
    await card.getByRole('button', { name: 'Rename' }).click();
    const renameForm = page.locator('form', { has: page.getByRole('button', { name: 'Save' }) });
    await renameForm.getByRole('textbox', { name: 'Name' }).fill(renamed);
    await renameForm.getByRole('button', { name: 'Save' }).click();
    const renamedCard = page.locator('li', { hasText: renamed });
    await expect(renamedCard).toBeVisible();

    // Open the detail and add an entry linked to the transaction.
    await renamedCard.getByRole('button', { name: renamed }).click();
    const form = renamedCard.locator('form', {
      has: page.getByRole('button', { name: 'Add entry' }),
    });
    await form.getByLabel('Amount', { exact: true }).fill('30');
    const linkSelect = form.getByLabel('Link transaction (optional)');
    const optionValue = await linkSelect
      .locator('option', { hasText: txDesc })
      .getAttribute('value');
    await linkSelect.selectOption(optionValue);
    const added = page.waitForResponse(
      (r) =>
        r.url().includes('/people/') &&
        r.url().includes('/entries') &&
        r.request().method() === 'POST',
    );
    await form.getByRole('button', { name: 'Add entry' }).click();
    expect((await added).status()).toBe(201);
    await expect(renamedCard.getByText('linked to a transaction')).toBeVisible({ timeout: 10_000 });

    // Change the link on the existing entry: clear it back to "No link".
    const editSelect = renamedCard.getByRole('combobox', { name: 'Edit linked transaction' });
    const patched = page.waitForResponse(
      (r) => r.url().includes('/entries/') && r.request().method() === 'PATCH',
    );
    await editSelect.selectOption('');
    expect((await patched).status()).toBe(200);
    await expect(renamedCard.getByText('linked to a transaction')).toBeHidden({ timeout: 10_000 });
  });
});
