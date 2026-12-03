import { expect, test } from '@playwright/test';
import {
  EMAIL,
  PASSWORD,
  SETUP_TOKEN,
  accountRow,
  addAccount,
  addDays,
  apiWrite,
  login,
  nextWeekday,
  today, clickAndWaitPost, openHistory, openManage } from './helpers';

// The plan's e2e happy path (§12): setup → accounts in three currencies → cross-currency transfer
// with fee → recurring bill → import statement → auto-match → mark paid → dashboard.
test.describe('happy path', () => {
  test('setup through dashboard', async ({ page }) => {
    await page.goto('/setup');
    await page.getByLabel('Your name').fill('Owner');
    await page.getByLabel('Email').fill(EMAIL);
    await page.getByLabel(/^Password/).fill(PASSWORD);
    await page.getByLabel('Setup token').fill(SETUP_TOKEN);
    await page.getByLabel('Base currency').selectOption('JOD');
    const setupRes = page.waitForResponse((r) => r.url().includes('/api/v1/auth/setup') && r.ok());
    await page.getByRole('button', { name: 'Create account' }).click();
    await setupRes;
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('net-worth')).toBeVisible();

    // #391: the first-run guide opens for a brand-new user; skip it so the journey can drive
    // the UI. This also marks the shared suite user onboarded for every later spec.
    await page.getByRole('button', { name: 'Skip', exact: true }).click();
    await expect(page.getByText('Welcome! A 30-second setup')).toBeHidden();

    // Arrange: an ILS rate so all three currencies convert into JOD (JOD/USD come from the seeded peg).
    await apiWrite(page, 'PUT', '/fx/rates', { currency: 'ILS', date: today(), perUsd: '3.6' });

    // Accounts in three currencies.
    await addAccount(page, 'Bank JOD', 'checking', 'JOD', '1000', '2026-01-01');
    await addAccount(page, 'Bank USD', 'savings', 'USD', '500', '2026-01-01');
    await addAccount(page, 'Cash ILS', 'cash', 'ILS', '200', '2026-01-01');

    // Cross-currency transfer with a fee: 100 JOD -> 140 USD, 2 JOD fee.
    await page.goto('/transactions');
    await openManage(page);
    const form = page.locator('form', { has: page.locator('input[name="outAmount"]') });
    await form.getByLabel('From account').selectOption({ label: 'Bank JOD (JOD)' });
    await form.getByLabel('To account').selectOption({ label: 'Bank USD (USD)' });
    await form.getByLabel('Amount sent').fill('100');
    await form.getByLabel('Amount received').fill('140');
    await form.getByLabel('Fee (optional)').fill('2');
    await form.getByLabel('Date').fill(today());
    await clickAndWaitPost(page, form.getByRole('button', { name: 'Add transfer' }), '/api/v1/transfers');
    await openHistory(page);
    await expect(page.getByRole('listitem').filter({ hasText: 'Transfer (out)' })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Transfer (fee)' })).toBeVisible();

    // Balances match: 1000 - 100 - 2 = 898 JOD; 500 + 140 = 640 USD.
    await page.goto('/accounts');
    await expect(accountRow(page, 'Bank JOD')).toContainText('898.000');
    await expect(accountRow(page, 'Bank USD')).toContainText('640.00');
    await expect(accountRow(page, 'Cash ILS')).toContainText('200.00');

    // Recurring bill with weekend adjustment: next Friday shifts back to Thursday.
    const friday = nextWeekday(5);
    await page.goto('/scheduled');
    await openManage(page);
    await page.getByLabel('Name').fill('Internet bill');
    await page.getByLabel('Direction').selectOption('expense');
    await page.getByLabel('Amount', { exact: true }).fill('30');
    await page.getByLabel('Account').selectOption({ label: 'Bank JOD (JOD)' });
    await page.getByLabel('Repeats').selectOption('monthly');
    await page.getByLabel('First due date').fill(friday);
    await page.getByRole('tab', { name: 'Advanced' }).click();
    await page.getByLabel('If it falls on a weekend').selectOption('previous_business_day');
    await clickAndWaitPost(page, page.getByRole('button', { name: 'Add', exact: true }), '/api/v1/scheduled-payments');
    await openHistory(page);
    await expect(
      page.getByRole('listitem').filter({ hasText: 'Internet bill' }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole('listitem').filter({ hasText: 'Internet bill' }).first(),
    ).toContainText(addDays(friday, -1));

    // A one-off rule to mark paid at the end.
    await openManage(page);
    await page.getByLabel('Name').fill('Rent');
    await page.getByLabel('Direction').selectOption('expense');
    await page.getByLabel('Amount', { exact: true }).fill('400');
    await page.getByLabel('Account').selectOption({ label: 'Bank JOD (JOD)' });
    await page.getByLabel('Repeats').selectOption('once');
    await page.getByLabel('First due date').fill(addDays(today(), 3));
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('listitem').filter({ hasText: 'Rent' }).first()).toBeVisible();

    // A manual transaction the import will flag as a duplicate.
    await page.goto('/transactions');
    await openManage(page);
    const txForm = page.locator('form', { has: page.locator('input[name="amount"]') });
    await txForm.getByLabel('Account').selectOption({ label: 'Bank JOD (JOD)' });
    await txForm.getByLabel('Type').selectOption('out');
    await txForm.getByLabel('Amount').fill('15');
    await txForm.getByLabel('Date').fill(today());
    await txForm.getByLabel('Description').fill('Groceries');
    await clickAndWaitPost(page, txForm.getByRole('button', { name: 'Add transaction' }), '/api/v1/transactions');
    await openHistory(page);
    await expect(page.getByRole('listitem').filter({ hasText: 'Groceries' })).toBeVisible();

    // Import profile.
    await page.goto('/import');
    const profileForm = page.locator('form', { has: page.locator('input[name="dateColumn"]') });
    await profileForm.getByLabel('Profile name').fill('Test Bank CSV');
    await profileForm.getByLabel('Date column (header name)').fill('date');
    await profileForm.getByLabel('Date format').selectOption('YYYY-MM-DD');
    await profileForm.getByLabel('Description column').fill('desc');
    await profileForm.getByLabel('Amount column (one signed column)').fill('amount');
    await profileForm.getByLabel('Positive amount means').selectOption('signed');
    await profileForm.getByLabel('Decimal separator').selectOption('.');
    await profileForm.getByLabel('Thousands separator').selectOption(',');
    await profileForm.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.locator('select[name="profileId"]')).toContainText('Test Bank CSV');

    // Statement: a duplicate of Groceries, and the Internet bill payment that should auto-match.
    const due = addDays(friday, -1);
    const csv = [
      'date,desc,amount',
      `${today()},Groceries,-15.000`,
      `${today()},Groceries,-15.000`,
      `${due},Internet bill,-30.000`,
    ].join('\n');
    const uploadForm = page.locator('form', { has: page.locator('input[name="file"]') });
    await uploadForm
      .locator('select[name="profileId"]')
      .selectOption({ label: 'Test Bank CSV (csv)' });
    await uploadForm.locator('select[name="accountId"]').selectOption({ label: 'Bank JOD (JOD)' });
    await uploadForm
      .locator('input[name="file"]')
      .setInputFiles({ name: 'statement.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await uploadForm.getByRole('button', { name: 'Preview' }).click();

    // Preview flags the hash match as a possible duplicate (#400 A13): not skipped, not counted in.
    await expect(page.getByText(/2 will import, 0 duplicates skipped/)).toBeVisible();
    await expect(page.getByText('Possible duplicates').first()).toBeVisible();

    // Commit; auto-match links the bill and asks for review.
    await page.getByRole('button', { name: 'Import 2 transactions' }).click();
    await expect(
      page.getByText('Imported 2 transactions. 1 matched a scheduled payment and need review.'),
    ).toBeVisible();

    // Needs review: confirm the auto-match.
    await page.goto('/scheduled');
    const reviewRow = page.getByRole('listitem').filter({ hasText: 'Internet bill' }).first();
    await expect(reviewRow).toBeVisible();
    await reviewRow.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByText(/Needs review \([1-9]/)).toBeHidden();

    // Mark the Rent occurrence paid.
    const rentRow = page.getByRole('listitem').filter({ hasText: 'Rent' }).first();
    await rentRow.getByRole('button', { name: 'Mark paid' }).click();
    await openManage(page); // the rule row lives under Manage now
    await expect(page.getByRole('listitem').filter({ hasText: 'Rent' })).toHaveCount(1); // only the rule row remains

    // Dashboard: net worth converts into JOD, balances list all three currencies.
    await page.goto('/');
    await expect(page.getByTestId('net-worth')).toContainText('JOD');
    await expect(page.getByTestId('net-worth')).not.toContainText('n/a');
    const balances = page.locator('section', { hasText: 'Balances by currency' });
    for (const cur of ['JOD', 'USD', 'ILS'])
      await expect(balances.getByRole('listitem').filter({ hasText: cur })).toBeVisible();
  });
});

test('other specs can sign in', async ({ page }) => {
  await login(page);
  await expect(page.getByTestId('net-worth')).toBeVisible();
});
