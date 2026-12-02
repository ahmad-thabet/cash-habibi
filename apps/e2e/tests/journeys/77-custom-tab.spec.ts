import { expect, test, type Api } from './fixtures';

// #347 custom tab: saved reports have stable URLs, the builder's chart view uses the chart kit,
// and the table/chart choice persists per saved report. Fake transactions only.
test.describe('custom tab saved reports (#347)', () => {
  async function seed(user: { api: Api }) {
    const acc = await user.api.post('/accounts', {
      name: 'C347 bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '1000000',
      openingDate: '2026-01-01',
    });
    const food = await user.api.post('/categories', { name: 'C347 food', kind: 'expense' });
    await user.api.post('/transactions', {
      accountId: acc.id,
      postedDate: '2026-11-10',
      amount: '-50000',
      description: 'C347 shop',
      categoryId: food.id,
    });
  }

  test('create, open by URL, edit, delete', async ({ user, app }) => {
    await seed(user);
    await app.goto('/reports/custom');
    await app.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(app.getByRole('table')).toContainText('C347 food');

    await app.getByLabel('Report name').fill('C347 report');
    await app.getByRole('button', { name: 'Save', exact: true }).click();

    // The saved report appears in the list with a stable URL.
    const link = app.getByRole('link', { name: 'C347 report', exact: true });
    await expect(link).toBeVisible();
    const href = await link.getAttribute('href');
    expect(href).toMatch(/^\/reports\/custom\/[0-9a-f-]+/);

    // Opening the URL loads and runs the saved report.
    await app.goto(href!);
    await expect(app.getByLabel('Report name')).toHaveValue('C347 report');
    await expect(app.getByRole('table')).toContainText('C347 food');

    // Switching the saved view to a bar chart persists per report.
    await app.getByRole('combobox', { name: 'View' }).selectOption('bar');
    await app.getByRole('button', { name: 'Update' }).click();
    await app.goto(href!);
    await expect(app.getByRole('img', { name: 'C347 report' })).toBeVisible();
    await app.getByRole('button', { name: 'View as table' }).click();
    await expect(app.getByRole('table')).toContainText('C347 food');

    // Deleting from the list returns the URL to the plain builder.
    app.once('dialog', (d) => void d.accept());
    await app.getByRole('button', { name: 'Delete' }).click();
    await expect(app).toHaveURL(/\/reports\/custom(\?|$)/);
    await expect(app.getByRole('link', { name: 'C347 report', exact: true })).toHaveCount(0);
  });

  test('custom tab fits a 360px phone in both views', async ({ user, app }) => {
    await seed(user);
    await app.goto('/reports/custom');
    await app.setViewportSize({ width: 360, height: 800 });
    await app.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(app.getByRole('table')).toContainText('C347 food');
    const tableWidth = await app.evaluate(() => document.documentElement.scrollWidth);
    expect(tableWidth).toBeLessThanOrEqual(360);

    await app.getByRole('combobox', { name: 'View' }).selectOption('bar');
    await app.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(app.getByRole('img', { name: 'Report builder' })).toBeVisible();
    const chartWidth = await app.evaluate(() => document.documentElement.scrollWidth);
    expect(chartWidth).toBeLessThanOrEqual(360);
  });
});
