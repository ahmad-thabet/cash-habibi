# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: 50-settings-reports.spec.ts >> settings, transfers and reports >> providers locked off by the server show as disabled with the hint
- Location: tests/50-settings-reports.spec.ts:23:3

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByText('(disabled by the server)').first()
Expected: visible
Timeout: 10000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByText('(disabled by the server)').first() with timeout 10000ms
  - waiting for getByText('(disabled by the server)').first()

```

```yaml
- complementary:
  - link "ledger":
    - /url: /
  - navigation:
    - link "لوحة التحكم":
      - /url: /
    - link "الحسابات":
      - /url: /accounts
    - link "المعاملات":
      - /url: /transactions
    - link "المجدولة":
      - /url: /scheduled
    - link "الاستثمارات":
      - /url: /investments
    - link "التقارير":
      - /url: /reports
    - link "الأشخاص":
      - /url: /people
    - link "الإعدادات":
      - /url: /settings
    - link "الاستيراد":
      - /url: /import
  - text: O
  - paragraph: owner@example.com
  - paragraph: المالك
  - button "تسجيل الخروج"
- banner:
  - search:
    - textbox "ابحث في المعاملات…"
  - button "التبديل بين المظهر الفاتح والداكن" [pressed]
  - text: متزامن
  - link "الإشعارات":
    - /url: /scheduled
- main:
  - heading "الإعدادات" [level=1]
  - text: اللغة
  - combobox "اللغة":
    - option "English"
    - option "العربية" [selected]
  - paragraph: تُحفظ في ملفك وتسري عند كل تسجيل دخول.
  - heading "مظاهر الصفحات" [level=2]
  - paragraph: تجاوز المظهر العام لكل صفحة. يُحفظ في هذا المتصفح فقط.
  - list:
    - listitem:
      - text: لوحة التحكم
      - combobox "مظهر لوحة التحكم":
        - option "اتباع العام" [selected]
        - option "فاتح"
        - option "داكن"
    - listitem:
      - text: الحسابات
      - combobox "مظهر الحسابات":
        - option "اتباع العام" [selected]
        - option "فاتح"
        - option "داكن"
    - listitem:
      - text: المعاملات
      - combobox "مظهر المعاملات":
        - option "اتباع العام" [selected]
        - option "فاتح"
        - option "داكن"
    - listitem:
      - text: الاستثمارات
      - combobox "مظهر الاستثمارات":
        - option "اتباع العام" [selected]
        - option "فاتح"
        - option "داكن"
    - listitem:
      - text: المجدولة
      - combobox "مظهر المجدولة":
        - option "اتباع العام" [selected]
        - option "فاتح"
        - option "داكن"
    - listitem:
      - text: الاستيراد
      - combobox "مظهر الاستيراد":
        - option "اتباع العام" [selected]
        - option "فاتح"
        - option "داكن"
    - listitem:
      - text: التقارير
      - combobox "مظهر التقارير":
        - option "اتباع العام" [selected]
        - option "فاتح"
        - option "داكن"
    - listitem:
      - text: الأشخاص
      - combobox "مظهر الأشخاص":
        - option "اتباع العام" [selected]
        - option "فاتح"
        - option "داكن"
    - listitem:
      - text: الإعدادات
      - combobox "مظهر الإعدادات":
        - option "اتباع العام" [selected]
        - option "فاتح"
        - option "داكن"
  - heading "الفئات" [level=2]
  - list:
    - listitem:
      - text: Bank feesمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Businessدخل
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Salary"
        - option "Investment income"
        - option "Gifts received"
        - option "Other income"
      - button "دمج" [disabled]
    - listitem:
      - text: Coffeeمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
      - button "دمج" [disabled]
    - listitem:
      - text: Diningمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Educationمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Familyمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Gifts and charityمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Gifts receivedدخل
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Salary"
        - option "Business"
        - option "Investment income"
        - option "Other income"
      - button "دمج" [disabled]
    - listitem:
      - text: Groceriesمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Healthمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Housingمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Insuranceمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Investment incomeدخل
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Salary"
        - option "Business"
        - option "Gifts received"
        - option "Other income"
      - button "دمج" [disabled]
    - listitem:
      - text: Otherمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Other incomeدخل
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Salary"
        - option "Business"
        - option "Investment income"
        - option "Gifts received"
      - button "دمج" [disabled]
    - listitem:
      - text: Salaryدخل
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Business"
        - option "Investment income"
        - option "Gifts received"
        - option "Other income"
      - button "دمج" [disabled]
    - listitem:
      - text: Shoppingمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Subscriptionsمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Taxesمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Transportمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Travelمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Utilities"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
    - listitem:
      - text: Utilitiesمصروف
      - button "إعادة تسمية"
      - combobox "ادمج في":
        - option "ادمج في" [selected]
        - option "Housing"
        - option "Groceries"
        - option "Dining"
        - option "Transport"
        - option "Health"
        - option "Education"
        - option "Family"
        - option "Shopping"
        - option "Subscriptions"
        - option "Travel"
        - option "Insurance"
        - option "Taxes"
        - option "Bank fees"
        - option "Gifts and charity"
        - option "Other"
        - option "Coffee"
      - button "دمج" [disabled]
  - heading "تسجيل الدخول بخطوتين" [level=2]
  - button "إعداد التحقق بخطوتين"
  - heading "التذكيرات" [level=2]
  - paragraph: ترسل المدفوعات المجدولة تذكيرًا إلى كل قناة نشطة قبل موعدها وفي يوم الاستحقاق. يتطلب البريد ضبط SMTP_URL على الخادم.
  - list
  - combobox:
    - option "ntfy" [selected]
    - option "Webhook"
    - option "البريد الإلكتروني"
  - textbox "الخادم، مثل https://ntfy.sh"
  - textbox "الموضوع"
  - textbox "الرمز (اختياري)"
  - button "إضافة قناة"
  - heading "مزوّدو البيانات" [level=2]
  - paragraph: أوقف أي خدمة خارجية لا تريد أن يتصل بها الخادم. يمكن دائمًا إدخال الأسعار وأسعار الصرف يدويًا.
  - 'checkbox "أسعار الصرف: Frankfurter (البنك المركزي الأوروبي) (معطّل من الخادم)" [disabled]'
  - text: "أسعار الصرف: Frankfurter (البنك المركزي الأوروبي) (معطّل من الخادم)"
  - 'checkbox "أسعار الصرف: open.er-api.com (معطّل من الخادم)" [disabled]'
  - text: "أسعار الصرف: open.er-api.com (معطّل من الخادم)"
  - 'checkbox "الأسعار: Yahoo Finance (معطّل من الخادم)" [disabled]'
  - text: "الأسعار: Yahoo Finance (معطّل من الخادم)"
  - 'checkbox "الأسعار: CoinGecko (معطّل من الخادم)" [disabled]'
  - text: "الأسعار: CoinGecko (معطّل من الخادم)"
  - button "تحديث أسعار الصرف الآن"
```

# Test source

```ts
  1   | import { expect, test } from '@playwright/test';
  2   | import { addAccount, apiWrite, login, today, clickAndWaitPost, openHistory, openManage } from './helpers';
  3   | 
  4   | // Settings (language/RTL, providers) and the transfer + reports flows.
  5   | test.describe('settings, transfers and reports', () => {
  6   |   test.beforeEach(async ({ page }) => {
  7   |     await login(page);
  8   |   });
  9   | 
  10  |   test('switching to Arabic mirrors the layout and back', async ({ page }) => {
  11  |     await page.goto('/settings');
  12  |     // The settings page also has a segmented "Interface language" control whose
  13  |     // aria-label contains "Language", so target the <select> by role explicitly.
  14  |     await page.getByRole('combobox', { name: 'Language' }).selectOption('ar');
  15  |     await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  16  |     const arSelect = page.getByRole('combobox', { name: 'اللغة' });
  17  |     await expect(arSelect).toBeVisible();
  18  |     await arSelect.selectOption('en');
  19  |     await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  20  |     await expect(page.getByRole('combobox', { name: 'Language' })).toBeVisible();
  21  |   });
  22  | 
  23  |   test('providers locked off by the server show as disabled with the hint', async ({ page }) => {
  24  |     // The e2e server runs with every provider env flag off (hermetic tests), so all four
  25  |     // checkboxes must render unchecked, disabled and labelled with the server-lock hint.
  26  |     await page.goto('/settings');
  27  |     for (const name of [/Frankfurter/, /open\.er-api\.com/, /Yahoo Finance/, /CoinGecko/]) {
  28  |       const box = page.getByRole('checkbox', { name });
  29  |       await expect(box).toBeDisabled();
  30  |       await expect(box).not.toBeChecked();
  31  |     }
> 32  |     await expect(page.getByText('(disabled by the server)').first()).toBeVisible();
      |                                                                      ^ Error: expect(locator).toBeVisible() failed
  33  |   });
  34  | 
  35  |   test('transfer with a fee credits the received amount and charges the fee on top', async ({
  36  |     page,
  37  |   }) => {
  38  |     await addAccount(page, 'Move From', 'checking', 'JOD', '500', today());
  39  |     await addAccount(page, 'Move To', 'savings', 'JOD', '0', today());
  40  | 
  41  |     await page.goto('/transactions');
  42  |     await openManage(page);
  43  |     const form = page.locator('form', { has: page.getByRole('button', { name: 'Add transfer' }) });
  44  |     await form.getByLabel('From account').selectOption({ label: 'Move From (JOD)' });
  45  |     await form.getByLabel('To account').selectOption({ label: 'Move To (JOD)' });
  46  |     await form.getByLabel('Amount sent').fill('100');
  47  |     await form.getByLabel('Amount received').fill('100');
  48  |     await form.getByLabel('Fee (optional)').fill('1');
  49  |     await form.getByLabel('Date').fill(today());
  50  |     await form.getByLabel('Description').fill('Move test');
  51  |     await clickAndWaitPost(page, form.getByRole('button', { name: 'Add transfer' }), '/api/v1/transfers');
  52  |     await openHistory(page);
  53  |     await expect(page.getByRole('listitem').filter({ hasText: 'Move test' }).first()).toBeVisible();
  54  | 
  55  |     await page.goto('/accounts');
  56  |     // Source: 500 - 100 - 1 fee = 399. Destination: 0 + 100 = 100 (fee does not reduce it).
  57  |     await expect(page.getByRole('listitem').filter({ hasText: 'Move From' })).toContainText(
  58  |       '399.000',
  59  |     );
  60  |     await expect(page.getByRole('listitem').filter({ hasText: 'Move To' })).toContainText(
  61  |       '100.000',
  62  |     );
  63  | 
  64  |     await page.goto('/reports');
  65  |     await expect(page.getByText('Net worth', { exact: false }).first()).toBeVisible();
  66  |   });
  67  |   test('reports: spending-by-month grid with drill-down and CSV link', async ({ page }) => {
  68  |     await addAccount(page, 'Grid Bank', 'checking', 'JOD', '0', today());
  69  |     const cats = (await page.request.get('/api/v1/categories').then((r) => r.json())) as {
  70  |       id: string;
  71  |       name: string;
  72  |     }[];
  73  |     const groceries = cats.find((c) => c.name === 'Groceries')!;
  74  |     const accs = (await page.request.get('/api/v1/accounts').then((r) => r.json())) as {
  75  |       id: string;
  76  |       name: string;
  77  |     }[];
  78  |     const acc = accs.find((a) => a.name === 'Grid Bank')!;
  79  |     await apiWrite(page, 'POST', '/transactions', {
  80  |       accountId: acc.id,
  81  |       amount: '-7500',
  82  |       postedDate: today(),
  83  |       categoryId: groceries.id,
  84  |       description: 'Grid shop',
  85  |     });
  86  | 
  87  |     await page.goto('/reports');
  88  |     await expect(page.getByRole('heading', { name: 'Spending by month' })).toBeVisible();
  89  |     await expect(page.getByRole('link', { name: 'Download CSV' })).toHaveAttribute(
  90  |       'href',
  91  |       /spending-matrix\.csv/,
  92  |     );
  93  |     const cell = page.getByRole('button', { name: '7.500' });
  94  |     await expect(cell).toBeVisible();
  95  |     await cell.click();
  96  |     // The builder's filter dropdowns also contain the account name as hidden options; assert on the drill row itself.
  97  |     const line = page.getByRole('listitem').filter({ hasText: 'Grid shop' });
  98  |     await expect(line).toBeVisible();
  99  |     await expect(line).toContainText('Grid Bank');
  100 |   });
  101 | });
  102 | 
```