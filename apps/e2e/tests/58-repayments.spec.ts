import { expect, test } from '@playwright/test';
import { apiWrite, clickAndWaitPost, login, openHistory, openManage, today } from './helpers';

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

    await apiWrite(page, 'POST', '/accounts', {
      name: accName,
      type: 'checking',
      currency: 'ILS',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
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
    await openManage(page);
    const form = page.locator('form', {
      has: page.getByRole('button', { name: 'Add', exact: true }),
    });
    await form.getByLabel('Name').fill(ruleName);
    await form.getByLabel('Direction').selectOption('expense');
    await form.getByRole('textbox', { name: 'Amount', exact: true }).fill('100');
    await form.getByLabel('Account').selectOption({ label: `${accName} (ILS)` });
    await form.getByRole('tab', { name: 'Advanced' }).click();
    await form
      .getByLabel('Repayment schedule with a person (optional)')
      .selectOption({ label: personName });
    await clickAndWaitPost(page, form.getByRole('button', { name: 'Add', exact: true }), '/api/v1/scheduled-payments');

    const ruleRow = page.locator('li', { hasText: ruleName });
    await expect(ruleRow.getByText(personName)).toBeVisible();

    // Settle today's occurrence: a repay_sent entry lands on the person's ledger.
    await openHistory(page);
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

  test('unlinking a paid occurrence removes the repay entry; a rule with paid history cannot be deleted', async ({
    page,
  }) => {
    const tag = Date.now().toString(36);
    const accName = `PW Undo Acc ${tag}`;
    const personName = `PW Undo Person ${tag}`;

    await apiWrite(page, 'POST', '/accounts', {
      name: accName,
      type: 'checking',
      currency: 'ILS',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const person = (await apiWrite(page, 'POST', '/people', { name: personName })) as {
      id: string;
    };
    await apiWrite(page, 'POST', `/people/${person.id}/entries`, {
      kind: 'borrow',
      amount: '10000',
      currency: 'ILS',
      date: '2026-01-05',
    });
    const rule = (await apiWrite(page, 'POST', '/scheduled-payments', {
      name: `PW Undo Rule ${tag}`,
      direction: 'expense',
      amount: '10000',
      currency: 'ILS',
      frequency: 'monthly',
      startDate: today(),
      accountId: (
        (await page.request.get('/api/v1/accounts').then((r) => r.json())) as {
          id: string;
          name: string;
        }[]
      ).find((a) => a.name === accName)!.id,
      counterpartyId: person.id,
    })) as { id: string };

    // Pay today's occurrence: the repay entry lands on the person's ledger.
    await page.goto('/scheduled');
    const occRow = page
      .locator('li', { hasText: `PW Undo Rule ${tag}` })
      .filter({ hasText: '100.00' })
      .first();
    const paid = page.waitForResponse(
      (r) => r.url().includes('/api/v1/occurrences/') && r.url().endsWith('/pay'),
    );
    await occRow.getByRole('button', { name: 'Mark paid' }).click();
    expect((await paid).status()).toBeLessThan(300);

    await page.goto('/people');
    const panel = page.locator('li', { hasText: personName });
    await expect(panel.getByText('settled up ILS')).toBeVisible();
    await panel.getByRole('button', { name: new RegExp(`^${personName}`) }).click();
    await expect(panel.locator('li', { hasText: 'You repaid' })).toHaveCount(1);

    // A rule with paid occurrences cannot be deleted: the API refuses and history stays.
    const csrf = (await (await page.request.get('/api/v1/auth/csrf')).json()) as {
      csrfToken: string;
    };
    const del = await page.request.fetch(`/api/v1/scheduled-payments/${rule.id}`, {
      method: 'DELETE',
      headers: { 'x-csrf-token': csrf.csrfToken },
    });
    expect(del.status()).toBe(409);
    await page.reload();
    const panelAfter = page.locator('li', { hasText: personName });
    await expect(panelAfter.getByText('settled up ILS')).toBeVisible();
    await panelAfter.getByRole('button', { name: new RegExp(`^${personName}`) }).click();
    await expect(panelAfter.locator('li', { hasText: 'You repaid' })).toHaveCount(1);

    // Unlinking the occurrence removes the repay entry and restores the open balance.
    // (The UI only offers Undo on needs-review rows, so unlink goes through the API.)
    const history = (await page.request
      .get(`/api/v1/scheduled-payments/${rule.id}/history`)
      .then((r) => r.json())) as { id: string; status: string }[];
    const paidOcc = history.find((o) => o.status === 'paid')!;
    const unlink = await page.request.fetch(`/api/v1/occurrences/${paidOcc.id}/unlink`, {
      method: 'POST',
      headers: { 'x-csrf-token': csrf.csrfToken },
      data: {},
    });
    expect(unlink.status()).toBeLessThan(300);

    await page.goto('/people');
    const panel2 = page.locator('li', { hasText: personName });
    await expect(panel2.getByText(/you owe 100.00 ILS/)).toBeVisible();
    await panel2.getByRole('button', { name: new RegExp(`^${personName}`) }).click();
    await expect(panel2.locator('li', { hasText: 'You repaid' })).toHaveCount(0);
    await expect(panel2.getByText(/you owe 100.00 ILS/)).toBeVisible();

    // With no paid occurrences left, the rule deletes cleanly.
    const del2 = await page.request.fetch(`/api/v1/scheduled-payments/${rule.id}`, {
      method: 'DELETE',
      headers: { 'x-csrf-token': csrf.csrfToken },
    });
    expect(del2.status()).toBe(204);
  });
});
