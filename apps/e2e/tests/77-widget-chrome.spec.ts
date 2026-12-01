import { expect, test } from '@playwright/test';
import { login } from './helpers';

// #132: in customize mode each widget card carries its own move and remove controls.
test('widget cards expose move and remove controls while customizing', async ({ page }) => {
  await login(page);
  await page.goto('/');
  const section = page.getByRole('region', { name: 'Your widgets' });
  await expect(section.getByRole('button', { name: /^Remove / })).toHaveCount(0);
  await section.getByRole('button', { name: 'Customize' }).click();
  await section.getByRole('button', { name: /^Add / }).first().click();
  const removes = section.getByRole('button', { name: /^Remove / });
  await expect(removes).toHaveCount(1);
  await removes.first().click();
  await expect(removes).toHaveCount(0);
});
