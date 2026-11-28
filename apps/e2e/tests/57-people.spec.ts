import { expect, test } from '@playwright/test';
import { login, today } from './helpers';

// People ledger: add a person, record lend/repay entries, watch the balance chip, clean up.
test.describe('people ledger', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('tracks a running balance per person and currency', async ({ page }) => {
    const name = `PW Person ${Date.now().toString(36)}`;
    await page.goto('/people');
    await page.getByRole('textbox', { name: 'Name' }).fill(name);
    await page.getByRole('button', { name: 'Add person' }).click();

    const panel = page.locator('li', { hasText: name });
    await expect(panel.getByText('settled up')).toBeVisible();

    // Expand and record: lend 100 ILS, then a 40 ILS repayment.
    await panel.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await panel.getByLabel('Kind').selectOption('lend');
    await panel.getByLabel('Amount').fill('100');
    await panel.getByLabel('Currency').selectOption('ILS');
    await panel.getByLabel('Date').fill(today());
    await panel.getByRole('button', { name: 'Add entry' }).click();
    await expect(panel.getByText('owes you 100.00 ILS')).toBeVisible();

    await panel.getByLabel('Kind').selectOption('repay_received');
    await panel.getByLabel('Amount').fill('40');
    await panel.getByLabel('Currency').selectOption('ILS');
    await panel.getByLabel('Date').fill(today());
    await panel.getByRole('button', { name: 'Add entry' }).click();
    await expect(panel.getByText('owes you 60.00 ILS')).toBeVisible();

    // Gifts never move the balance.
    await panel.getByLabel('Kind').selectOption('gift_sent');
    await panel.getByLabel('Amount').fill('25');
    await panel.getByLabel('Currency').selectOption('ILS');
    await panel.getByLabel('Date').fill(today());
    await panel.getByRole('button', { name: 'Add entry' }).click();
    await expect(panel.getByText('owes you 60.00 ILS')).toBeVisible();
    await expect(panel.locator('li', { hasText: 'Gift sent' })).toHaveCount(1);

    // Deleting the repayment restores the balance.
    const repayRow = panel.locator('li', { hasText: 'They repaid' });
    await repayRow.getByRole('button', { name: 'Delete' }).click();
    await expect(panel.getByText('owes you 100.00 ILS')).toBeVisible();

    // Deleting the person removes them after confirmation.
    // The person-level Delete is the first one in the panel (entry Deletes follow).
    page.once('dialog', (d) => void d.accept());
    await panel.getByRole('button', { name: 'Delete' }).first().click();
    await expect(page.locator('li', { hasText: name })).toHaveCount(0);
  });
});
