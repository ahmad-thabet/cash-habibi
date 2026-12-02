import { expect, test } from '@playwright/test';
import { addAccount, apiWrite, login, today, clickAndWaitPost, openHistory, openManage } from './helpers';

// Settings (language/RTL, providers) and the transfer + reports flows.
test.describe('settings, transfers and reports', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('switching to Arabic mirrors the layout and back', async ({ page }) => {
    await page.goto('/settings');
    // The settings page also has a segmented "Interface language" control whose
    // aria-label contains "Language", so target the <select> by role explicitly.
    // The local switch happens before the profile PATCH lands; wait for each PATCH or a later
    // spec can sign in with the profile still Arabic and fail on English text (#274).
    const savedAr = page.waitForResponse(
      (r) => r.url().includes('/api/v1/me') && r.request().method() === 'PATCH',
    );
    await page.getByRole('combobox', { name: 'Language' }).selectOption('ar');
    await savedAr;
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    const arSelect = page.getByRole('combobox', { name: 'اللغة' });
    await expect(arSelect).toBeVisible();
    const savedEn = page.waitForResponse(
      (r) => r.url().includes('/api/v1/me') && r.request().method() === 'PATCH',
    );
    await arSelect.selectOption('en');
    await savedEn;
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByRole('combobox', { name: 'Language' })).toBeVisible();
  });

  test('providers locked off by the server show as disabled with the hint', async ({ page }) => {
    // The e2e server runs with every provider env flag off (hermetic tests), so all four
    // checkboxes must render unchecked, disabled and labelled with the server-lock hint.
    await page.goto('/settings#data');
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
    await openManage(page);
    const form = page.locator('form', { has: page.getByRole('button', { name: 'Add transfer' }) });
    await form.getByLabel('From account').selectOption({ label: 'Move From (JOD)' });
    await form.getByLabel('To account').selectOption({ label: 'Move To (JOD)' });
    await form.getByLabel('Amount sent').fill('100');
    await form.getByLabel('Amount received').fill('100');
    await form.getByLabel('Fee (optional)').fill('1');
    await form.getByLabel('Date').fill(today());
    await form.getByLabel('Description').fill('Move test');
    await clickAndWaitPost(page, form.getByRole('button', { name: 'Add transfer' }), '/api/v1/transfers');
    await openHistory(page);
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
  test('reports: spending-by-month grid with drill-down and CSV link', async ({ page }) => {
    await addAccount(page, 'Grid Bank', 'checking', 'JOD', '0', today(-1));
    const cats = (await page.request.get('/api/v1/categories').then((r) => r.json())) as {
      id: string;
      name: string;
    }[];
    const groceries = cats.find((c) => c.name === 'Groceries')!;
    const accs = (await page.request.get('/api/v1/accounts').then((r) => r.json())) as {
      id: string;
      name: string;
    }[];
    const acc = accs.find((a) => a.name === 'Grid Bank')!;
    await apiWrite(page, 'POST', '/transactions', {
      accountId: acc.id,
      amount: '-7500',
      // Yesterday: the page's default range ends at the UTC date, which can lag the Amman date
      // this helper uses; posting "today" would fall outside the range near Amman midnight.
      postedDate: today(-1),
      categoryId: groceries.id,
      description: 'Grid shop',
    });

    await page.goto('/reports/spending');
    await expect(page.getByRole('heading', { name: 'Spending by month' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download CSV' })).toHaveAttribute(
      'href',
      /spending-matrix\.csv/,
    );
    const cell = page.getByRole('button', { name: '7.500' });
    await expect(cell).toBeVisible();
    await cell.click();
    // The builder's filter dropdowns also contain the account name as hidden options; assert on the drill row itself.
    const line = page.getByRole('listitem').filter({ hasText: 'Grid shop' });
    await expect(line).toBeVisible();
    await expect(line).toContainText('Grid Bank');
  });
});
