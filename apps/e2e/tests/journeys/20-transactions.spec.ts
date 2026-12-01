import { expect, test } from './fixtures';

// 1x1 transparent PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

// #139 journey: a split transaction with a tag, category merge and archive, and an attachment that downloads intact.
test.describe('transactions journey', () => {
  test('split with a tag, category merge, and an attachment round trip @smoke', async ({
    user,
    app,
  }) => {
    const acc = await user.api.post('/accounts', {
      name: 'Journey card',
      type: 'checking',
      currency: 'USD',
      openingBalance: '100000',
      openingDate: '2026-01-01',
    });
    const food = await user.api.post('/categories', { name: 'Journey food', kind: 'expense' });
    const home = await user.api.post('/categories', { name: 'Journey home', kind: 'expense' });
    const other = await user.api.post('/categories', { name: 'Journey other', kind: 'expense' });
    const tag = await user.api.post('/tags', { name: 'journey-trip' });

    const tx = await user.api.post('/transactions', {
      accountId: acc.id,
      postedDate: '2026-02-05',
      amount: '-3000',
      description: 'Journey supermarket',
      tagIds: [tag.id],
      splits: [
        { categoryId: food.id, amount: '-2000' },
        { categoryId: home.id, amount: '-1000' },
      ],
    });
    expect(tx.splits.map((s: { amount: string }) => s.amount).sort()).toEqual(['-1000', '-2000']);
    expect(tx.tagIds).toEqual([tag.id]);
    // a split that does not add up to the amount is refused
    const bad = await user.api.raw('POST', '/transactions', {
      accountId: acc.id,
      postedDate: '2026-02-06',
      amount: '-3000',
      splits: [{ categoryId: food.id, amount: '-2000' }],
    });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(bad.status).toBeLessThan(500);
    expect((await user.api.get(`/accounts/${acc.id}/balance`)).balance).toBe('97000');

    // Merging a category moves its split lines and archives the source.
    const merged = await user.api.post(`/categories/${food.id}/merge`, { targetId: other.id });
    expect(merged.isArchived).toBe(true);
    const after = await user.api.get(`/transactions/${tx.id}`);
    expect(after.splits.map((s: { categoryId: string }) => s.categoryId).sort()).toEqual(
      [other.id, home.id].sort(),
    );
    expect((await user.api.get(`/accounts/${acc.id}/balance`)).balance).toBe('97000');

    // Attachment: upload, download with the same bytes, safe headers.
    const csrf = (
      (await (await user.request.get('/api/v1/auth/csrf')).json()) as { csrfToken: string }
    ).csrfToken;
    const up = await user.request.post(`/api/v1/transactions/${tx.id}/attachments`, {
      headers: { 'x-csrf-token': csrf },
      multipart: { file: { name: 'receipt.png', mimeType: 'image/png', buffer: PNG } },
    });
    expect(up.status(), await up.text()).toBe(201);
    const att = (await up.json()) as { id: string };
    const dl = await user.request.get(`/api/v1/attachments/${att.id}`);
    expect(Buffer.from(await dl.body()).equals(PNG)).toBe(true);
    expect(dl.headers()['content-disposition']).toMatch(/^attachment;/);
    expect(dl.headers()['x-content-type-options']).toBe('nosniff');

    // The UI shows the transaction.
    await app.goto('/transactions');
    await expect(app.getByText('Journey supermarket').first()).toBeVisible();
  });
});
