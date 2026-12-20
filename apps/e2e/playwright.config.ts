import { defineConfig, devices } from '@playwright/test';
import { freeLoopbackPort } from './scripts/free-port';

// #139: the journeys (tests/journeys) start their own server per worker, so they can be sharded and run on more
// browsers. The older specs share one server and database and run on Chromium only.
//   E2E_PROJECTS=chromium,firefox,webkit,mobile-chrome,mobile-safari  (default: chromium)
//   E2E_JOURNEYS_ONLY=1  skips the shared server for the older specs
const JOURNEYS = /journeys\/.*\.spec\.ts$/;
const all = {
  chromium: { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  firefox: { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testMatch: JOURNEYS },
  webkit: { name: 'webkit', use: { ...devices['Desktop Safari'] }, testMatch: JOURNEYS },
  'mobile-chrome': {
    name: 'mobile-chrome',
    use: { ...devices['Pixel 7'] },
    testMatch: JOURNEYS,
    grep: /@mobile/,
  },
  'mobile-safari': {
    name: 'mobile-safari',
    use: { ...devices['iPhone 14'] },
    testMatch: JOURNEYS,
    grep: /@mobile/,
  },
} as const;
const wanted = (process.env.E2E_PROJECTS ?? 'chromium')
  .split(',')
  .map((x) => x.trim()) as (keyof typeof all)[];
const journeysOnly = process.env.E2E_JOURNEYS_ONLY === '1';
const sharedPort = journeysOnly
  ? undefined
  : (process.env.E2E_SHARED_PORT ?? String(await freeLoopbackPort()));
if (sharedPort) process.env.E2E_SHARED_PORT = sharedPort;
const sharedUrl = sharedPort ? `http://127.0.0.1:${sharedPort}` : undefined;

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
    ...(sharedUrl ? { baseURL: sharedUrl } : {}),
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
    timezoneId: 'Asia/Amman',
  },
  projects: wanted.map((n) => {
    const p = all[n];
    if (!p) throw new Error(`unknown E2E project ${n}`);
    return journeysOnly && n === 'chromium' ? { ...p, testMatch: JOURNEYS } : p;
  }),
  ...(journeysOnly
    ? {}
    : {
        webServer: {
          command: 'node scripts/start-server.mjs',
          url: `${sharedUrl}/healthz`,
          env: { PORT: sharedPort! },
          gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 },
          timeout: 120_000,
          reuseExistingServer: false,
        },
      }),
});
