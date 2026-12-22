import { randomBytes } from 'node:crypto';
import { type Kysely, sql } from 'kysely';
import { type Migration, type MigrationProvider, NO_MIGRATIONS } from 'kysely/migration';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../src/db.js';
import { bootstrapDatabase, ROLES, urlForRole } from '../src/db/bootstrap.js';
import {
  createMigrator,
  MigrationError,
  migrateToLatest,
  migrateUpTo,
  migrationStatus,
  SqlFileMigrationProvider,
} from '../src/db/migrate.js';
import { integrationDb } from './support/integration.js';

/**
 * Migration verification on fresh, isolated databases (docs/09-database-design.md §7):
 * clean install, stepwise upgrade with data, atomic failure and forward-only behavior.
 */

const it_db = integrationDb();
const EXPECTED = [
  '0001_foundation_schemas_and_tenant_context',
  '0002_tenant_registry',
  '0003_idempotency_records',
  '0004_audit_events',
  '0005_iam_authentication',
];

describe.skipIf(!it_db)('migrations (real PostgreSQL, app_owner role)', () => {
  const cfg = it_db!;
  let server: ReturnType<typeof createDb>;
  const created: string[] = [];
  const open: { destroy(): Promise<void> }[] = [];

  /** A brand-new empty database, bootstrapped exactly as in production. */
  async function freshDatabase(tag: string): Promise<{ owner: Kysely<unknown>; adminUrl: string }> {
    const name = `${cfg.database}_${tag}_${randomBytes(2).toString('hex')}`;
    await sql.raw(`create database ${name}`).execute(server);
    created.push(name);
    const u = new URL(cfg.adminUrl);
    u.pathname = `/${name}`;
    const adminUrl = u.toString();
    const admin = createDb(adminUrl, { maxConnections: 1 });
    await bootstrapDatabase(admin, name, cfg.passwords);
    await admin.destroy();
    const owner = createDb<unknown>(urlForRole(adminUrl, ROLES.owner, cfg.passwords.owner), {
      maxConnections: 1,
    });
    open.push(owner);
    return { owner, adminUrl };
  }

  async function schemas(db: Kysely<unknown>): Promise<string[]> {
    const r = await sql<{ nspname: string }>`
      select nspname from pg_namespace where nspname in ('audit', 'iam', 'kernel', 'tenancy') order by 1`.execute(
      db,
    );
    return r.rows.map((x) => x.nspname);
  }

  beforeAll(() => {
    server = createDb(cfg.adminUrl, { applicationName: 'it-migrations-admin' });
  });

  afterAll(async () => {
    await Promise.all(open.map((d) => d.destroy()));
    for (const name of created) {
      await sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${name}`.execute(
        server,
      );
      await sql.raw(`drop database if exists ${name}`).execute(server);
    }
    await server.destroy();
  });

  it('clean install applies every migration in order, and a re-run is a no-op', async () => {
    const { owner } = await freshDatabase('clean');
    expect(await migrateToLatest(owner)).toEqual(EXPECTED);
    expect(await migrateToLatest(owner)).toEqual([]);
    const status = await migrationStatus(owner);
    expect(status.map((s) => s.name)).toEqual(EXPECTED);
    expect(status.every((s) => s.executedAt instanceof Date)).toBe(true);
    expect(await schemas(owner)).toEqual(['audit', 'iam', 'kernel', 'tenancy']);
  });

  it('upgrades stepwise and keeps existing data', async () => {
    const { owner, adminUrl } = await freshDatabase('upgrade');
    expect(await migrateUpTo(owner, '0002_tenant_registry')).toEqual(EXPECTED.slice(0, 2));
    const tableBefore = await sql`select to_regclass('kernel.idempotency_records') as t`.execute(
      owner,
    );
    expect(tableBefore.rows[0]).toEqual({ t: null });

    const platform = createDb(urlForRole(adminUrl, ROLES.platform, cfg.passwords.platform), {
      maxConnections: 1,
    });
    open.push(platform);
    const tenant = await platform
      .insertInto('tenancy.tenants')
      .values({ code: 'UPGRADE-1', name: 'Before upgrade' })
      .returning('id')
      .executeTakeFirstOrThrow();

    expect(await migrateToLatest(owner)).toEqual(EXPECTED.slice(2));
    const after = await platform.selectFrom('tenancy.tenants').select(['id', 'code']).execute();
    expect(after).toEqual([{ id: tenant.id, code: 'UPGRADE-1' }]);
    const tableAfter =
      await sql`select to_regclass('kernel.idempotency_records')::text as t`.execute(owner);
    expect(tableAfter.rows[0]).toEqual({ t: 'kernel.idempotency_records' });
  });

  it('a failing migration rolls back the whole batch atomically; a forward fix then applies', async () => {
    const { owner } = await freshDatabase('atomic');
    const real = new SqlFileMigrationProvider();
    const broken: MigrationProvider = {
      async getMigrations() {
        const m: Record<string, Migration> = await real.getMigrations();
        m['9999_broken'] = {
          up: async (db) => {
            await sql`create table kernel.half_done (id int)`.execute(db);
            await sql`select 1 / 0`.execute(db);
          },
        };
        return m;
      },
    };
    await expect(migrateToLatest(owner, broken)).rejects.toBeInstanceOf(MigrationError);

    expect(await schemas(owner)).toEqual([]); // 0001-0005 and the half-done table rolled back
    expect((await migrationStatus(owner)).every((s) => s.executedAt === undefined)).toBe(true);

    expect(await migrateToLatest(owner)).toEqual(EXPECTED);
  });

  it('is forward-only: a rollback attempt fails loudly and changes nothing', async () => {
    const { owner } = await freshDatabase('fwd');
    await migrateToLatest(owner);
    const result = await createMigrator(owner).migrateTo(NO_MIGRATIONS);
    expect(String(result.error)).toMatch(/forward-only/);
    const status = await migrationStatus(owner);
    expect(status.every((s) => s.executedAt instanceof Date)).toBe(true);
    expect(await schemas(owner)).toEqual(['audit', 'iam', 'kernel', 'tenancy']);
  });

  it('the bootstrap creates the three roles with no elevated attributes', async () => {
    const r = await sql<{
      rolname: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolcreaterole: boolean;
    }>`
      select rolname, rolsuper, rolbypassrls, rolcreaterole from pg_roles
      where rolname in ('app_owner', 'app_runtime', 'app_platform') order by 1`.execute(server);
    expect(r.rows).toEqual([
      { rolname: 'app_owner', rolsuper: false, rolbypassrls: false, rolcreaterole: false },
      { rolname: 'app_platform', rolsuper: false, rolbypassrls: false, rolcreaterole: false },
      { rolname: 'app_runtime', rolsuper: false, rolbypassrls: false, rolcreaterole: false },
    ]);
  });
});
