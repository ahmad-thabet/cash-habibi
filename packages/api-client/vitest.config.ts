import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Zero retries locally, at most one in CI (a pass after a retry is reported as flaky).
    retry: process.env.CI ? 1 : 0,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/generated/**'],
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: '../../ci-results/coverage-api-client',
    },
  },
});
