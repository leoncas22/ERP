import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import {
  bootstrapDatabase,
  ROLES,
  type RolePasswords,
  urlForRole,
} from '../../src/db/bootstrap.js';
import { grantJobRuntime, migrateJobSchema } from '../../src/db/job-schema.js';
import { migrateToLatest } from '../../src/db/migrate.js';

export interface IntegrationDb {
  adminUrl: string;
  database: string;
  ownerUrl: string;
  runtimeUrl: string;
  platformUrl: string;
  passwords: RolePasswords;
}

function connect(url: string): Kysely<unknown> {
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  pool.on('error', () => undefined);
  return new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });
}

/**
 * Creates a fresh database on the server of `serverUrl`, set up like production (roles,
 * migrations and job schema through the production code paths) plus the test-only rls_probe
 * fixture. `drop` removes it again. Roles belong to the whole server, so every database of a
 * run uses the same `passwords`.
 */
export async function createTestDatabase(
  serverUrl: string,
  passwords: RolePasswords,
): Promise<{ db: IntegrationDb; drop: () => Promise<void> }> {
  const database = `stockwise_it_${randomBytes(4).toString('hex')}`;
  const server = connect(serverUrl);
  const url = new URL(serverUrl);
  url.pathname = `/${database}`;
  const adminUrl = url.toString();
  // Suites run in parallel and the bootstrap alters the shared roles: one at a time.
  await server.connection().execute(async (conn) => {
    await sql`select pg_advisory_lock(hashtext('stockwise-test-bootstrap'))`.execute(conn);
    await sql.raw(`create database ${database}`).execute(conn);
    const admin = connect(adminUrl);
    await bootstrapDatabase(admin, database, passwords).finally(() => admin.destroy());
    await sql`select pg_advisory_unlock(hashtext('stockwise-test-bootstrap'))`.execute(conn);
  });

  const ownerUrl = urlForRole(adminUrl, ROLES.owner, passwords.owner);
  const owner = connect(ownerUrl);
  await migrateToLatest(owner);
  await migrateJobSchema(ownerUrl);
  await grantJobRuntime(owner);
  const probe = await readFile(new URL('./rls-probe.sql', import.meta.url), 'utf8');
  await sql.raw(probe).execute(owner);
  await owner.destroy();

  return {
    db: {
      adminUrl,
      database,
      ownerUrl,
      runtimeUrl: urlForRole(adminUrl, ROLES.runtime, passwords.runtime),
      platformUrl: urlForRole(adminUrl, ROLES.platform, passwords.platform),
      passwords,
    },
    async drop() {
      await sql`select pg_terminate_backend(pid) from pg_stat_activity
                where datname = ${database} and pid <> pg_backend_pid()`.execute(server);
      await sql.raw(`drop database if exists ${database}`).execute(server);
      await server.destroy();
    },
  };
}
