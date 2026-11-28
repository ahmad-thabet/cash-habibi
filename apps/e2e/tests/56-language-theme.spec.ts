import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Language lives in Settings and persists on the profile; the toolbar carries the theme toggle.
test.describe('language and theme', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('the Settings language dropdown persists across sign-ins', async ({ page }) => {
    await page.goto('/settings');
    const saved = page.waitForResponse(
      (r) => r.url().includes('/api/v1/me') && r.request().method() === 'PATCH',
    );
    await page.getByRole('combobox', { name: 'Language' }).selectOption('ar');
    await saved; // the profile write must land before the reload below
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    // Saved to the profile: a fresh page load comes back in Arabic.
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    // Restore English for the rest of the suite.
    await page.goto('/settings');
    const restored = page.waitForResponse(
      (r) => r.url().includes('/api/v1/me') && r.request().method() === 'PATCH',
    );
    await page.getByRole('combobox', { name: 'اللغة' }).selectOption('en');
    await restored;
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  });

  test('the toolbar theme toggle flips light/dark and persists', async ({ page }) => {
    await page.goto('/');
    // The starting theme follows the OS preference (headless CI defaults to light), so flip relative to it.
    const initial = await page.locator('html').getAttribute('data-theme');
    expect(['light', 'dark']).toContain(initial);
    const flipped = initial === 'dark' ? 'light' : 'dark';
    await page.getByRole('button', { name: 'Switch between light and dark theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', flipped);
    await page.goto('/accounts');
    await expect(page.locator('html')).toHaveAttribute('data-theme', flipped);
    await page.getByRole('button', { name: 'Switch between light and dark theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', initial!);
  });
});
