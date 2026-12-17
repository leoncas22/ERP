import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createDatabaseProbe, createDb } from '../src/db.js';

/**
 * Integration tests against a real PostgreSQL. Set TEST_DATABASE_URL to run them
 * (CI always sets it; see .github/workflows/ci.yml). REQUIRE_DB_TESTS=1 turns a
 * missing URL into a failure instead of a skip.
 */
const url = process.env.TEST_DATABASE_URL;
if (!url && process.env.REQUIRE_DB_TESTS === '1') {
  throw new Error('TEST_DATABASE_URL must be set when REQUIRE_DB_TESTS=1');
}

describe.skipIf(!url)('PostgreSQL connectivity (integration)', () => {
  const db = createDb(url ?? 'postgres://unused');
  afterAll(async () => {
    await db.destroy();
  });

  it('probe reports the database as up', async () => {
    const result = await createDatabaseProbe(db, 2000).check();
    expect(result.status).toBe('up');
  });

  it('/api/v1/ready returns 200 against a real database', async () => {
    const app = buildApp({
      config: { logLevel: 'silent', version: 'it' },
      logger: false,
      probe: createDatabaseProbe(db, 2000),
    });
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' });
    await app.close();
    expect(res.statusCode).toBe(200);
  });

  it('/api/v1/ready returns 503 when the database is unreachable', async () => {
    // Port 1 is reserved and closed: the connection is refused quickly.
    // secret-scan:allow on the next line: unreachable dummy credentials, port 1 is closed.
    const deadDb = createDb('postgres://nobody:nothing@127.0.0.1:1/none'); // secret-scan:allow
    const app = buildApp({
      config: { logLevel: 'silent', version: 'it' },
      logger: false,
      probe: createDatabaseProbe(deadDb, 2000),
    });
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' });
    await app.close();
    await deadDb.destroy();
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ status: 'not_ready' });
  });

  // Regression: the API process crashed (unhandled pool 'error' event) when PostgreSQL
  // terminated idle connections during a database stop. Found in P0.1 browser verification.
  it('survives server-side termination of idle connections and recovers', async () => {
    const appName = `stockwise-it-${process.pid}-${Date.now()}`;
    const errors: Error[] = [];
    const victim = createDb(url ?? '', {
      applicationName: appName,
      onIdleClientError: (e) => errors.push(e),
    });
    try {
      // Open a pooled connection and leave it idle.
      expect((await createDatabaseProbe(victim, 2000).check()).status).toBe('up');

      // Terminate it from another session, as a server stop or restart would.
      const killed = await sql<{ n: number }>`
        select count(pg_terminate_backend(pid))::int as n
        from pg_stat_activity where application_name = ${appName}`.execute(db);
      expect(killed.rows[0]?.n).toBeGreaterThanOrEqual(1);

      // Wait until the pool has received and handled the error event.
      for (let i = 0; i < 50 && errors.length === 0; i++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(errors.length).toBeGreaterThanOrEqual(1);

      // The pool discards the broken client and reconnects on the next query.
      expect((await createDatabaseProbe(victim, 2000).check()).status).toBe('up');
    } finally {
      await victim.destroy();
    }
  });
});
