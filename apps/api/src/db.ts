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

/**
 * Business dates (`date` columns) stay `YYYY-MM-DD` strings (ADR-011, 10 §1). The default
 * parser would turn them into a Date at local midnight, which shifts with the server timezone.
 */
const DATE_OID = 1082;
const keepText = (value: string): string => value;
const typeParsers = {
  getTypeParser: (oid: number, format?: 'text' | 'binary'): unknown =>
    oid === DATE_OID && format !== 'binary'
      ? keepText
      : (pg.types.getTypeParser as (o: number, f?: string) => unknown)(oid, format),
};

/** A node-postgres pool with the project defaults (also handed to Graphile Worker). */
export function createPgPool(databaseUrl: string, opts: CreateDbOptions = {}): pg.Pool {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: opts.maxConnections ?? 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    application_name: opts.applicationName ?? 'stockwise-api',
    types: typeParsers,
  });
  pool.on('error', (error) => opts.onIdleClientError?.(error));
  // A connection can also fail while checked out between queries; without a listener that
  // error would crash the process. It is not logged here: an idle client's error is already
  // re-emitted (and logged) by the pool, and a busy client's error fails its pending query.
  // (Graphile Worker also requires both handlers on pools it is given.)
  pool.on('connect', (client) => {
    client.on('error', () => undefined);
  });
  return pool;
}

export function createDb<DB = Database>(
  databaseUrl: string,
  opts: CreateDbOptions = {},
): Kysely<DB> {
  return new Kysely<DB>({
    dialect: new PostgresDialect({ pool: createPgPool(databaseUrl, opts) }),
  });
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
