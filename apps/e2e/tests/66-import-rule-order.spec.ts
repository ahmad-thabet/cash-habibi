import { expect, test } from '@playwright/test';
import { apiWrite, login } from './helpers';

// #94: shadow warning and keyboard reorder of import rules. Fake data only.
test.describe('import rule order (#94)', () => {
  test('a shadowed rule is flagged and moving it up clears the warning', async ({ page }) => {
    await login(page);
    const cat = (await apiWrite(page, 'POST', '/categories', {
      name: 'Fake Order Groceries',
      kind: 'expense',
    })) as { id: string };
    const rule = (name: string, pattern: string, priority: number) =>
      apiWrite(page, 'POST', '/import-rules', {
        name,
        priority,
        matchField: 'description',
        matchType: 'contains',
        pattern,
        categoryId: cat.id,
      });
    await rule('Order broad', 'fakeorder', 10);
    await rule('Order narrow', 'fakeorder mart', 20);

    await page.goto('/settings#rules');
    await expect(page.getByRole('heading', { name: 'Import rules' })).toBeVisible();
    await expect(page.getByText(/Never applies: "Order broad"/)).toBeVisible();

    await page.getByRole('button', { name: 'Move up: Order narrow' }).click();
    await expect(page.getByText(/Never applies/)).toBeHidden();
    // The order persisted: the first row is now the narrow rule.
    await page.reload();
    const items = page.getByRole('listitem').filter({ hasText: /^Order (broad|narrow)/ });
    await expect(items.first()).toContainText('Order narrow');
  });
});
