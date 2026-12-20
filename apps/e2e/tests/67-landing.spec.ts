import { expect, test } from '@playwright/test';

test.describe('landing page (#128)', () => {
  test('signed-out visitors see the landing page, make no cross-origin requests, and can reach sign-in', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    const foreign: string[] = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.origin !== origin && u.protocol.startsWith('http')) foreign.push(r.url());
    });
    await page.goto('/');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your money, your server' }),
    ).toBeVisible();
    await expect(page.getByText('There is no sign-up here')).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
    await page.getByRole('button', { name: 'العربية' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await page.screenshot({ path: 'test-results/landing-ar.png', fullPage: true });
    await page.getByRole('button', { name: 'English' }).click();
    await page.screenshot({ path: 'test-results/landing-en.png', fullPage: true });
    await page.getByRole('link', { name: 'Sign in' }).first().click();
    await expect(page).toHaveURL(/\/login$/);
    expect(foreign).toEqual([]);
  });

  test('a deep link to a protected page still goes to sign-in', async ({ page }) => {
    await page.goto('/settings');
    await expect(page).toHaveURL(/\/login$/);
  });
});
