import { expect, test } from '@playwright/test';
import { login } from './helpers';

// #127: sign out lives inside the profile menu, next to language, theme, privacy (#390) and security.
test('profile menu holds language, theme, privacy, security and sign out', async ({ page }) => {
  await login(page);
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Profile menu' });
  await trigger.click();
  const menu = page.getByRole('menu', { name: 'Profile menu' });
  await expect(menu.getByRole('menuitem')).toHaveCount(5);
  await expect(menu.getByRole('menuitem', { name: 'Hide amounts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await menu.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/(login|$)/);
  await expect(page.getByRole('button', { name: 'Profile menu' })).toHaveCount(0);
});
