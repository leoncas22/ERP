import { randomBytes } from 'node:crypto';
import { type Kysely, sql } from 'kysely';
import { type Migration, type MigrationProvider, NO_MIGRATIONS } from 'kysely/migration';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDb } from '../src/db.js';
import type { Database } from '../src/db/schema.js';
import { establishTenantContext, withTenantTransaction } from '../src/db/tenant-context.js';
import { bootstrapDatabase, ROLES, urlForRole } from '../src/db/bootstrap.js';
import {
  createMigrator,
  MigrationError,
  migrateToLatest,
  migrateUpTo,
  MIGRATIONS_DIR,
  migrationStatus,
  SqlFileMigrationProvider,
} from '../src/db/migrate.js';
import { integrationDb, pgFailure, SQLSTATE } from './support/integration.js';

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
  '0006_rbac_and_organization_units',
  '0007_organization_management',
  '0008_users_and_invitations',
  '0009_password_reset',
  '0010_platform_administration',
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

  // ---- 0006: backfill of the interim privileged flag (09 §5.11; DB-16, DB-19) -----------

  /** A database at 0005 with two tenants, privileged and ordinary memberships (one disabled). */
  async function databaseAt0005(tag: string) {
    const { owner, adminUrl } = await freshDatabase(tag);
    await migrateUpTo(owner, '0005_iam_authentication');
    const platform = createDb(urlForRole(adminUrl, ROLES.platform, cfg.passwords.platform), {
      maxConnections: 1,
    });
    const runtime = createDb<Database>(urlForRole(adminUrl, ROLES.runtime, cfg.passwords.runtime), {
      maxConnections: 1,
    });
    open.push(platform, runtime);
    const tenants: string[] = [];
    for (const code of ['MIG-A', 'MIG-B']) {
      const t = await platform
        .insertInto('tenancy.tenants')
        .values({ code, name: code })
        .returning('id')
        .executeTakeFirstOrThrow();
      tenants.push(t.id);
    }
    const memberships: { tenant: string; id: string; privileged: boolean }[] = [];
    const add = async (tenant: string, privileged: boolean, status = 'ACTIVE') => {
      const identity = await runtime
        .insertInto('iam.identities')
        .values({
          email: `m-${randomBytes(4).toString('hex')}@example.test`,
          display_name: 'Migration test',
          password_hash: '$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const id = await withTenantTransaction(
        runtime,
        establishTenantContext(tenant, 'internal-harness'),
        async (tx) => {
          const r = await sql<{ id: string }>`
            insert into iam.memberships (identity_id, privileged, status)
            values (${identity.id}, ${privileged}, ${status}) returning id`.execute(tx);
          return r.rows[0]!.id;
        },
      );
      memberships.push({ tenant, id, privileged });
    };
    await add(tenants[0]!, true);
    await add(tenants[0]!, false);
    await add(tenants[1]!, true, 'DISABLED');
    await add(tenants[1]!, false);
    return { owner, adminUrl, runtime, tenants, memberships };
  }

  async function forced<DB>(db: Kysely<DB>, table: string): Promise<boolean | null> {
    const r = await sql<{ forced: boolean }>`
      select relforcerowsecurity as forced from pg_class
      where oid = to_regclass(${table})`.execute(db);
    return r.rows[0]?.forced ?? null;
  }

  async function auditCount<DB>(db: Kysely<DB>): Promise<number> {
    // The server connection is a superuser: it reads past RLS for verification only.
    const r = await sql<{ n: number }>`select count(*)::int as n from audit.audit_events`.execute(
      db,
    );
    return r.rows[0]!.n;
  }

  it('0006 maps every privileged membership to a tenant-scoped TO, audited as system:migration', async () => {
    const { owner, adminUrl, memberships } = await databaseAt0005('backfill');
    expect(await migrateToLatest(owner)).toEqual(EXPECTED.slice(5));

    const admin = createDb(adminUrl, { maxConnections: 1 });
    open.push(admin);
    const rows = await sql<{
      tenant_id: string;
      id: string;
      membership_id: string;
      role_code: string;
      scope_level: string;
      created_by: string | null;
    }>`select tenant_id, id, membership_id, role_code, scope_level, created_by
       from iam.role_assignments order by membership_id`.execute(admin);
    const privileged = memberships.filter((m) => m.privileged);
    expect(rows.rows.map((r) => r.membership_id).sort()).toEqual(
      privileged.map((m) => m.id).sort(),
    );
    for (const r of rows.rows) {
      expect(r).toMatchObject({ role_code: 'TO', scope_level: 'T', created_by: null });
      expect(r.tenant_id).toBe(privileged.find((m) => m.id === r.membership_id)!.tenant);
    }

    const audit = await sql<{
      tenant_id: string;
      actor_type: string;
      actor_id: string;
      action: string;
      target_type: string;
      target_id: string;
      correlation_id: string;
      changes: Record<string, unknown>;
      metadata: Record<string, unknown>;
    }>`select tenant_id, actor_type, actor_id, action, target_type, target_id, correlation_id,
              changes, metadata from audit.audit_events order by target_id`.execute(admin);
    expect(audit.rows).toHaveLength(rows.rows.length);
    for (const a of audit.rows) {
      const assignment = rows.rows.find((r) => r.id === a.target_id)!;
      expect(a).toMatchObject({
        tenant_id: assignment.tenant_id,
        actor_type: 'service',
        actor_id: 'system:migration',
        action: 'iam.role_assignment.created',
        target_type: 'iam.role_assignment',
        correlation_id: 'migration-0006',
        metadata: { reason: 'privileged_backfill' },
      });
      expect(a.changes).toEqual({
        membership_id: { after: assignment.membership_id },
        role_code: { after: 'TO' },
        scope_level: { after: 'T' },
      });
    }
  });

  it('0006 leaves FORCE row level security on, and the runtime can no longer set privileged (DB-16, DB-18)', async () => {
    const { owner, runtime, tenants, memberships } = await databaseAt0005('force');
    await migrateUpTo(owner, '0007_organization_management'); // 0008 drops the column
    for (const t of ['iam.memberships', 'audit.audit_events', 'iam.role_assignments']) {
      expect(await forced(owner, t), t).toBe(true);
    }
    // The owner, like every role, sees no tenant rows without a policy (FORCE in effect).
    const asOwner = await sql<{
      n: number;
    }>`select count(*)::int as n from iam.memberships`.execute(owner);
    expect(asOwner.rows[0]!.n).toBe(0);

    const m = memberships.find((x) => x.tenant === tenants[0] && !x.privileged)!;
    const failure = await pgFailure(
      withTenantTransaction(
        runtime,
        establishTenantContext(tenants[0]!, 'internal-harness'),
        (tx) => sql`update iam.memberships set privileged = true where id = ${m.id}`.execute(tx),
      ),
    );
    expect(failure.code).toBe(SQLSTATE.insufficientPrivilege);
  });

  it('a failure at any step of 0006 rolls the whole run back, with FORCE still on (DB-16)', async () => {
    const { owner, adminUrl } = await databaseAt0005('rollback');
    const admin = createDb(adminUrl, { maxConnections: 1 });
    open.push(admin);
    const real = await readFile(
      join(MIGRATIONS_DIR, '0006_rbac_and_organization_units.sql'),
      'utf8',
    );
    const auditBefore = await auditCount(admin);

    // Break 0006 at the most dangerous point: after the backfill, while FORCE is off.
    const anchor = 'alter table audit.audit_events force row level security;';
    expect(real.split(anchor)).toHaveLength(2);
    const broken = real.replace(anchor, `select 1 / 0;\n${anchor}`);
    const provider: MigrationProvider = {
      async getMigrations() {
        const m: Record<string, Migration> = await new SqlFileMigrationProvider().getMigrations();
        m['0006_rbac_and_organization_units'] = {
          up: async (db) => {
            await sql.raw(broken).execute(db);
          },
        };
        return m;
      },
    };
    await expect(migrateToLatest(owner, provider)).rejects.toBeInstanceOf(MigrationError);

    expect(await forced(owner, 'iam.memberships')).toBe(true);
    expect(await forced(owner, 'audit.audit_events')).toBe(true);
    expect(await forced(owner, 'iam.role_assignments')).toBeNull(); // table never committed
    expect(await forced(owner, 'tenancy.companies')).toBeNull();
    expect(await auditCount(admin)).toBe(auditBefore);
    const status = await migrationStatus(owner);
    expect(
      status.find((s) => s.name === '0006_rbac_and_organization_units')?.executedAt,
    ).toBeUndefined();
    const grant = await sql<{ ok: boolean }>`
      select has_column_privilege('app_runtime', 'iam.memberships', 'privileged', 'UPDATE') as ok`.execute(
      owner,
    );
    expect(grant.rows[0]!.ok).toBe(true); // the revoke rolled back too

    // A later migration in the same run failing also takes 0006 with it.
    const laterFailure: MigrationProvider = {
      async getMigrations() {
        const m: Record<string, Migration> = await new SqlFileMigrationProvider().getMigrations();
        m['9999_broken'] = {
          up: async (db) => {
            await sql`select 1 / 0`.execute(db);
          },
        };
        return m;
      },
    };
    await expect(migrateToLatest(owner, laterFailure)).rejects.toBeInstanceOf(MigrationError);
    expect(await forced(owner, 'iam.role_assignments')).toBeNull();
    expect(await forced(owner, 'iam.memberships')).toBe(true);

    // The real migration then applies.
    expect(await migrateToLatest(owner)).toEqual([
      '0006_rbac_and_organization_units',
      '0007_organization_management',
      '0008_users_and_invitations',
      '0009_password_reset',
      '0010_platform_administration',
    ]);
    expect(await forced(owner, 'iam.memberships')).toBe(true);
  });

  it('0008 drops the interim flag and keeps memberships and their roles (DB-18)', async () => {
    const { owner, adminUrl, memberships } = await databaseAt0005('contract');
    await migrateToLatest(owner);
    const admin = createDb(adminUrl, { maxConnections: 1 });
    open.push(admin);
    const column = await sql`
      select 1 from information_schema.columns
      where table_schema = 'iam' and table_name = 'memberships' and column_name = 'privileged'`.execute(
      admin,
    );
    expect(column.rows).toEqual([]);
    const kept = await sql<{ id: string; status: string; version: number }>`
      select id, status, version from iam.memberships`.execute(admin);
    expect(kept.rows.map((r) => r.id).sort()).toEqual(memberships.map((m) => m.id).sort());
    expect(kept.rows.every((r) => r.version === 1)).toBe(true);
    const owners = await sql<{ n: number }>`
      select count(*)::int as n from iam.role_assignments where role_code = 'TO'`.execute(admin);
    expect(owners.rows[0]!.n).toBe(memberships.filter((m) => m.privileged).length);
    for (const t of [
      'iam.memberships',
      'iam.invitations',
      'iam.invitation_roles',
      'tenancy.tenant_security_settings',
    ]) {
      expect(await forced(owner, t), t).toBe(true);
    }
  });

  it('0007 gives existing companies the SD-04 numbering defaults and locks the base currency after posting', async () => {
    const { owner, adminUrl, runtime, tenants } = await databaseAt0005('numbering');
    await migrateUpTo(owner, '0006_rbac_and_organization_units');
    const companies: string[] = [];
    for (const [tenant, code] of [
      [tenants[0]!, 'MIG-ONE'],
      [tenants[0]!, 'MIG-TWO'],
      [tenants[1]!, 'MIG-ONE'],
    ] as const) {
      const id = await withTenantTransaction(
        runtime,
        establishTenantContext(tenant, 'internal-harness'),
        async (tx) => {
          const r = await sql<{ id: string }>`
            insert into tenancy.companies (code, name) values (${code}, ${code}) returning id`.execute(
            tx,
          );
          return r.rows[0]!.id;
        },
      );
      companies.push(id);
    }
    await migrateToLatest(owner);

    expect(await forced(owner, 'tenancy.companies')).toBe(true);
    expect(await forced(owner, 'tenancy.numbering_settings')).toBe(true);
    expect(await forced(owner, 'tenancy.document_prefixes')).toBe(true);
    expect(await forced(owner, 'tenancy.tax_business_locations')).toBe(true);

    const admin = createDb(adminUrl, { maxConnections: 1 });
    open.push(admin);
    const settings = await sql<{ company_id: string; prefixes: number; po: string }>`
      select s.company_id, count(p.*)::int as prefixes,
             max(p.prefix) filter (where p.document_type = 'PURCHASE_ORDER') as po
      from tenancy.numbering_settings s
      join tenancy.document_prefixes p using (tenant_id, company_id)
      group by s.company_id`.execute(admin);
    expect(settings.rows.map((r) => r.company_id).sort()).toEqual([...companies].sort());
    expect(settings.rows.every((r) => r.prefixes === 22 && r.po === 'PO')).toBe(true);
    const defaults = await sql<{ base_currency: string; locale: string; timezone: string }>`
      select distinct base_currency, locale, timezone from tenancy.companies`.execute(admin);
    expect(defaults.rows).toEqual([
      { base_currency: 'IDR', locale: 'id-ID', timezone: 'Asia/Jakarta' },
    ]);

    // D-03: once posted, the database itself refuses a base currency change.
    await sql`update tenancy.companies set first_posted_at = now() where id = ${companies[0]!}`.execute(
      admin,
    );
    const locked = await pgFailure(
      withTenantTransaction(
        runtime,
        establishTenantContext(tenants[0]!, 'internal-harness'),
        (tx) =>
          sql`update tenancy.companies set base_currency = 'USD' where id = ${companies[0]!}`.execute(
            tx,
          ),
      ),
    );
    expect(locked.code).toBe(SQLSTATE.checkViolation);
    expect(locked.message).toMatch(/base currency is locked/);
    // One head-office Tax Business Location per company, whatever the service checks.
    const secondHeadOffice = await pgFailure(
      withTenantTransaction(
        runtime,
        establishTenantContext(tenants[0]!, 'internal-harness'),
        (tx) =>
          sql`insert into tenancy.tax_business_locations
                (company_id, code, name, nitku, is_head_office)
              values (${companies[0]!}, 'TKU-A', 'A', '1111111111111111000000', true),
                     (${companies[0]!}, 'TKU-B', 'B', '1111111111111111000001', true)`.execute(tx),
      ),
    );
    expect(secondHeadOffice.code).toBe(SQLSTATE.uniqueViolation);
    expect(secondHeadOffice.message).toMatch(/tax_business_locations_one_head_office/);
    await withTenantTransaction(
      runtime,
      establishTenantContext(tenants[0]!, 'internal-harness'),
      (tx) =>
        sql`update tenancy.companies set base_currency = 'USD' where id = ${companies[1]!}`.execute(
          tx,
        ),
    );
    // The posting marker is not the runtime's to set.
    const marker = await pgFailure(
      withTenantTransaction(
        runtime,
        establishTenantContext(tenants[0]!, 'internal-harness'),
        (tx) =>
          sql`update tenancy.companies set first_posted_at = null where id = ${companies[0]!}`.execute(
            tx,
          ),
      ),
    );
    expect(marker.code).toBe(SQLSTATE.insufficientPrivilege);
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
