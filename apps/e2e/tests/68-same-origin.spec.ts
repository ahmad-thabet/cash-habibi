import { expect, test } from '@playwright/test';
import { login } from './helpers';

// UI quality gate (#125): no page, signed in or out, may request a non-same-origin resource.
const PAGES = [
  '/',
  '/accounts',
  '/transactions',
  '/scheduled',
  '/import',
  '/investments',
  '/reports',
  '/goals',
  '/loans',
  '/activity',
  '/shared',
  '/people',
  '/settings',
];

test.describe('no third-party requests (#125)', () => {
  test('signed in pages in English and Arabic load only same-origin resources', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    const foreign: string[] = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.protocol.startsWith('http') && u.origin !== origin) foreign.push(r.url());
    });
    await login(page);
    for (const lang of ['en', 'ar']) {
      await page.evaluate((l) => localStorage.setItem('i18nextLng', l), lang);
      for (const p of PAGES) {
        await page.goto(p);
        await page.waitForLoadState('networkidle');
      }
    }
    expect(foreign).toEqual([]);
  });

  test('sign-in and setup pages load only same-origin resources', async ({ page, baseURL }) => {
    const origin = new URL(baseURL!).origin;
    const foreign: string[] = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.protocol.startsWith('http') && u.origin !== origin) foreign.push(r.url());
    });
    for (const p of ['/login', '/setup']) {
      await page.goto(p);
      await page.waitForLoadState('networkidle');
    }
    expect(foreign).toEqual([]);
  });
});
