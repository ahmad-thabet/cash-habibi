import { expect, test } from './fixtures';

// #486 journey: add a transaction in a foreign currency; the day rate prefills, stays editable, and
// the converted account amount posts with the foreign pair stored.
test.describe('foreign currency add (#486)', () => {
  test('foreign amount with the day rate converts and posts @smoke', async ({
    user,
    server,
    app,
  }) => {
    const acc = await user.api.post('/accounts', {
      name: 'F486 checking',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    await server.admin.api.put('/fx/rates', {
      currency: 'EUR',
      date: '2026-02-10',
      perUsd: '0.8',
    });

    app.on('console', (m) => m.text().includes('RATE_ONCHANGE') && console.log('[page]', m.text()));
    await app.goto('/transactions');
    await app.getByRole('tab', { name: 'Manage' }).click();
    await app.getByLabel('Foreign currency (optional)').selectOption('EUR');
    await app.getByLabel('Date', { exact: true }).first().fill('2026-02-10');
    // the day rate prefills once fetched
    const rate = app.getByLabel(/Exchange rate for this day/);
    await expect(rate).toHaveValue('1.2500000000');
    await app.getByLabel('Amount in the foreign currency').fill('100');
    await expect(app.getByTestId('converted-preview')).toContainText('125.00 USD');
    // the user can override the day rate in the same tab; the edited value is what posts
    await rate.fill('1.3');
    await expect(rate).toHaveValue('1.3');
    await app.getByRole('button', { name: 'Add transaction' }).click();
    await expect
      .poll(async () => (await user.api.get('/transactions')).items.length)
      .toBe(1);

    const items = (await user.api.get('/transactions')).items;
    expect(items[0].amount).toBe('-13000');
    expect(items[0].foreignAmount).toBe('-10000');
    expect(items[0].foreignCurrency).toBe('EUR');
    expect((await user.api.get(`/accounts/${acc.id}/balance`)).balance).toBe('-13000');
  });
});
