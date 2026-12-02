import { cleanup, render } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from './i18n';
import DevCharts from './pages/DevCharts';

// Axe gate for the chart kit demo (#342), in both languages (RTL included). jsdom has no layout,
// so color-contrast cannot run here; the e2e axe gate (tests/70-axe.spec.ts) covers contrast on
// the reports pages that use the kit, and contrast tokens are checked by contrast.test.ts.
async function violations(container: HTMLElement): Promise<string[]> {
  const r = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  return r.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.impact}) x${v.nodes.length}`);
}

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('en');
});

describe('chart kit demo axe scan (#342)', () => {
  it.each(['en', 'ar'])('has no serious or critical violations (%s)', async (lang) => {
    await i18n.changeLanguage(lang);
    const { container, unmount } = render(<DevCharts />);
    try {
      expect(await violations(container)).toEqual([]);
    } finally {
      unmount();
    }
  });
});
