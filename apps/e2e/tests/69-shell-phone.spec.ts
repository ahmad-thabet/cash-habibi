import { expect, test } from '@playwright/test';
import { login } from './helpers';

test.describe('app shell on a phone (#127)', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('bottom tab bar navigates and More opens the full menu', async ({ page }) => {
    await login(page);
    const bar = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(bar).toBeVisible();
    await page.screenshot({ path: 'test-results/shell-phone-en.png' });
    await bar.getByRole('link', { name: 'Accounts' }).click();
    await expect(page).toHaveURL(/\/accounts$/);
    await bar.getByRole('button', { name: 'More' }).click();
    await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('bar is hidden on a desktop width', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page);
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden();
  });
});

test.describe('app shell on a tablet (#127)', () => {
  test.use({ viewport: { width: 900, height: 800 } });

  test('icon rail links are labelled and navigate', async ({ page }) => {
    await login(page);
    const rail = page.getByRole('complementary', { name: 'Main navigation' });
    await expect(rail).toBeVisible();
    await page.screenshot({ path: 'test-results/shell-tablet-en.png' });
    await rail.getByRole('link', { name: 'Transactions' }).click();
    await expect(page).toHaveURL(/\/transactions$/);
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden();
  });
});

test('an offline banner appears when the network drops (#127)', async ({ page, context }) => {
  await login(page);
  await context.setOffline(true);
  await expect(page.getByRole('status').filter({ hasText: 'You are offline' })).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByRole('status').filter({ hasText: 'You are offline' })).toHaveCount(0);
});
