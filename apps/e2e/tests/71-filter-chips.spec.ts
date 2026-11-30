import { expect, test } from '@playwright/test';
import { login } from './helpers';

test('active transaction filters show as chips and Clear all resets them (#131)', async ({ page }) => {
  await login(page);
  await page.goto('/transactions');
  const search = page.locator('main').getByRole('textbox', { name: 'Search' });
  await expect(page.getByText('Filters:')).toHaveCount(0);
  await search.fill('coffee');
  await expect(page.getByText('Filters: 1')).toBeVisible();
  await expect(page.getByRole('button', { name: /coffee/ })).toBeVisible();
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(search).toHaveValue('');
  await expect(page.getByText('Filters:')).toHaveCount(0);
});
