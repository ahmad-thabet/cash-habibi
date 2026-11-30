import { createUser, expect, test, totpCode } from './fixtures';

// #139 journey: two-factor enrolment, sign-in that needs a code, refused replay, single-use recovery codes.
test.describe('two-factor journey', () => {
  test('enrol, sign in with a code, replay refused, recovery code works once', async ({
    server,
    app,
  }) => {
    const u = await createUser(server);
    const setup = await u.api.post('/auth/totp/setup', {});
    expect(setup.otpauthUrl).toContain('otpauth://totp/');
    expect((await u.api.raw('POST', '/auth/totp/enable', { code: '000000' })).status).toBe(422);
    const enabled = await u.api.post('/auth/totp/enable', { code: totpCode(setup.secret) });
    expect(enabled.recoveryCodes.length).toBeGreaterThanOrEqual(8);
    expect((await u.api.get('/me')).totpEnabled).toBe(true);

    await u.api.post('/auth/logout');
    const login = (code?: string) =>
      u.api.raw('POST', '/auth/login', {
        email: u.email,
        password: u.password,
        ...(code ? { totpCode: code } : {}),
      });
    expect((await login()).status).toBe(401);
    expect((await login('123456')).status).toBe(401);
    // the step used to enrol is spent, so the next step's code is the first valid one
    const good = totpCode(setup.secret, Date.now() + 30_000);
    expect((await login(good)).status).toBe(200);
    await u.api.post('/auth/logout');
    expect((await login(good)).status, 'replay').toBe(401);
    const [first] = enabled.recoveryCodes as string[];
    expect((await login(first)).status, 'recovery').toBe(200);
    await u.api.post('/auth/logout');
    expect((await login(first)).status, 'recovery reuse').toBe(401);

    await u.request.dispose();
    await app.goto('/');
    await expect(app.getByTestId('net-worth')).toBeVisible();
  });
});
