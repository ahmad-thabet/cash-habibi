import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';

// #139 journey: the main pages with real rows on them (the #125 gate scans empty pages). No serious or critical
// accessibility violations, English and Arabic.
const PAGES = ['/', '/accounts', '/transactions', '/scheduled', '/import', '/reports', '/settings'];

for (const lang of ['en', 'ar']) {
  test(`pages with data pass the accessibility scan (${lang})`, async ({ user, app }) => {
    const acc = await user.api.post('/accounts', {
      name: 'Journey axe bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '500000',
      openingDate: '2026-01-01',
    });
    const cat = await user.api.post('/categories', { name: 'Journey axe food', kind: 'expense' });
    await user.api.post('/transactions', {
      accountId: acc.id,
      postedDate: '2026-02-01',
      amount: '-2500',
      categoryId: cat.id,
    });
    await app.goto('/');
    await app.evaluate((l) => localStorage.setItem('i18nextLng', l), lang);
    const bad: string[] = [];
    for (const path of PAGES) {
      await app.goto(path);
      await app.waitForLoadState('networkidle');
      const r = await new AxeBuilder({ page: app }).withTags(['wcag2a', 'wcag2aa']).analyze();
      for (const v of r.violations)
        if (v.impact === 'serious' || v.impact === 'critical')
          bad.push(`${path} ${v.id} (${v.impact}) x${v.nodes.length}`);
    }
    expect(bad).toEqual([]);
  });
}
