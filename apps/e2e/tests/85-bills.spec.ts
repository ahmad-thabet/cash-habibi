import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { apiWrite, login, today } from './helpers';

// Split-the-bill journey (#337): 240 ILS dinner for you + three friends, equal split;
// balances in the people ledger, a repayment, an edit, a delete; plus a mobile and an
// Arabic/RTL pass and an axe check on the People page.

async function addPerson(page: Page, name: string) {
  await apiWrite(page, 'POST', '/people', { name, notes: null });
}

test.describe('split the bill (#337)', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('create, balances, repayment, edit and delete', async ({ page }) => {
    const ts = Date.now().toString(36);
    const names = [`PW A ${ts}`, `PW B ${ts}`, `PW C ${ts}`];
    for (const n of names) await addPerson(page, n);
    const [nameA, nameB] = names as [string, string, string];

    await page.goto('/people');
    await page.getByRole('button', { name: 'Split a bill' }).click();
    await page.getByLabel('Title').fill(`Dinner ${ts}`);
    await page.getByLabel('Total').fill('240');
    await page.getByLabel('Currency').selectOption('ILS');
    await page.getByLabel('Date').fill(today());
    for (const n of names) await page.getByLabel(n).check();
    await page.getByRole('button', { name: 'Create bill' }).click();

    // Bills tab: the bill and its four 60.00 shares.
    await page.getByRole('tab', { name: 'Bills' }).click();
    const row = page.locator('li', { hasText: `Dinner ${ts}` });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: new RegExp(`^Dinner ${ts}`) }).click();
    await expect(row.getByText('You')).toBeVisible();
    await expect(row.getByText('60.00 ILS')).toHaveCount(4);

    // People ledger: each friend owes 60.00, entry links back to the bill.
    await page.getByRole('tab', { name: 'People' }).click();
    const panelA = page.locator('li', { hasText: nameA });
    await panelA.getByRole('button', { name: new RegExp(`^${nameA}`) }).click();
    await expect(panelA.getByText('owes you 60.00 ILS')).toBeVisible();
    await expect(panelA.getByText(`From bill: Dinner ${ts}`)).toBeVisible();

    // Repayment shortcut from the bill detail settles that person.
    await page.getByRole('tab', { name: 'Bills' }).click();
    await row.getByRole('button', { name: new RegExp(`^Dinner ${ts}`) }).click();
    await row.locator('li', { hasText: nameA }).getByRole('button', { name: 'Record repayment' }).click();
    await page.getByRole('tab', { name: 'People' }).click();
    await expect(panelA.getByText('settled up')).toBeVisible();

    // Edit the total to 300: shares recompute to 75.00 each.
    await page.getByRole('tab', { name: 'Bills' }).click();
    await row.getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Total').fill('300');
    await page.getByRole('button', { name: 'Create bill' }).click();
    await row.getByRole('button', { name: new RegExp(`^Dinner ${ts}`) }).click();
    await expect(row.getByText('75.00 ILS')).toHaveCount(4);
    await page.getByRole('tab', { name: 'People' }).click();
    // A repaid 60, so they still owe 15; B and C owe 75.
    await expect(panelA.getByText('owes you 15.00 ILS')).toBeVisible();
    const panelB = page.locator('li', { hasText: nameB });
    await expect(panelB.getByText('owes you 75.00 ILS')).toBeVisible();

    // Delete the bill: entries are removed, the repayment stays (A overpaid).
    page.once('dialog', (d) => void d.accept());
    await page.getByRole('tab', { name: 'Bills' }).click();
    await row.getByRole('button', { name: 'Delete' }).click();
    await expect(row).toHaveCount(0);
    await page.getByRole('tab', { name: 'People' }).click();
    await expect(panelA.getByText('you owe 60.00 ILS')).toBeVisible();
    await expect(panelB.getByText('settled up')).toBeVisible();

    // Clean up the three people.
    for (const n of names) {
      const p = page.locator('li', { hasText: n });
      page.once('dialog', (d) => void d.accept());
      await p.getByRole('button', { name: 'Delete' }).first().click();
      await expect(page.locator('li', { hasText: n })).toHaveCount(0);
    }
  });

  test('works on a phone and in Arabic, axe-clean', async ({ page }) => {
    const ts = Date.now().toString(36);
    const name = `PW M ${ts}`;
    await addPerson(page, name);

    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/people');
    await page.getByRole('button', { name: 'Split a bill' }).click();
    await page.getByLabel('Title').fill(`Taxi ${ts}`);
    await page.getByLabel('Total').fill('90');
    await page.getByLabel('Currency').selectOption('ILS');
    await page.getByLabel('Date').fill(today());
    await page.getByLabel(name).check();
    await page.getByRole('button', { name: 'Create bill' }).click();
    await page.getByRole('tab', { name: 'Bills' }).click();
    await expect(page.locator('li', { hasText: `Taxi ${ts}` })).toBeVisible();

    // Arabic/RTL smoke: switch language in Settings; the page flips direction and labels translate.
    await page.goto('/settings');
    const saved = page.waitForResponse(
      (r) => r.url().includes('/api/v1/me') && r.request().method() === 'PATCH' && r.ok(),
    );
    await page.getByRole('combobox', { name: 'Language' }).selectOption('ar');
    await saved;
    await page.goto('/people');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('button', { name: 'قسّم فاتورة' })).toBeVisible();
    await page.getByRole('tab', { name: 'فواتير' }).click();
    await expect(page.locator('li', { hasText: `Taxi ${ts}` })).toBeVisible();

    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const bad = r.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id} (${v.impact}) x${v.nodes.length}`);
    expect(bad).toEqual([]);

    // Restore English for the rest of the suite (same convention as 56-language-theme).
    await page.goto('/settings');
    const restored = page.waitForResponse(
      (r) => r.url().includes('/api/v1/me') && r.request().method() === 'PATCH' && r.ok(),
    );
    await page.getByRole('combobox', { name: 'اللغة' }).selectOption('en');
    await restored;
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  });
});
