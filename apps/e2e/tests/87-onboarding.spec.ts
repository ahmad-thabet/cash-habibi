import { expect, test } from '@playwright/test';
import { apiWrite, login } from './helpers';

// First-run guide journey (#391): an invited brand-new user sees the guide, finishes it with a
// first account and demo data, the demo data is clearly labelled, and one action removes it
// without residue (the real account stays, every demo row goes).

test('first-run guide, labelled demo data, one-action removal (#391)', async ({
  page,
  browser,
}) => {
  await login(page); // shared admin creates the invite
  const email = `pw-onb-${Date.now().toString(36)}@example.test`;
  const invite = (await apiWrite(page, 'POST', '/users/invites', { email })) as { token: string };

  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  try {
    await p.goto(`/invite/${invite.token}`);
    await p.getByLabel(/^Password/).fill('correct horse battery');
    await p.getByRole('button', { name: 'Create my account' }).click();
    await expect(p).toHaveURL(/\/$/);

    // The guide opens only for the new, account-less user.
    await expect(p.getByText('Welcome! A 30-second setup')).toBeVisible();
    await p.getByPlaceholder('e.g. Cash').fill('PW Wallet');
    await p.getByRole('checkbox', { name: /demo data/ }).check();
    await p.getByRole('button', { name: 'Get started' }).click();
    await expect(p.getByText('Welcome! A 30-second setup')).toBeHidden();

    // Demo data is clearly labelled next to the real account.
    await p.goto('/accounts');
    await expect(p.getByText('PW Wallet')).toBeVisible();
    await expect(p.getByText('Demo account')).toBeVisible();
    await expect(p.getByText('Demo', { exact: true }).first()).toBeVisible();

    // One action removes all of it, leaving the real account.
    await p.getByRole('button', { name: 'Remove demo data' }).click();
    await expect(p.getByText('Demo account')).toBeHidden();
    await expect(p.getByText('PW Wallet')).toBeVisible();

    // And the guide never comes back for this user.
    await p.goto('/');
    await expect(p.getByText('Welcome! A 30-second setup')).toBeHidden();
  } finally {
    await ctx.close();
  }
});
