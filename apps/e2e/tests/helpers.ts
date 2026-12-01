import { expect, type Locator, type Page } from '@playwright/test';

export const EMAIL = 'owner@example.com';
export const PASSWORD = 'correct horse battery';
/** #313: must match SETUP_TOKEN in scripts/start-server.mjs. */
export const SETUP_TOKEN = 'e2e-setup-token-0000';

/** Today as YYYY-MM-DD in the app's timezone (Asia/Amman, set in playwright.config). */
export function today(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Amman' });
}

/** The next calendar date with the given weekday (0=Sun..6=Sat), strictly after from. */
export function nextWeekday(weekday: number, from: string = today()): string {
  const d = new Date(from + 'T00:00:00Z');
  do d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() !== weekday);
  return d.toISOString().slice(0, 10);
}

export function addDays(date: string, n: number): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export async function login(page: Page): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
}

/** Authenticated write against the API, for arranging fixtures (CSRF + session cookie from the page). */
export async function apiWrite(
  page: Page,
  method: 'POST' | 'PUT' | 'PATCH',
  path: string,
  body: unknown,
): Promise<unknown> {
  const csrfRes = await page.request.get('/api/v1/auth/csrf');
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await page.request.fetch(`/api/v1${path}`, {
    method,
    data: body,
    headers: { 'x-csrf-token': csrfToken },
  });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBeTruthy();
  return res.status() === 204 ? null : res.json();
}


/** Open the Manage tab (add/edit forms) on a tabbed list page. */
export async function openManage(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Manage' }).click();
}

/** Open the History tab (the list) on a tabbed list page. */
export async function openHistory(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'History' }).click();
}


/** Click a submit button and wait for its POST to land, so follow-up assertions never race the write. */
export async function clickAndWaitPost(
  page: Page,
  button: Locator,
  urlPart: string,
): Promise<void> {
  const posted = page.waitForResponse(
    (r) => r.url().includes(urlPart) && r.request().method() === 'POST',
  );
  await button.click();
  await posted;
}

export async function addAccount(
  page: Page,
  name: string,
  type: string,
  currency: string,
  opening: string,
  openingDate = today(),
): Promise<void> {
  await page.goto('/accounts');
  await openManage(page);
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Type').selectOption(type);
  await page.getByLabel('Currency').selectOption(currency);
  await page.getByLabel('Opening balance').fill(opening);
  await page.getByLabel('Opening date').fill(openingDate);
  await clickAndWaitPost(page, page.getByRole('button', { name: 'Add account' }), '/api/v1/accounts');
  await openHistory(page);
  await expect(page.getByRole('listitem').filter({ hasText: name })).toBeVisible();
}

/** Balance shown on the Accounts page row for an account. */
export function accountRow(page: Page, name: string) {
  return page.getByRole('listitem').filter({ hasText: name });
}
