import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { seedReferenceData } from './db/seed.js';
import { runGeneration } from './services/scheduled.js';

export async function start(): Promise<void> {
  const config = loadConfig();
  const database = createDatabase(config.DATABASE_URL);
  await runMigrations(database.pool);
  await seedReferenceData(database.db);
  const app = await buildApp({ config, database, logger: true });
  // Occurrence generation is idempotent, so it runs at boot and then hourly; the date that matters is
  // "today in the user's timezone", which a once-a-day UTC schedule would get wrong near midnight.
  const generate = () => runGeneration(database.db).catch((err: unknown) => app.log.error({ err }, 'occurrence generation failed'));
  void generate();
  const timer = setInterval(generate, 60 * 60 * 1000);
  const stop = async () => {
    clearInterval(timer);
    await app.close();
    await database.close();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  await app.listen({ port: config.PORT, host: config.HOST });
}
