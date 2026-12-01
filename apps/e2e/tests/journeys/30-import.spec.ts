import { expect, test, type TestUser } from './fixtures';

const MAPPING = {
  hasHeader: true,
  dateColumn: 'Date',
  dateFormat: 'DD/MM/YYYY',
  descriptionColumn: 'Details',
  externalIdColumn: 'Ref',
  amountColumn: 'Amount',
  decimalSeparator: '.',
  thousandsSeparator: ',',
};
const FILE = [
  'Date,Details,Ref,Amount',
  '03/02/2026,Fake coffee,J1,-12.50',
  '04/02/2026,Fake salary,J2,"1,000.00"',
  '05/02/2026,Bad row,J3,abc',
  '06/02/2026,Fake groceries,J4,-20.25',
].join('\n');

async function preview(user: TestUser, accountId: string, profileId: string) {
  const csrf = (
    (await (await user.request.get('/api/v1/auth/csrf')).json()) as { csrfToken: string }
  ).csrfToken;
  return user.request.post('/api/v1/imports/preview', {
    headers: { 'x-csrf-token': csrf },
    multipart: {
      accountId,
      profileId,
      file: { name: 'statement.csv', mimeType: 'text/csv', buffer: Buffer.from(FILE, 'utf8') },
    },
  });
}

// #139 journey: CSV import with a mapping profile: preview with a row error, commit, duplicate re-upload, revert.
test.describe('import journey', () => {
  test('preview, commit, duplicates and revert leave exact balances @smoke', async ({
    user,
    app,
  }) => {
    const acc = await user.api.post('/accounts', {
      name: 'Journey bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const profile = await user.api.post('/import-profiles', {
      name: 'Journey bank',
      format: 'csv',
      mapping: MAPPING,
    });
    const bal = async () => (await user.api.get(`/accounts/${acc.id}/balance`)).balance as string;

    const res = await preview(user, acc.id, profile.id);
    expect(res.ok(), await res.text()).toBeTruthy();
    const pv = (await res.json()) as {
      batch: { id: string };
      summary: { willImport: number; errors: number };
      rows: { status: string; amount?: string; line: number }[];
    };
    expect(pv.summary).toMatchObject({ willImport: 3, errors: 1 });
    expect(pv.rows.find((r) => r.status === 'error')!.line).toBe(4);
    expect(await bal()).toBe('0'); // a preview changes nothing

    const done = await user.api.post(`/imports/${pv.batch.id}/commit`);
    expect(done.imported).toBe(3);
    expect(await bal()).toBe(String(-1250 + 100000 - 2025));
    const rows = (await user.api.get(`/transactions?accountId=${acc.id}&limit=50`)) as
      | { items: { description: string; amount: string }[] }
      | { description: string; amount: string }[];
    const list = Array.isArray(rows) ? rows : rows.items;
    expect(list.map((t) => t.amount).sort()).toEqual(['-1250', '-2025', '100000'].sort());

    // The same file again is refused as an already imported statement.
    expect((await preview(user, acc.id, profile.id)).status()).toBe(409);

    // Committing twice is refused; revert restores the balance exactly.
    expect((await user.api.raw('POST', `/imports/${pv.batch.id}/commit`)).status).toBe(409);
    await user.api.post(`/imports/${pv.batch.id}/revert`);
    expect(await bal()).toBe('0');
    expect((await user.api.raw('POST', `/imports/${pv.batch.id}/revert`)).status).toBe(409);

    await app.goto('/import');
    await expect(app.getByRole('heading').first()).toBeVisible();
  });
});
