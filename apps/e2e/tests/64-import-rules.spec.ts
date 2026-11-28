import { expect, test } from '@playwright/test';
import { apiWrite, login } from './helpers';

// Fake data only: invented bank, payees and categories.
const CSV = [
  'date,description,payee,amount',
  '2026-02-01,PO GROCER MKT,Corner Market,-25.00',
  '2026-02-02,UNKNOWN THING,Nowhere,-9.99',
].join('\n');

test.describe('import rules (#77)', () => {
  test('create rule, preview with rule results, override, commit', async ({ page }) => {
    await login(page);

    // Arrange: an account, two categories and a CSV profile (fake data).
    const acc = (await apiWrite(page, 'POST', '/accounts', {
      name: 'Fake Rules Bank',
      type: 'checking',
      currency: 'JOD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    })) as { id: string };
    const groceries = (await apiWrite(page, 'POST', '/categories', {
      name: 'Fake Groceries',
      kind: 'expense',
    })) as { id: string };
    await apiWrite(page, 'POST', '/import-profiles', {
      name: 'Fake Bank CSV',
      format: 'csv',
      mapping: {
        dateColumn: 'date',
        descriptionColumn: 'description',
        payeeColumn: 'payee',
        amountColumn: 'amount',
      },
    });

    // Create a rule through the Settings UI.
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Import rules' })).toBeVisible();
    const form = page.locator('form', { has: page.getByPlaceholder('Pattern') });
    await form.getByPlaceholder('Name').fill('Groceries rule');
    await form.getByPlaceholder('Pattern').fill('grocer');
    await form.getByLabel('Match field').selectOption('description');
    await form.getByLabel('Match type').selectOption('contains');
    await form.getByLabel('Category', { exact: true }).selectOption({ label: 'Fake Groceries' });
    await form.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByText('Groceries rule')).toBeVisible();

    // Preview a CSV: one row matches the rule, one is unmatched.
    await page.goto('/import');
    await page.locator('select').first().selectOption({ label: 'Fake Bank CSV (csv)' });
    await page.getByLabel(/File/).setInputFiles({
      name: 'fake-bank.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(CSV),
    });
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByText('Rules: 1 matched, 1 unmatched, 0 skipped')).toBeVisible();

    const matchedRow = page.locator('tr', { hasText: 'PO GROCER MKT' });
    await expect(matchedRow.getByText('Rule: Groceries rule')).toBeVisible();
    await expect(matchedRow.getByLabel('Category')).toHaveValue(groceries.id);

    const unmatchedRow = page.locator('tr', { hasText: 'UNKNOWN THING' });
    await expect(unmatchedRow.getByText('No rule matched')).toBeVisible();

    // Override the unmatched row's category, then commit.
    await unmatchedRow.getByLabel('Category').selectOption({ label: 'Fake Groceries' });
    await page.getByRole('button', { name: /^Import 2/ }).click();
    await expect(page.getByText(/Imported 2 transactions/)).toBeVisible();

    // The committed transactions carry the rule and override categories.
    const res = await page.request.get('/api/v1/transactions');
    const body = (await res.json()) as {
      items: { description: string | null; categoryId: string | null }[];
    };
    const txs = body.items;
    const catOf = (d: string) => txs.find((t) => (t.description ?? '').startsWith(d))?.categoryId;
    expect(catOf('PO GROCER MKT')).toBe(groceries.id);
    expect(catOf('UNKNOWN THING')).toBe(groceries.id);
  });
});
