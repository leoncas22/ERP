import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import type { Database } from './db/schema.js';

export type { Database } from './db/schema.js';

export interface CreateDbOptions {
  /**
   * Called when an idle pooled connection fails (e.g. the server restarts or terminates it).
   * node-postgres emits these as 'error' events on the pool; without a listener Node treats
   * them as unhandled and the whole process exits. The pool discards the broken client and
   * opens a new one on the next query, so logging is the correct response.
   */
  onIdleClientError?: (error: Error) => void;
  applicationName?: string;
  /** Pool size; defaults to 10. Tests use 1 to prove context does not leak between uses. */
  maxConnections?: number;
}

export function createDb<DB = Database>(
  databaseUrl: string,
  opts: CreateDbOptions = {},
): Kysely<DB> {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: opts.maxConnections ?? 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    application_name: opts.applicationName ?? 'stockwise-api',
  });
  pool.on('error', (error) => opts.onIdleClientError?.(error));
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
}

export type DatabaseProbeResult =
  | { status: 'up'; latencyMs: number }
  | { status: 'down'; latencyMs: number; reason: 'timeout' | 'error'; error?: unknown };

export interface DatabaseProbe {
  check(): Promise<DatabaseProbeResult>;
}

/** Runs `select 1` with an upper time bound so readiness never hangs. */
export function createDatabaseProbe(db: Kysely<Database>, timeoutMs: number): DatabaseProbe {
  return {
    async check() {
      const started = performance.now();
      const elapsed = () => Math.round(performance.now() - started);
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), timeoutMs);
      });
      try {
        const outcome = await Promise.race([
          sql`select 1 as ok`.execute(db).then(() => 'ok' as const),
          timeout,
        ]);
        return outcome === 'ok'
          ? { status: 'up', latencyMs: elapsed() }
          : { status: 'down', latencyMs: elapsed(), reason: 'timeout' };
      } catch (error) {
        return { status: 'down', latencyMs: elapsed(), reason: 'error', error };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
