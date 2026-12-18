import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import {
  bootstrapDatabase,
  ROLES,
  type RolePasswords,
  urlForRole,
} from '../../src/db/bootstrap.js';
import { grantJobRuntime, migrateJobSchema } from '../../src/db/job-schema.js';
import { migrateToLatest } from '../../src/db/migrate.js';

/**
 * Integration database harness (P0.2, extended in P0.3). Runs once per `vitest run`.
 *
 * With TEST_DATABASE_URL (a superuser or CREATEROLE + CREATEDB connection to an
 * ISOLATED PostgreSQL, never a shared or production server), it:
 *   1. creates a fresh database stockwise_it_<random>;
 *   2. bootstraps the roles with random per-run passwords (the production code path);
 *   3. applies all migrations and the job schema as app_owner (the production code path);
 *   4. adds the test-only rls_probe fixture as app_owner;
 * then provides connection URLs to the test files and drops the database afterwards.
 */

export interface IntegrationDb {
  adminUrl: string;
  database: string;
  ownerUrl: string;
  runtimeUrl: string;
  platformUrl: string;
  passwords: RolePasswords;
}

declare module 'vitest' {
  export interface ProvidedContext {
    integrationDb: IntegrationDb | null;
  }
}

function connect(url: string): Kysely<unknown> {
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  pool.on('error', () => undefined);
  return new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const baseUrl = process.env.TEST_DATABASE_URL;
  if (!baseUrl) {
    project.provide('integrationDb', null);
    return () => Promise.resolve();
  }

  const database = `stockwise_it_${randomBytes(4).toString('hex')}`;
  const passwords: RolePasswords = {
    owner: randomBytes(24).toString('hex'),
    runtime: randomBytes(24).toString('hex'),
    platform: randomBytes(24).toString('hex'),
  };
  const server = connect(baseUrl);
  await sql.raw(`create database ${database}`).execute(server);

  const adminUrl = (() => {
    const u = new URL(baseUrl);
    u.pathname = `/${database}`;
    return u.toString();
  })();
  const admin = connect(adminUrl);
  await bootstrapDatabase(admin, database, passwords);
  await admin.destroy();

  const ownerUrl = urlForRole(adminUrl, ROLES.owner, passwords.owner);
  const owner = connect(ownerUrl);
  await migrateToLatest(owner);
  await migrateJobSchema(ownerUrl);
  await grantJobRuntime(owner);
  const probe = await readFile(new URL('./rls-probe.sql', import.meta.url), 'utf8');
  await sql.raw(probe).execute(owner);
  await owner.destroy();

  project.provide('integrationDb', {
    adminUrl,
    database,
    ownerUrl,
    runtimeUrl: urlForRole(adminUrl, ROLES.runtime, passwords.runtime),
    platformUrl: urlForRole(adminUrl, ROLES.platform, passwords.platform),
    passwords,
  });

  return async () => {
    await sql`select pg_terminate_backend(pid) from pg_stat_activity
              where datname = ${database} and pid <> pg_backend_pid()`.execute(server);
    await sql.raw(`drop database if exists ${database}`).execute(server);
    await server.destroy();
  };
}
