import { expect, test } from '@playwright/test';
import { addAccount, login, today } from './helpers';

// Settings (language/RTL, providers) and the transfer + reports flows.
test.describe('settings, transfers and reports', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('switching to Arabic mirrors the layout and back', async ({ page }) => {
    await page.goto('/settings');
    // The settings page also has a segmented "Interface language" control whose
    // aria-label contains "Language", so target the <select> by role explicitly.
    await page.getByRole('combobox', { name: 'Language' }).selectOption('ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    const arSelect = page.getByRole('combobox', { name: 'اللغة' });
    await expect(arSelect).toBeVisible();
    await arSelect.selectOption('en');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByRole('combobox', { name: 'Language' })).toBeVisible();
  });

  test('providers locked off by the server show as disabled with the hint', async ({ page }) => {
    // The e2e server runs with every provider env flag off (hermetic tests), so all four
    // checkboxes must render unchecked, disabled and labelled with the server-lock hint.
    await page.goto('/settings');
    for (const name of [/Frankfurter/, /open\.er-api\.com/, /Yahoo Finance/, /CoinGecko/]) {
      const box = page.getByRole('checkbox', { name });
      await expect(box).toBeDisabled();
      await expect(box).not.toBeChecked();
    }
    await expect(page.getByText('(disabled by the server)').first()).toBeVisible();
  });

  test('transfer with a fee credits the received amount and charges the fee on top', async ({
    page,
  }) => {
    await addAccount(page, 'Move From', 'checking', 'JOD', '500', today());
    await addAccount(page, 'Move To', 'savings', 'JOD', '0', today());

    await page.goto('/transactions');
    const form = page.locator('form', { has: page.getByRole('button', { name: 'Add transfer' }) });
    await form.getByLabel('From account').selectOption({ label: 'Move From (JOD)' });
    await form.getByLabel('To account').selectOption({ label: 'Move To (JOD)' });
    await form.getByLabel('Amount sent').fill('100');
    await form.getByLabel('Amount received').fill('100');
    await form.getByLabel('Fee (optional)').fill('1');
    await form.getByLabel('Date').fill(today());
    await form.getByLabel('Description').fill('Move test');
    await form.getByRole('button', { name: 'Add transfer' }).click();
    await expect(page.getByRole('listitem').filter({ hasText: 'Move test' }).first()).toBeVisible();

    await page.goto('/accounts');
    // Source: 500 - 100 - 1 fee = 399. Destination: 0 + 100 = 100 (fee does not reduce it).
    await expect(page.getByRole('listitem').filter({ hasText: 'Move From' })).toContainText(
      '399.000',
    );
    await expect(page.getByRole('listitem').filter({ hasText: 'Move To' })).toContainText(
      '100.000',
    );

    await page.goto('/reports');
    await expect(page.getByText('Net worth', { exact: false }).first()).toBeVisible();
  });
});
