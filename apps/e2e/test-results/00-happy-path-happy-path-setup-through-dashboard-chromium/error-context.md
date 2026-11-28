# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: 00-happy-path.spec.ts >> happy path >> setup through dashboard
- Location: tests/00-happy-path.spec.ts:16:3

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByRole('listitem').filter({ hasText: 'Transfer (out)' })
Expected: visible
Timeout: 10000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByRole('listitem').filter({ hasText: 'Transfer (out)' }) with timeout 10000ms
  - waiting for getByRole('listitem').filter({ hasText: 'Transfer (out)' })

```

```yaml
- complementary:
  - link "ledger":
    - /url: /
  - navigation:
    - link "Dashboard":
      - /url: /
    - link "Accounts":
      - /url: /accounts
    - link "Transactions":
      - /url: /transactions
    - link "Scheduled":
      - /url: /scheduled
    - link "Investments":
      - /url: /investments
    - link "Reports":
      - /url: /reports
    - link "People":
      - /url: /people
    - link "Settings":
      - /url: /settings
    - link "Import":
      - /url: /import
  - text: O
  - paragraph: owner@example.com
  - paragraph: Owner
  - button "Sign out"
- banner:
  - search:
    - textbox "Search transactions…"
  - button "Switch between light and dark theme" [pressed]
  - text: SYNCED
  - link "Notifications":
    - /url: /scheduled
- main:
  - heading "Transactions" [level=1]
  - tablist "Page sections":
    - tab "History" [selected]
    - tab "Manage"
  - combobox "Filter by account":
    - option "All accounts" [selected]
    - option "Bank JOD"
    - option "Bank USD"
    - option "Cash ILS"
  - textbox "Search"
  - list:
    - listitem: No transactions.
```

# Test source

```ts
  1   | import { expect, test } from '@playwright/test';
  2   | import {
  3   |   EMAIL,
  4   |   PASSWORD,
  5   |   accountRow,
  6   |   addAccount,
  7   |   addDays,
  8   |   apiWrite,
  9   |   login,
  10  |   nextWeekday,
  11  |   today, clickAndWaitPost, openHistory, openManage } from './helpers';
  12  | 
  13  | // The plan's e2e happy path (§12): setup → accounts in three currencies → cross-currency transfer
  14  | // with fee → recurring bill → import statement → auto-match → mark paid → dashboard.
  15  | test.describe('happy path', () => {
  16  |   test('setup through dashboard', async ({ page }) => {
  17  |     await page.goto('/setup');
  18  |     await page.getByLabel('Your name').fill('Owner');
  19  |     await page.getByLabel('Email').fill(EMAIL);
  20  |     await page.getByLabel(/^Password/).fill(PASSWORD);
  21  |     await page.getByLabel('Base currency').selectOption('JOD');
  22  |     const setupRes = page.waitForResponse((r) => r.url().includes('/api/v1/auth/setup') && r.ok());
  23  |     await page.getByRole('button', { name: 'Create account' }).click();
  24  |     await setupRes;
  25  |     await expect(page).toHaveURL(/\/$/);
  26  |     await expect(page.getByTestId('net-worth')).toBeVisible();
  27  | 
  28  |     // Arrange: an ILS rate so all three currencies convert into JOD (JOD/USD come from the seeded peg).
  29  |     await apiWrite(page, 'PUT', '/fx/rates', { currency: 'ILS', date: today(), perUsd: '3.6' });
  30  | 
  31  |     // Accounts in three currencies.
  32  |     await addAccount(page, 'Bank JOD', 'checking', 'JOD', '1000', '2026-01-01');
  33  |     await addAccount(page, 'Bank USD', 'savings', 'USD', '500', '2026-01-01');
  34  |     await addAccount(page, 'Cash ILS', 'cash', 'ILS', '200', '2026-01-01');
  35  | 
  36  |     // Cross-currency transfer with a fee: 100 JOD -> 140 USD, 2 JOD fee.
  37  |     await page.goto('/transactions');
  38  |     await openManage(page);
  39  |     const form = page.locator('form', { has: page.locator('input[name="outAmount"]') });
  40  |     await form.getByLabel('From account').selectOption({ label: 'Bank JOD (JOD)' });
  41  |     await form.getByLabel('To account').selectOption({ label: 'Bank USD (USD)' });
  42  |     await form.getByLabel('Amount sent').fill('100');
  43  |     await form.getByLabel('Amount received').fill('140');
  44  |     await form.getByLabel('Fee (optional)').fill('2');
  45  |     await form.getByLabel('Date').fill(today());
  46  |     await clickAndWaitPost(page, form.getByRole('button', { name: 'Add transfer' }), '/api/v1/transfers');
  47  |     await openHistory(page);
> 48  |     await expect(page.getByRole('listitem').filter({ hasText: 'Transfer (out)' })).toBeVisible();
      |                                                                                    ^ Error: expect(locator).toBeVisible() failed
  49  |     await expect(page.getByRole('listitem').filter({ hasText: 'Transfer (fee)' })).toBeVisible();
  50  | 
  51  |     // Balances match: 1000 - 100 - 2 = 898 JOD; 500 + 140 = 640 USD.
  52  |     await page.goto('/accounts');
  53  |     await expect(accountRow(page, 'Bank JOD')).toContainText('898.000');
  54  |     await expect(accountRow(page, 'Bank USD')).toContainText('640.00');
  55  |     await expect(accountRow(page, 'Cash ILS')).toContainText('200.00');
  56  | 
  57  |     // Recurring bill with weekend adjustment: next Friday shifts back to Thursday.
  58  |     const friday = nextWeekday(5);
  59  |     await page.goto('/scheduled');
  60  |     await openManage(page);
  61  |     await page.getByLabel('Name').fill('Internet bill');
  62  |     await page.getByLabel('Direction').selectOption('expense');
  63  |     await page.getByLabel('Amount', { exact: true }).fill('30');
  64  |     await page.getByLabel('Account').selectOption({ label: 'Bank JOD (JOD)' });
  65  |     await page.getByLabel('Repeats').selectOption('monthly');
  66  |     await page.getByLabel('First due date').fill(friday);
  67  |     await page.getByLabel('If it falls on a weekend').selectOption('previous_business_day');
  68  |     await clickAndWaitPost(page, page.getByRole('button', { name: 'Add', exact: true }), '/api/v1/scheduled-payments');
  69  |     await openHistory(page);
  70  |     await expect(
  71  |       page.getByRole('listitem').filter({ hasText: 'Internet bill' }).first(),
  72  |     ).toBeVisible();
  73  |     await expect(
  74  |       page.getByRole('listitem').filter({ hasText: 'Internet bill' }).first(),
  75  |     ).toContainText(addDays(friday, -1));
  76  | 
  77  |     // A one-off rule to mark paid at the end.
  78  |     await openManage(page);
  79  |     await page.getByLabel('Name').fill('Rent');
  80  |     await page.getByLabel('Direction').selectOption('expense');
  81  |     await page.getByLabel('Amount', { exact: true }).fill('400');
  82  |     await page.getByLabel('Account').selectOption({ label: 'Bank JOD (JOD)' });
  83  |     await page.getByLabel('Repeats').selectOption('once');
  84  |     await page.getByLabel('First due date').fill(addDays(today(), 3));
  85  |     await page.getByRole('button', { name: 'Add', exact: true }).click();
  86  |     await expect(page.getByRole('listitem').filter({ hasText: 'Rent' }).first()).toBeVisible();
  87  | 
  88  |     // A manual transaction the import will flag as a duplicate.
  89  |     await page.goto('/transactions');
  90  |     await openManage(page);
  91  |     const txForm = page.locator('form', { has: page.locator('input[name="amount"]') });
  92  |     await txForm.getByLabel('Account').selectOption({ label: 'Bank JOD (JOD)' });
  93  |     await txForm.getByLabel('Type').selectOption('out');
  94  |     await txForm.getByLabel('Amount').fill('15');
  95  |     await txForm.getByLabel('Date').fill(today());
  96  |     await txForm.getByLabel('Description').fill('Groceries');
  97  |     await clickAndWaitPost(page, txForm.getByRole('button', { name: 'Add transaction' }), '/api/v1/transactions');
  98  |     await openHistory(page);
  99  |     await expect(page.getByRole('listitem').filter({ hasText: 'Groceries' })).toBeVisible();
  100 | 
  101 |     // Import profile.
  102 |     await page.goto('/import');
  103 |     const profileForm = page.locator('form', { has: page.locator('input[name="dateColumn"]') });
  104 |     await profileForm.getByLabel('Profile name').fill('Test Bank CSV');
  105 |     await profileForm.getByLabel('Date column (header name)').fill('date');
  106 |     await profileForm.getByLabel('Date format').selectOption('YYYY-MM-DD');
  107 |     await profileForm.getByLabel('Description column').fill('desc');
  108 |     await profileForm.getByLabel('Amount column (one signed column)').fill('amount');
  109 |     await profileForm.getByLabel('Positive amount means').selectOption('signed');
  110 |     await profileForm.getByLabel('Decimal separator').selectOption('.');
  111 |     await profileForm.getByLabel('Thousands separator').selectOption(',');
  112 |     await profileForm.getByRole('button', { name: 'Save profile' }).click();
  113 |     await expect(page.locator('select[name="profileId"]')).toContainText('Test Bank CSV');
  114 | 
  115 |     // Statement: a duplicate of Groceries, and the Internet bill payment that should auto-match.
  116 |     const due = addDays(friday, -1);
  117 |     const csv = [
  118 |       'date,desc,amount',
  119 |       `${today()},Groceries,-15.000`,
  120 |       `${today()},Groceries,-15.000`,
  121 |       `${due},Internet bill,-30.000`,
  122 |     ].join('\n');
  123 |     const uploadForm = page.locator('form', { has: page.locator('input[name="file"]') });
  124 |     await uploadForm
  125 |       .locator('select[name="profileId"]')
  126 |       .selectOption({ label: 'Test Bank CSV (csv)' });
  127 |     await uploadForm.locator('select[name="accountId"]').selectOption({ label: 'Bank JOD (JOD)' });
  128 |     await uploadForm
  129 |       .locator('input[name="file"]')
  130 |       .setInputFiles({ name: 'statement.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  131 |     await uploadForm.getByRole('button', { name: 'Preview' }).click();
  132 | 
  133 |     // Preview flags the duplicate.
  134 |     await expect(page.getByText(/2 will import, 1 duplicates skipped/)).toBeVisible();
  135 | 
  136 |     // Commit; auto-match links the bill and asks for review.
  137 |     await page.getByRole('button', { name: 'Import 2 transactions' }).click();
  138 |     await expect(
  139 |       page.getByText('Imported 2 transactions. 1 matched a scheduled payment and need review.'),
  140 |     ).toBeVisible();
  141 | 
  142 |     // Needs review: confirm the auto-match.
  143 |     await page.goto('/scheduled');
  144 |     const reviewRow = page.getByRole('listitem').filter({ hasText: 'Internet bill' }).first();
  145 |     await expect(reviewRow).toBeVisible();
  146 |     await reviewRow.getByRole('button', { name: 'Confirm' }).click();
  147 |     await expect(page.getByText(/Needs review \([1-9]/)).toBeHidden();
  148 | 
```