import { Kysely, PostgresDialect } from 'kysely';
import { buildApp } from './app.js';
import { ConfigError, loadAuthConfig, loadConfig } from './config.js';
import { createDatabaseProbe, createDb, createPgPool, type Database } from './db.js';
import { createPostgresLimiter } from './iam/rate-limit.js';
import { AuthService } from './iam/service.js';
import { UnsafeRuntimeRoleError, waitForSafeRuntimeRole } from './db/runtime-role.js';

async function main(): Promise<void> {
  let config;
  let authConfig;
  try {
    config = loadConfig();
    authConfig = loadAuthConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }

  // The pool's idle-client errors are logged, never fatal: the API keeps serving and
  // /ready reports the database as down until it comes back.
  const onIdleClientError = (err: Error) =>
    app.log.warn({ err }, 'database: idle connection error');
  const pool = createPgPool(config.databaseUrl, { onIdleClientError });
  // Platform administration has its own role and a small pool of its own (08 §5.5).
  const platformDb = createDb(config.platformDatabaseUrl, {
    applicationName: 'stockwise-api-platform',
    maxConnections: 3,
    onIdleClientError,
  });
  const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
  const auth = new AuthService({
    db,
    limiter: createPostgresLimiter(pool),
    keyring: authConfig.mfaKeyring,
  });
  const app = buildApp({
    config,
    probe: createDatabaseProbe(db, config.dbReadyTimeoutMs),
    allowedOrigins: authConfig.appOrigins,
    trustedProxies: authConfig.trustedProxies,
    auth: { service: auth, db, platformDb },
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'shutting down');
    try {
      await app.close();
      await Promise.all([db.destroy(), platformDb.destroy()]);
      process.exit(0);
    } catch (error) {
      app.log.error({ err: error }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  // ADR-002 mandatory control: refuse to serve with a role that could bypass RLS.
  // A role problem is fatal immediately; an unreachable database is retried for a while.
  try {
    await waitForSafeRuntimeRole(db, app.log);
    await waitForSafeRuntimeRole(platformDb, app.log, { purpose: 'platform' });
  } catch (error) {
    if (error instanceof UnsafeRuntimeRoleError) {
      app.log.fatal({ violations: error.violations }, 'database: unsafe role, refusing to start');
      process.exit(1);
    }
    throw error;
  }

  await app.listen({ host: config.host, port: config.port });
}

main().catch((error: unknown) => {
  process.stderr.write(`Fatal startup error: ${String(error)}\n`);
  process.exit(1);
});
