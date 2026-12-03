import { sql } from 'drizzle-orm';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { seedReferenceData } from './db/seed.js';
import { users } from './db/schema.js';
import { expectedSetupToken } from './services/auth.js';
import { runSnapshots } from './services/reports.js';
import { runReminders } from './services/notifications.js';
import { runBudgetAlerts } from './services/budgetAlerts.js';
import { pruneActivity } from './services/activity.js';
import { runFxRefreshJob, runPriceRefreshJob, tryHourlyTickLock } from './services/jobs.js';
import { runGeneration } from './services/scheduled.js';
import { runBackupJob } from './services/backup.js';

export async function start(): Promise<void> {
  const config = loadConfig();
  const database = createDatabase(config.DATABASE_URL);
  await runMigrations(database.pool);
  await seedReferenceData(database.db);
  const app = await buildApp({ config, database, logger: true });
  // #313: while no user exists, first-run setup is gated on the setup token - the operator needs to see it.
  const [{ n: userCount } = { n: 0 }] = await database.db
    .select({ n: sql<number>`count(*)::int` })
    .from(users);
  if (userCount === 0) {
    if (config.SETUP_TOKEN)
      app.log.info('no users yet: first-run setup requires the SETUP_TOKEN environment variable');
    else
      app.log.warn(
        `no users yet: first-run setup requires this generated setup token: ${expectedSetupToken(undefined)} (set SETUP_TOKEN to choose your own)`,
      );
  }
  // Occurrence generation is idempotent, so it runs at boot and then hourly; the date that matters is
  // "today in the user's timezone", which a once-a-day UTC schedule would get wrong near midnight.
  const generate = () =>
    runGeneration(database.db).catch((err: unknown) =>
      app.log.error({ err }, 'occurrence generation failed'),
    );
  const snapshot = () =>
    runSnapshots(database.db).catch((err: unknown) =>
      app.log.error({ err }, 'net worth snapshot failed'),
    );
  const remind = () =>
    runReminders(database.db).catch((err: unknown) => app.log.error({ err }, 'reminders failed'));
  const alerts = () =>
    config.BUDGET_ALERTS_ENABLED
      ? runBudgetAlerts(database.db).catch((err: unknown) =>
          app.log.error({ err }, 'budget alerts failed'),
        )
      : Promise.resolve();
  const fx = () =>
    runFxRefreshJob(database.db, config).catch((err: unknown) =>
      app.log.error({ err }, 'scheduled FX refresh failed'),
    );
  const price = () =>
    runPriceRefreshJob(database.db, config).catch((err: unknown) =>
      app.log.error({ err }, 'scheduled price refresh failed'),
    );
  const backup = () =>
    runBackupJob(database.db, config).catch((err: unknown) =>
      app.log.error({ err }, 'scheduled backup failed'),
    );
  const prune = () =>
    pruneActivity(database.db, config.ACTIVITY_RETENTION_MONTHS).catch((err: unknown) =>
      app.log.error({ err }, 'activity prune failed'),
    );
  // A9: only one process may run the tick; a peer holding the advisory lock means
  // this instance idles until the lock frees (rolling deploys, replicas).
  const tick = async () => {
    const lock = await tryHourlyTickLock(database.pool).catch((err: unknown) => {
      app.log.error({ err }, 'tick lock failed');
      return null;
    });
    if (!lock) return;
    try {
      await generate()
        .then(snapshot)
        .then(remind)
        .then(alerts)
        .then(fx)
        .then(price)
        .then(backup)
        .then(prune);
    } finally {
      await lock.release();
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), 60 * 60 * 1000);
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
