import type { FastifyBaseLogger } from 'fastify';
import type { Kysely } from 'kysely';
import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { createDatabaseProbe, createDb } from './db.js';
import { assertRuntimeRoleIsSafe, UnsafeRuntimeRoleError } from './db/runtime-role.js';

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }

  // The pool's idle-client errors are logged, never fatal: the API keeps serving and
  // /ready reports the database as down until it comes back.
  const db = createDb(config.databaseUrl, {
    onIdleClientError: (err) => app.log.warn({ err }, 'database: idle connection error'),
  });
  const app = buildApp({ config, probe: createDatabaseProbe(db, config.dbReadyTimeoutMs) });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'shutting down');
    try {
      await app.close();
      await db.destroy();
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
  await checkRuntimeRole(db, app.log);

  await app.listen({ host: config.host, port: config.port });
}

async function checkRuntimeRole<DB>(db: Kysely<DB>, log: FastifyBaseLogger): Promise<void> {
  const attempts = 30;
  for (let i = 1; ; i++) {
    try {
      const report = await assertRuntimeRoleIsSafe(db);
      log.info({ role: report.role }, 'database: runtime role check passed');
      return;
    } catch (error) {
      if (error instanceof UnsafeRuntimeRoleError) {
        log.fatal(
          { violations: error.violations },
          'database: unsafe runtime role, refusing to start',
        );
        process.exit(1);
      }
      if (i >= attempts) throw error;
      log.warn({ err: error, attempt: i }, 'database: runtime role check failed, retrying');
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`Fatal startup error: ${String(error)}\n`);
  process.exit(1);
});
