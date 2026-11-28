import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    adminDatabaseUrl: string;
  }
}

/** Real Postgres 16: TEST_DATABASE_URL (CI service container) or a Testcontainers instance. */
export default async function setup(project: TestProject) {
  const fromEnv = process.env.TEST_DATABASE_URL;
  if (fromEnv) {
    project.provide('adminDatabaseUrl', fromEnv);
    // #85: safety net - drop stale t_* databases (6h+) from crashed or interrupted earlier runs.
    // Only ever matches the strict t_<base36 millis>_<rand> pattern; never ledger or any other name.
    const { dropStaleTestDatabases } = await import('./testDbJanitor.js');
    await dropStaleTestDatabases(fromEnv);
    return;
  }
  const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
  const container = await new PostgreSqlContainer('postgres:16-alpine').start();
  project.provide('adminDatabaseUrl', container.getConnectionUri());
  return async () => {
    await container.stop();
  };
}
