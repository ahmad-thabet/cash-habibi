import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { login } from './helpers';

// UI quality gate (#125): no serious or critical accessibility violations on key pages, in English and Arabic.
const PAGES = ['/', '/accounts', '/transactions', '/scheduled', '/import', '/reports', '/settings'];

async function scan(page: import('@playwright/test').Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  return r.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${path} ${v.id} (${v.impact}) x${v.nodes.length}`);
}

test.describe('accessibility gate (#125)', () => {
  test('signed-out pages', async ({ page }) => {
    const bad = [...(await scan(page, '/login')), ...(await scan(page, '/'))];
    expect(bad).toEqual([]);
  });

  for (const lang of ['en', 'ar']) {
    test(`signed-in pages (${lang})`, async ({ page }) => {
      await login(page);
      await page.evaluate((l) => localStorage.setItem('i18nextLng', l), lang);
      const bad: string[] = [];
      for (const p of PAGES) bad.push(...(await scan(page, p)));
      expect(bad).toEqual([]);
    });
  }
});
