import { expect, test } from '@playwright/test';
import { login } from './helpers';

// #125 visual snapshots. Off by default: baselines are machine specific, so make and update them in one
// environment only (the CI container): VISUAL=1 npx playwright test tests/80-visual.spec.ts --update-snapshots
test.skip(!process.env.VISUAL, 'set VISUAL=1 to run the visual snapshots');
test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

const PAGES = ['/', '/transactions', '/scheduled', '/reports', '/settings'];

for (const lang of ['en', 'ar'] as const) {
  test(`snapshots ${lang}`, async ({ page }) => {
    await login(page);
    await page.addInitScript(
      ([l]) => {
        localStorage.setItem('ledger.lang', l as string);
        localStorage.setItem('ledger.theme', 'dark');
      },
      [lang],
    );
    for (const path of PAGES) {
      await page.goto(path);
      await page.locator('main').waitFor();
      await page.waitForLoadState('networkidle');
      await expect(page).toHaveScreenshot(`${lang}${path.replace(/\//g, '-') || '-'}.png`, {
        animations: 'disabled',
        maxDiffPixelRatio: 0.02,
        mask: [page.locator('time, [data-volatile]')],
      });
    }
  });
}
