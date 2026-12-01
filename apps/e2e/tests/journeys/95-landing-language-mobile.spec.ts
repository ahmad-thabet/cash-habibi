import { expect, test } from './fixtures';

// #139 journeys: the signed-out landing and sign-in with a language switch and RTL, the signed-in language
// setting persisting on the profile, and the phone layout with its bottom navigation.
test.describe('landing, language and phone journeys', () => {
  test('signed-out landing is local-only, switches to Arabic RTL and reaches sign-in @smoke', async ({
    browser,
    server,
  }) => {
    const context = await browser.newContext({ baseURL: server.url });
    const page = await context.newPage();
    const foreign: string[] = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.origin !== server.url && u.protocol.startsWith('http')) foreign.push(r.url());
    });
    await page.goto('/');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your money, your server' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'العربية' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await page.getByRole('button', { name: 'English' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await page.getByRole('link', { name: 'Sign in' }).first().click();
    await expect(page).toHaveURL(/\/login$/);
    expect(foreign).toEqual([]);
    await context.close();
  });

  test('the language setting persists on the profile and flips direction', async ({ app }) => {
    await app.goto('/settings');
    const saved = app.waitForResponse(
      (r) => r.url().includes('/api/v1/me') && r.request().method() === 'PATCH',
    );
    await app.getByRole('combobox', { name: 'Language' }).selectOption('ar');
    await saved;
    await expect(app.locator('html')).toHaveAttribute('dir', 'rtl');
    await app.goto('/');
    await expect(app.locator('html')).toHaveAttribute('dir', 'rtl');
  });

  test('on a phone the bottom navigation moves between pages @mobile', async ({
    user,
    server,
    browser,
  }) => {
    const context = await browser.newContext({
      baseURL: server.url,
      storageState: await user.request.storageState(),
      viewport: { width: 390, height: 800 },
    });
    const page = await context.newPage();
    await page.goto('/');
    const bar = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(bar).toBeVisible();
    await bar.getByRole('link', { name: 'Accounts' }).click();
    await expect(page).toHaveURL(/\/accounts$/);
    await bar.getByRole('button', { name: 'More' }).click();
    await expect(page.getByRole('link', { name: 'Settings' }).first()).toBeVisible();
    await context.close();
  });

  test('Settings and Reports fit a 360px phone without sideways scrolling @mobile', async ({
    user,
    server,
    browser,
  }) => {
    const context = await browser.newContext({
      baseURL: server.url,
      storageState: await user.request.storageState(),
      viewport: { width: 360, height: 740 },
    });
    const page = await context.newPage();
    for (const path of ['/settings', '/reports']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(0);
    }
    await context.close();
  });
});
