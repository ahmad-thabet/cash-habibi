import { expect, test, totpCode } from './fixtures';

// #139: proves the journey harness itself. Each test gets its own user; users never see each other's data.
test.describe('journey harness', () => {
  test('a fresh user starts empty and is signed in @smoke', async ({ user, app }) => {
    expect(await user.api.get('/accounts')).toEqual([]);
    await app.goto('/');
    await expect(app.getByTestId('net-worth')).toBeVisible();
  });

  test('seeding through the API is visible in the UI and only to that user', async ({
    user,
    app,
    server,
  }) => {
    await user.api.post('/accounts', {
      name: 'Journey checking',
      type: 'checking',
      currency: 'USD',
      openingBalance: '123456',
      openingDate: '2026-01-01',
    });
    await app.goto('/accounts');
    await expect(app.getByText('Journey checking')).toBeVisible();
    // the worker admin is a different user and sees none of it
    expect(await server.admin.api.get('/accounts')).toEqual([]);
  });

  test('the TOTP helper matches the RFC 6238 test vector', () => {
    // RFC 6238 appendix B, SHA-1, secret "12345678901234567890" (base32 below), T=59 s -> 94287082 -> last 6 digits
    expect(totpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000)).toBe('287082');
  });
});
