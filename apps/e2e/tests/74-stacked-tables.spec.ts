import { expect, test } from '@playwright/test';
import { login } from './helpers';

test.use({ viewport: { width: 375, height: 800 } });

test('report tables become labelled cards on a phone (#131)', async ({ page }) => {
  await login(page);
  await page.goto('/reports/cash-flow');
  const cell = page.locator('table.stack-sm tfoot td').first();
  await expect(cell).toBeVisible();
  const labelled = page.locator('table.stack-sm tfoot td[data-label="Income"]').first();
  await expect(labelled).toHaveCount(1);
  // The header row is visually hidden, so no horizontal scroll is needed.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
});
