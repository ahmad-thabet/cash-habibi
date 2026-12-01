import { expect, test } from './fixtures';

// #139 journey: buy, buy, sell, dividend, a split, and a cost-basis method switch with the exact realized gain.
// Fake ticker only.
test.describe('investments journey', () => {
  test('positions, method switch, dividend and split in exact minor units', async ({
    user,
    app,
  }) => {
    const acct = await user.api.post('/accounts', {
      name: 'Journey broker',
      type: 'brokerage',
      currency: 'USD',
      openingBalance: '1000000',
      openingDate: '2024-01-01',
    });
    const inst = await user.api.post('/instruments', {
      symbol: 'DEMOA',
      name: 'DEMOA Co',
      type: 'stock',
      currency: 'USD',
    });
    const ev = (type: string, tradeDate: string, extra: object) =>
      user.api.post('/investment-events', {
        accountId: acct.id,
        instrumentId: inst.id,
        type,
        tradeDate,
        ...extra,
      });
    await ev('buy', '2025-01-10', { quantity: '10', unitPrice: '10' });
    await ev('buy', '2025-02-10', { quantity: '10', unitPrice: '20' });
    await ev('sell', '2025-03-10', { quantity: '10', unitPrice: '30' });
    await ev('dividend', '2025-04-01', { grossAmount: '250' });

    const pos = async () => (await user.api.get('/positions?asOf=2025-12-31')).positions[0];
    expect((await user.api.get('/positions?asOf=2025-12-31')).costBasisMethod).toBe('average');
    expect(await pos()).toMatchObject({ realizedPnl: '15000' }); // 300.00 - 150.00

    // Compare first, then switch: FIFO sells the cheaper lot, so the gain is 200.00.
    const cmp = await user.api.post('/investments/cost-basis/compare', { defaultMethod: 'fifo' });
    expect(cmp.currencies[0]).toMatchObject({ beforeRealized: '15000', afterRealized: '20000' });
    await user.api.put('/investments/cost-basis', { defaultMethod: 'fifo' });
    expect(await pos()).toMatchObject({
      realizedPnl: '20000',
      costBasis: '20000',
      costBasisMethod: 'fifo',
    });

    // A 2-for-1 split doubles the quantity and leaves the cost basis alone.
    await ev('split', '2025-05-01', { splitRatio: '2' });
    expect(await pos()).toMatchObject({ quantity: '20.0000000000', costBasis: '20000' });

    const yearly = await user.api.get('/investments/yearly?year=2025');
    expect(yearly.method).toBe('fifo');
    expect(yearly.totals[0].dividends).toBe('250');
    expect(yearly.totals[0].realized).toBe('20000');

    await app.goto('/investments');
    await expect(app.getByText('DEMOA').first()).toBeVisible();
  });
});
