import { expect, test } from '@playwright/test';
import { login } from './helpers';

// #125: with reduced motion requested, nothing may keep animating on its own.
test.use({ reducedMotion: 'reduce' });

test('no continuous animation with prefers-reduced-motion', async ({ page }) => {
  await login(page);
  for (const path of ['/', '/scheduled', '/transactions']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const running = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity)
        .map((a) => (a as CSSAnimation).animationName ?? a.id),
    );
    expect(running, path).toEqual([]);
  }
});
