import { expect, test } from '@playwright/test';
import { addAccount, login } from './helpers';

// Accounts can be archived AND restored from the Accounts page (#58).
test('archived accounts move to an Archived section and restore back', async ({ page }) => {
  await login(page);
  await addAccount(page, 'Archive Me', 'cash', 'JOD', '10');

  const row = page.getByRole('listitem').filter({ hasText: 'Archive Me' });

  // Archive: the row leaves the active list and appears under "Archived accounts".
  await row.getByRole('button', { name: 'Archive' }).click();
  const archivedSection = page.locator('section', { hasText: 'Archived accounts' });
  await expect(archivedSection.getByRole('listitem').filter({ hasText: 'Archive Me' })).toBeVisible();

  // Restore: back to the active list, and the Archived section disappears when empty.
  await archivedSection
    .getByRole('listitem')
    .filter({ hasText: 'Archive Me' })
    .getByRole('button', { name: 'Restore' })
    .click();
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Archive Me' }).first(),
  ).toBeVisible();
  await expect(page.locator('section', { hasText: 'Archived accounts' })).toHaveCount(0);
});
