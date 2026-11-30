import { expect, test } from './fixtures';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Amman' });

// #139 journey: a scheduled payment generates its occurrence, a matching transaction auto-matches it, a second one
// is paid by hand, and paying twice is refused. Reminder delivery is covered with a fake clock in m7.test.ts (the
// clock cannot be moved from the browser side).
test.describe('scheduled payments journey', () => {
  test('occurrence, auto-match, manual pay, and a refused double pay', async ({ user, app }) => {
    const acc = await user.api.post('/accounts', {
      name: 'Journey rent account',
      type: 'checking',
      currency: 'USD',
      openingBalance: '100000',
      openingDate: '2026-01-01',
    });
    const bal = async () => (await user.api.get(`/accounts/${acc.id}/balance`)).balance as string;
    const rule = (name: string, autoMatch: boolean) =>
      user.api.post('/scheduled-payments', {
        name,
        direction: 'expense',
        amount: '25000',
        currency: 'USD',
        frequency: 'once',
        startDate: today(),
        accountId: acc.id,
        autoMatch,
      });

    // Auto-match: a transaction of the same amount and date settles the occurrence.
    const auto = await rule('Journey rent', true);
    const pending = await user.api.get(`/occurrences?scheduledPaymentId=${auto.id}&status=pending`);
    expect(pending).toHaveLength(1);
    await user.api.post('/transactions', {
      accountId: acc.id,
      postedDate: today(),
      amount: '-25000',
      description: 'Journey rent',
    });
    const matched = await user.api.get(`/occurrences?scheduledPaymentId=${auto.id}`);
    expect(matched[0].status).toBe('paid');
    expect(matched[0].transactionId).toBeTruthy();
    expect(await bal()).toBe('75000');

    // Manual pay: creates exactly one transaction; a second pay is refused.
    const manual = await rule('Journey internet', false);
    const occ = (
      await user.api.get(`/occurrences?scheduledPaymentId=${manual.id}&status=pending`)
    )[0];
    const paid = await user.api.post(`/occurrences/${occ.id}/pay`, {});
    expect(paid.transactionId).toBeTruthy();
    expect(await bal()).toBe('50000');
    const again = await user.api.raw('POST', `/occurrences/${occ.id}/pay`, {});
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(again.status).toBeLessThan(500);
    expect(await bal()).toBe('50000');

    await app.goto('/scheduled');
    await expect(app.getByText('Journey rent').first()).toBeVisible();
  });
});
