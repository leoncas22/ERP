import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { createDatabaseProbe, createDb } from './db.js';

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

  await app.listen({ host: config.host, port: config.port });
}

main().catch((error: unknown) => {
  process.stderr.write(`Fatal startup error: ${String(error)}\n`);
  process.exit(1);
});
