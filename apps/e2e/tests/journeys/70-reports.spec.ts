import { expect, test } from './fixtures';

const def = (over: Record<string, unknown> = {}) => ({
  measure: 'spending',
  groupBy: 'category',
  preset: 'custom',
  from: '2026-01-01',
  to: '2026-02-28',
  view: 'table',
  ...over,
});

// #139 journey: net worth, a custom report, a saved report re-run, and CSV downloads whose contents are checked.
test.describe('reports journey', () => {
  test('totals, saved report and CSV contents are exact', async ({ user, app }) => {
    const acc = await user.api.post('/accounts', {
      name: 'Journey report bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '100000',
      openingDate: '2025-12-01',
    });
    const food = await user.api.post('/categories', { name: 'Journey rep food', kind: 'expense' });
    const ride = await user.api.post('/categories', { name: 'Journey rep ride', kind: 'expense' });
    const tx = (postedDate: string, amount: string, categoryId: string, description: string) =>
      user.api.post('/transactions', {
        accountId: acc.id,
        postedDate,
        amount,
        categoryId,
        description,
      });
    await tx('2026-01-10', '-2000', food.id, 'Journey lunch');
    await tx('2026-02-05', '-1500', food.id, 'Journey dinner');
    await tx('2026-02-07', '-1000', ride.id, '=HYPERLINK("http://x")');

    const nw = await user.api.get('/reports/net-worth?from=2026-02-28&to=2026-02-28&currency=USD');
    expect(nw.points[0]).toMatchObject({ netWorth: '95500', assets: '95500', liabilities: '0' });

    const byCat = await user.api.post('/reports/custom/run', { definition: def() });
    expect(byCat.total).toBe('4500');
    const amounts = Object.fromEntries(
      byCat.items.map((i: { name: string; amount: string }) => [i.name, i.amount]),
    );
    expect(amounts).toMatchObject({ 'Journey rep food': '3500', 'Journey rep ride': '1000' });

    const saved = await user.api.post('/saved-reports', {
      name: 'Journey by month',
      definition: def({ groupBy: 'month' }),
    });
    const rerun = await user.api.get(`/saved-reports/${saved.id}/run`);
    expect(rerun.items.map((i: { key: string; amount: string }) => [i.key, i.amount])).toEqual([
      ['2026-01', '2000'],
      ['2026-02', '2500'],
    ]);
    const csv = await user.request.get(`/api/v1/saved-reports/${saved.id}/run.csv`);
    expect(csv.headers()['content-type']).toContain('text/csv');
    expect(await csv.text()).toContain('Total,4500,USD');

    // Transactions export: header present and a formula-like description is neutralised.
    const exp = await user.request.get('/api/v1/export/csv?resource=transactions');
    expect(exp.status()).toBe(200);
    const body = await exp.text();
    expect(body.split('\r\n')[0]).toContain('posted_date');
    expect(body).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect((await user.request.get('/api/v1/export/csv?resource=users')).status()).toBe(400);

    await app.goto('/reports');
    await expect(app.getByRole('heading').first()).toBeVisible();
  });
});
