import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { seedReferenceData } from './db/seed.js';

export async function start(): Promise<void> {
  const config = loadConfig();
  const database = createDatabase(config.DATABASE_URL);
  await runMigrations(database.pool);
  await seedReferenceData(database.db);
  const app = await buildApp({ config, database, logger: true });
  const stop = async () => {
    await app.close();
    await database.close();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  await app.listen({ port: config.PORT, host: config.HOST });
}
