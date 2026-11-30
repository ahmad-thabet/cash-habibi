import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  // No retries: one database serves the whole run, so a retried test sees the failed attempt's data.
  // (Raise to at most 1 only after each worker gets its own database.)
  retries: 0,
  reporter: process.env.CI
    ? [
        ['list'],
        ['junit', { outputFile: '../../ci-results/junit-e2e.xml' }],
        ['html', { open: 'never' }],
      ]
    : 'list',
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
    timezoneId: 'Asia/Amman',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node scripts/start-server.mjs',
    url: 'http://127.0.0.1:3100/healthz',
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
