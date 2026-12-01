import { expect, test } from './fixtures';

// #139 journey: accounts in three currencies, a cross-currency transfer with a fee, a missing-rate warning that is
// never a guessed 1.0, and the admin's manual rate that clears it. Exact minor units, checked through the API.
test.describe('accounts and FX journey', () => {
  test('three currencies, transfer with fee, missing rate and manual override @smoke', async ({
    user,
    app,
    server,
  }) => {
    const mk = (name: string, currency: string, openingBalance: string) =>
      user.api.post('/accounts', {
        name,
        type: 'checking',
        currency,
        openingBalance,
        openingDate: '2026-01-01',
      });
    const jod = await mk('Journey JOD', 'JOD', '1000000');
    const usd = await mk('Journey USD', 'USD', '500000');
    const ils = await mk('Journey ILS', 'ILS', '20000');

    // Cross-currency transfer: 100.000 JOD out, 141.00 USD in, fee 1.500 JOD.
    const t = await user.api.post('/transfers', {
      fromAccountId: jod.id,
      toAccountId: usd.id,
      postedDate: '2026-02-01',
      outAmount: '100000',
      inAmount: '14100',
      fxRate: '1.41',
      feeAmount: '1500',
    });
    expect(t.legs).toHaveLength(3);
    const bal = async (id: string) =>
      (await user.api.get(`/accounts/${id}/balance`)).balance as string;
    expect(await bal(jod.id)).toBe(String(1_000_000 - 100_000 - 1_500));
    expect(await bal(usd.id)).toBe(String(500_000 + 14_100));
    expect(await bal(ils.id)).toBe('20000');

    // A wrong received amount is refused and changes nothing.
    const bad = await user.api.raw('POST', '/transfers', {
      fromAccountId: jod.id,
      toAccountId: usd.id,
      postedDate: '2026-02-02',
      outAmount: '100000',
      inAmount: '99999',
      fxRate: '1.41',
    });
    expect(bad.status).toBe(422);
    expect(await bal(jod.id)).toBe(String(1_000_000 - 100_000 - 1_500));

    // No ILS rate yet: the dashboard names the currency and does not convert it at 1.0.
    const before = await user.api.get('/dashboard');
    expect(before.missingRates).toContain('ILS');
    await app.goto('/');
    await expect(app.getByTestId('net-worth')).toBeVisible();

    // The admin sets a manual rate (the table is shared); the warning clears.
    await server.admin.api.put('/fx/rates', { currency: 'ILS', date: '2026-01-01', perUsd: '3.6' });
    const after = await user.api.get('/dashboard');
    expect(after.missingRates).not.toContain('ILS');
  });
});
