import { createUser, expect, test } from './fixtures';

// #139 journey: two users stay isolated, a read-only share grants exactly one account (notes hidden), the viewer
// cannot write, a revoke is immediate, and a deactivated user is signed out at once and can come back.
// SSO through the mock provider is covered by the API suite (sso.test.ts) with the OIDC double.
test.describe('multi-user journey', () => {
  test('isolation, read-only share, revoke and deactivation', async ({ user, server, app }) => {
    const viewer = await createUser(server);
    const acc = await user.api.post('/accounts', {
      name: 'Journey joint',
      type: 'checking',
      currency: 'USD',
      openingBalance: '10000',
      openingDate: '2026-01-01',
    });
    const priv = await user.api.post('/accounts', {
      name: 'Journey private',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const tx = await user.api.post('/transactions', {
      accountId: acc.id,
      postedDate: '2026-02-01',
      amount: '-2500',
      description: 'Journey rent',
      notes: 'private note',
    });

    // Isolation before any grant.
    expect(await viewer.api.get('/shared/accounts')).toEqual([]);
    expect((await viewer.api.raw('GET', `/accounts/${acc.id}`)).status).toBe(404);

    // Grant, read, and the limits of the grant.
    const share = await user.api.post(`/accounts/${acc.id}/shares`, { email: viewer.email });
    expect(share).toMatchObject({ includeNotes: false, includeAttachments: false });
    const mine = await viewer.api.get('/shared/accounts');
    expect(mine).toEqual([
      expect.objectContaining({ id: acc.id, balance: '7500', readOnly: true }),
    ]);
    const txs = await viewer.api.get(`/shared/accounts/${acc.id}/transactions`);
    expect(txs.items[0]).toMatchObject({
      description: 'Journey rent',
      amount: '-2500',
      notes: null,
    });
    expect(JSON.stringify(txs)).not.toContain('private note');
    expect((await viewer.api.raw('GET', `/shared/accounts/${priv.id}`)).status).toBe(404);
    expect((await viewer.api.raw('PATCH', `/transactions/${tx.id}`, { amount: '-1' })).status).toBe(
      404,
    );
    expect((await viewer.api.raw('DELETE', `/transactions/${tx.id}`)).status).toBe(404);

    // Revoke is immediate.
    await user.api.del(`/accounts/${acc.id}/shares/${share.id}`);
    expect(await viewer.api.get('/shared/accounts')).toEqual([]);

    // Deactivation signs the user out at once; reactivation lets them back in.
    await server.admin.api.patch(`/users/${viewer.id}`, { isActive: false });
    expect((await viewer.api.raw('GET', '/accounts')).status).toBe(401);
    await server.admin.api.patch(`/users/${viewer.id}`, { isActive: true });
    await viewer.api.post('/auth/login', { email: viewer.email, password: viewer.password });
    expect(await viewer.api.get('/accounts')).toEqual([]);

    await app.goto('/');
    await expect(app.getByTestId('net-worth')).toBeVisible();
    await viewer.request.dispose();
  });
});
