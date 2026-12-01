import { expect, test } from '@playwright/test';
import { login } from './helpers';

test.use({ viewport: { width: 1400, height: 800 } });

// #127: items are grouped by task, and the collapsed sidebar is remembered in this browser.
test('sidebar groups items and remembers collapse', async ({ page }) => {
  await login(page);
  await page.goto('/');
  await expect(page.getByRole('group', { name: 'Money' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(page.getByRole('group', { name: 'Money' }).first()).toBeHidden();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(page.getByRole('group', { name: 'Money' }).first()).toBeVisible();
});
