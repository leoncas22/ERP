import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from 'graphile-worker';
import { sql } from 'kysely';
import { ConfigError, loadWorkerConfig } from './config.js';
import { createDb, createPgPool } from './db.js';
import { JOB_SCHEMA } from './db/job-schema.js';
import { UnsafeRuntimeRoleError, waitForSafeRuntimeRole } from './db/runtime-role.js';
import { PRODUCTION_JOBS } from './jobs/registry.js';
import { buildTaskList, graphileLogger } from './jobs/runtime.js';
import { createLogger } from './kernel/logging.js';
import { createSmtpTransport } from './notifications/smtp.js';

/**
 * Background worker entry point (ADR-005, 08 §3.2): the API image with a different command.
 * Connects as the least-privilege runtime role, verifies it, then runs Graphile Worker.
 * Liveness: while the database answers, the worker touches a heartbeat file every 10 s; the
 * container healthcheck fails when the file goes stale.
 */
async function main(): Promise<void> {
  let config;
  try {
    config = loadWorkerConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }

  const log = createLogger({
    level: config.logLevel,
    base: { service: 'stockwise-worker', version: config.version },
  });
  const onIdleClientError = (err: Error) => log.warn({ err }, 'database: idle connection error');
  const db = createDb(config.databaseUrl, {
    applicationName: 'stockwise-worker',
    onIdleClientError,
  });
  const queuePool = createPgPool(config.databaseUrl, {
    applicationName: 'stockwise-worker-queue',
    maxConnections: config.concurrency + 2,
    onIdleClientError,
  });

  try {
    await waitForSafeRuntimeRole(db, log);
  } catch (error) {
    if (error instanceof UnsafeRuntimeRoleError) {
      log.fatal(
        { violations: error.violations },
        'database: unsafe runtime role, refusing to start',
      );
      process.exit(1);
    }
    throw error;
  }

  // No crontab: scheduled jobs are registered explicitly when a phase needs them, so the
  // third argument (pre-parsed cron items) is an empty list rather than a file lookup.
  const runner = await run(
    {
      pgPool: queuePool,
      schema: JOB_SCHEMA,
      concurrency: config.concurrency,
      pollInterval: config.pollIntervalMs,
      noHandleSignals: true,
      logger: graphileLogger(log),
      taskList: buildTaskList(PRODUCTION_JOBS, {
        db,
        logger: log,
        effects: { mail: createSmtpTransport(config.mail), baseUrl: config.mail.baseUrl },
      }),
    },
    undefined,
    [],
  );
  log.info(
    { jobs: PRODUCTION_JOBS.map((j) => j.name), concurrency: config.concurrency },
    'worker: started',
  );

  const heartbeatFile = config.heartbeatFile ?? join(tmpdir(), 'stockwise-worker.heartbeat');
  const beat = async () => {
    try {
      await sql`select 1`.execute(db);
      await writeFile(heartbeatFile, new Date().toISOString());
    } catch (err) {
      log.warn({ err }, 'worker: heartbeat failed');
    }
  };
  await beat();
  const heartbeat = setInterval(() => void beat(), 10_000);

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    clearInterval(heartbeat);
    log.info({ signal }, 'worker: shutting down');
    try {
      await runner.stop();
      await queuePool.end();
      await db.destroy();
      process.exit(0);
    } catch (err) {
      log.error({ err }, 'worker: error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  runner.promise.catch((err: unknown) => {
    log.fatal({ err }, 'worker: runner stopped unexpectedly');
    process.exit(1);
  });
}

main().catch((error: unknown) => {
  process.stderr.write(`Fatal worker startup error: ${String(error)}\n`);
  process.exit(1);
});
