import type { GlobalSetupContext } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    adminDatabaseUrl: string;
  }
}

/** Real Postgres 16: TEST_DATABASE_URL (CI service container) or a Testcontainers instance. */
export default async function setup({ provide }: GlobalSetupContext) {
  const fromEnv = process.env.TEST_DATABASE_URL;
  if (fromEnv) {
    provide('adminDatabaseUrl', fromEnv);
    return;
  }
  const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
  const container = await new PostgreSqlContainer('postgres:16-alpine').start();
  provide('adminDatabaseUrl', container.getConnectionUri());
  return async () => {
    await container.stop();
  };
}
