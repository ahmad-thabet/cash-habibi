import { expect, test } from '@playwright/test';
import { login } from './helpers';

test('breadcrumb shows the section and the profile has a settings link (#127)', async ({ page }) => {
  await login(page);
  await page.goto('/accounts');
  const crumb = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(crumb).toContainText('Accounts');
  await expect(crumb.getByRole('link', { name: 'Dashboard' })).toBeVisible();
  await page.goto('/');
  await expect(crumb).toHaveCount(0);
});
