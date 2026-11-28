import { expect, test } from '@playwright/test';
import { apiWrite, login } from './helpers';

// Scheduled repayment tied to a person: settling the occurrence posts to their ledger.
test.describe('scheduled repayments to a person', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('paying a tied occurrence records a repayment entry', async ({ page }) => {
    const tag = Date.now().toString(36);
    const accName = `PW Repay Acc ${tag}`;
    const personName = `PW Repay Person ${tag}`;
    const ruleName = `PW Repay Rule ${tag}`;

    const acc = (await apiWrite(page, 'POST', '/accounts', {
      name: accName,
      type: 'checking',
      currency: 'ILS',
      openingBalance: '0',
      openingDate: '2026-01-01',
    })) as { id: string };
    const person = (await apiWrite(page, 'POST', '/people', { name: personName })) as {
      id: string;
    };
    await apiWrite(page, 'POST', `/people/${person.id}/entries`, {
      kind: 'borrow',
      amount: '10000',
      currency: 'ILS',
      date: '2026-01-05',
    });

    // Create the repayment rule through the UI, tied to the person.
    await page.goto('/scheduled');
    const form = page.locator('form', {
      has: page.getByRole('button', { name: 'Add', exact: true }),
    });
    await form.getByLabel('Name').fill(ruleName);
    await form.getByLabel('Direction').selectOption('expense');
    await form.getByRole('textbox', { name: 'Amount', exact: true }).fill('100');
    await form.getByLabel('Account').selectOption({ label: `${accName} (ILS)` });
    await form
      .getByLabel('Repayment schedule with a person (optional)')
      .selectOption({ label: personName });
    await form.getByRole('button', { name: 'Add', exact: true }).click();

    const ruleRow = page.locator('li', { hasText: ruleName });
    await expect(ruleRow.getByText(personName)).toBeVisible();

    // Settle today's occurrence: a repay_sent entry lands on the person's ledger.
    const occRow = page.locator('li', { hasText: ruleName }).filter({ hasText: '100.00' }).first();
    const paid = page.waitForResponse(
      (r) => r.url().includes('/api/v1/occurrences/') && r.url().endsWith('/pay') && r.ok(),
    );
    await occRow.getByRole('button', { name: 'Mark paid' }).click();
    await paid;

    await page.goto('/people');
    const panel = page.locator('li', { hasText: personName });
    await expect(panel.getByText('settled up ILS')).toBeVisible();
    await panel.getByRole('button', { name: new RegExp(`^${personName}`) }).click();
    await expect(panel.locator('li', { hasText: 'You repaid' })).toHaveCount(1);
    await expect(panel.locator('li', { hasText: '100.00 ILS' }).first()).toBeVisible();

    // The payoff projection shows while a balance remains: borrow again and look.
    await apiWrite(page, 'POST', `/people/${person.id}/entries`, {
      kind: 'borrow',
      amount: '20000',
      currency: 'ILS',
      date: '2026-01-06',
    });
    await page.reload();
    const panel2 = page.locator('li', { hasText: personName });
    await panel2.getByRole('button', { name: new RegExp(`^${personName}`) }).click();
    await expect(panel2.getByText(/On track to settle the ILS balance by/)).toBeVisible();
  });
});
