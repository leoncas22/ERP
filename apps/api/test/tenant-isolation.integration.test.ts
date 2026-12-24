import { randomBytes, randomUUID } from 'node:crypto';
import { type Generated, type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Database } from '../src/db.js';
import { assertRuntimeRoleIsSafe, inspectRuntimeRole } from '../src/db/runtime-role.js';
import {
  establishTenantContext,
  type TenantContext,
  TenantContextError,
  withTenantTransaction,
} from '../src/db/tenant-context.js';
import { claimIdempotencyKey, completeIdempotencyKey } from '../src/kernel/idempotency.js';
import { getCurrentTenant, provisionTenant } from '../src/tenancy/tenant-registry.js';
import { integrationDb, pgFailure, SQLSTATE } from './support/integration.js';

/**
 * P0.2 tenant-isolation suite against a real PostgreSQL (docs/09-database-design.md §8).
 * Every assertion is about database behavior as the real runtime role sees it; nothing
 * is mocked. Tables: the production tables (tenancy.tenants, kernel.idempotency_records)
 * and the test-only rls_probe parent/child fixture that follows the same conventions.
 */

interface ProbeDb extends Database {
  'rls_probe.parents': { tenant_id: string; id: Generated<string>; label: string };
  'rls_probe.children': {
    tenant_id: string;
    id: Generated<string>;
    parent_id: string;
    label: string;
  };
}

const it_db = integrationDb();
const NO_CONTEXT = /tenant context is not set/;

describe.skipIf(!it_db)('tenant isolation (real PostgreSQL, app_runtime role)', () => {
  const cfg = it_db!;
  let platform: Kysely<Database>;
  let runtime: Kysely<ProbeDb>;
  let owner: Kysely<ProbeDb>;
  let admin: Kysely<ProbeDb>;
  let A: TenantContext;
  let B: TenantContext;
  const seed = { parentA: '', childA: '', parentB: '', childB: '' };

  const asA = <T>(fn: Parameters<typeof withTenantTransaction<T, ProbeDb>>[2]) =>
    withTenantTransaction(runtime, A, fn);
  const asB = <T>(fn: Parameters<typeof withTenantTransaction<T, ProbeDb>>[2]) =>
    withTenantTransaction(runtime, B, fn);

  beforeAll(async () => {
    platform = createDb(cfg.platformUrl, { applicationName: 'it-platform' });
    runtime = createDb<ProbeDb>(cfg.runtimeUrl, {
      applicationName: 'it-runtime',
    });
    owner = createDb<ProbeDb>(cfg.ownerUrl, { applicationName: 'it-owner' });
    admin = createDb<ProbeDb>(cfg.adminUrl, { applicationName: 'it-admin' });

    const suffix = randomBytes(3).toString('hex').toUpperCase();
    const ta = await provisionTenant(platform, { code: `ALPHA-${suffix}`, name: 'Tenant Alpha' });
    const tb = await provisionTenant(platform, { code: `BRAVO-${suffix}`, name: 'Tenant Bravo' });
    A = establishTenantContext(ta.id, 'internal-harness');
    B = establishTenantContext(tb.id, 'internal-harness');

    for (const [ctx, key] of [
      [A, 'A'],
      [B, 'B'],
    ] as const) {
      await withTenantTransaction(runtime, ctx, async (tx) => {
        const p = await tx
          .insertInto('rls_probe.parents')
          .values({ tenant_id: ctx.tenantId, label: `parent ${key}` })
          .returning('id')
          .executeTakeFirstOrThrow();
        const c = await tx
          .insertInto('rls_probe.children')
          .values({ tenant_id: ctx.tenantId, parent_id: p.id, label: `child ${key}` })
          .returning('id')
          .executeTakeFirstOrThrow();
        seed[`parent${key}`] = p.id;
        seed[`child${key}`] = c.id;
        await claimIdempotencyKey(tx, ctx, {
          actorId: randomUUID(),
          key: `seed-${key}`,
          request: { tenant: key },
        });
      });
    }
  });

  afterAll(async () => {
    await Promise.all([platform, runtime, owner, admin].map((d) => d?.destroy()));
  });

  describe('own-tenant access', () => {
    it('tenant A reads exactly its own records', async () => {
      const r = await asA(async (tx) => ({
        tenant: await getCurrentTenant(tx),
        parents: await tx.selectFrom('rls_probe.parents').select(['id', 'tenant_id']).execute(),
        children: await tx.selectFrom('rls_probe.children').select('id').execute(),
        keys: await tx.selectFrom('kernel.idempotency_records').select('tenant_id').execute(),
      }));
      expect(r.tenant.id).toBe(A.tenantId);
      expect(r.parents).toEqual([{ id: seed.parentA, tenant_id: A.tenantId }]);
      expect(r.children.map((c) => c.id)).toEqual([seed.childA]);
      expect(r.keys.length).toBeGreaterThan(0);
      expect(r.keys.every((k) => k.tenant_id === A.tenantId)).toBe(true);
    });

    it('tenant B reads exactly its own records', async () => {
      const r = await asB(async (tx) => ({
        tenant: await getCurrentTenant(tx),
        registry: await tx.selectFrom('tenancy.tenants').select('id').execute(),
        parents: await tx.selectFrom('rls_probe.parents').select('id').execute(),
        keys: await tx.selectFrom('kernel.idempotency_records').select('tenant_id').execute(),
      }));
      expect(r.tenant.id).toBe(B.tenantId);
      expect(r.registry).toEqual([{ id: B.tenantId }]); // the registry row of A is invisible
      expect(r.parents.map((p) => p.id)).toEqual([seed.parentB]);
      expect(r.keys.every((k) => k.tenant_id === B.tenantId)).toBe(true);
    });
  });

  describe('cross-tenant access is rejected', () => {
    it('A cannot read B records, by ID or by filtering on B tenant_id', async () => {
      const r = await asA(async (tx) => ({
        byId: await tx
          .selectFrom('rls_probe.parents')
          .selectAll()
          .where('id', '=', seed.parentB)
          .execute(),
        byTenant: await tx
          .selectFrom('rls_probe.children')
          .selectAll()
          .where('tenant_id', '=', B.tenantId)
          .execute(),
        registry: await tx
          .selectFrom('tenancy.tenants')
          .selectAll()
          .where('id', '=', B.tenantId)
          .execute(),
        keys: await tx
          .selectFrom('kernel.idempotency_records')
          .selectAll()
          .where('tenant_id', '=', B.tenantId)
          .execute(),
      }));
      expect(r).toEqual({ byId: [], byTenant: [], registry: [], keys: [] });
    });

    it('A cannot insert records that belong to B', async () => {
      const parent = await pgFailure(
        asA((tx) =>
          tx
            .insertInto('rls_probe.parents')
            .values({ tenant_id: B.tenantId, label: 'forged' })
            .execute(),
        ),
      );
      expect(parent.code).toBe(SQLSTATE.insufficientPrivilege);
      expect(parent.message).toMatch(/new row violates row-level security policy/);

      const key = await pgFailure(
        asA((tx) =>
          tx
            .insertInto('kernel.idempotency_records')
            .values({
              tenant_id: B.tenantId,
              actor_id: randomUUID(),
              idempotency_key: 'forged',
              request_fingerprint: 'a'.repeat(64),
            })
            .execute(),
        ),
      );
      expect(key.code).toBe(SQLSTATE.insufficientPrivilege);
      expect(key.message).toMatch(/row-level security/);
    });

    it('A cannot update or delete B records; B data is unchanged', async () => {
      const r = await asA(async (tx) => ({
        updated: await tx
          .updateTable('rls_probe.parents')
          .set({ label: 'hijacked' })
          .where('id', '=', seed.parentB)
          .executeTakeFirst(),
        deletedChild: await tx
          .deleteFrom('rls_probe.children')
          .where('id', '=', seed.childB)
          .executeTakeFirst(),
        updatedAll: await tx
          .updateTable('rls_probe.parents')
          .set({ label: 'parent A' })
          .where('tenant_id', '=', B.tenantId)
          .executeTakeFirst(),
      }));
      expect(r.updated.numUpdatedRows).toBe(0n);
      expect(r.deletedChild.numDeletedRows).toBe(0n);
      expect(r.updatedAll.numUpdatedRows).toBe(0n);

      const b = await asB(async (tx) => ({
        parent: await tx
          .selectFrom('rls_probe.parents')
          .select('label')
          .where('id', '=', seed.parentB)
          .execute(),
        child: await tx
          .selectFrom('rls_probe.children')
          .select('id')
          .where('id', '=', seed.childB)
          .execute(),
      }));
      expect(b.parent).toEqual([{ label: 'parent B' }]);
      expect(b.child).toHaveLength(1);
    });

    it('A cannot move its own row into tenant B (WITH CHECK)', async () => {
      const f = await pgFailure(
        asA((tx) =>
          tx
            .updateTable('rls_probe.parents')
            .set({ tenant_id: B.tenantId })
            .where('id', '=', seed.parentA)
            .execute(),
        ),
      );
      expect(f.code).toBe(SQLSTATE.insufficientPrivilege);
      expect(f.message).toMatch(/new row violates row-level security policy/);
    });

    it('a cross-tenant foreign-key reference is rejected by the composite key', async () => {
      // Foreign-key checks bypass RLS in PostgreSQL, so only the composite key
      // (tenant_id, parent_id) stops A from attaching a child to B's parent.
      const f = await pgFailure(
        asA((tx) =>
          tx
            .insertInto('rls_probe.children')
            .values({ tenant_id: A.tenantId, parent_id: seed.parentB, label: 'cross' })
            .execute(),
        ),
      );
      expect(f.code).toBe(SQLSTATE.foreignKeyViolation);
      expect(f.message).toMatch(/children_parent_fkey/);

      const repoint = await pgFailure(
        asA((tx) =>
          tx
            .updateTable('rls_probe.children')
            .set({ parent_id: seed.parentB })
            .where('id', '=', seed.childA)
            .execute(),
        ),
      );
      expect(repoint.code).toBe(SQLSTATE.foreignKeyViolation);
    });
  });

  describe('fail closed without tenant context', () => {
    it('reads and writes outside withTenantTransaction raise "tenant context is not set"', async () => {
      // Thunks, not promises: each query starts only when awaited (no unhandled rejections).
      const reads = [
        () => runtime.selectFrom('rls_probe.parents').selectAll().execute(),
        () => runtime.selectFrom('kernel.idempotency_records').selectAll().execute(),
        () => runtime.selectFrom('tenancy.tenants').selectAll().execute(),
      ];
      for (const q of reads) {
        const f = await pgFailure(q());
        expect(f.code).toBe(SQLSTATE.insufficientPrivilege);
        expect(f.message).toMatch(NO_CONTEXT);
      }
      const write = await pgFailure(
        runtime
          .insertInto('rls_probe.parents')
          .values({ tenant_id: A.tenantId, label: 'x' })
          .execute(),
      );
      expect(write.message).toMatch(NO_CONTEXT);
    });

    it('an empty or malformed context value also fails', async () => {
      const empty = await pgFailure(
        runtime.transaction().execute(async (tx) => {
          await sql`select set_config('app.tenant_id', '', true)`.execute(tx);
          return tx.selectFrom('rls_probe.parents').selectAll().execute();
        }),
      );
      expect(empty.message).toMatch(NO_CONTEXT);

      const garbage = await pgFailure(
        runtime.transaction().execute(async (tx) => {
          await sql`select set_config('app.tenant_id', 'not-a-uuid', true)`.execute(tx);
          return tx.selectFrom('rls_probe.parents').selectAll().execute();
        }),
      );
      expect(garbage.code).toBe(SQLSTATE.invalidTextRepresentation);
    });

    it('withTenantTransaction rejects unknown tenants, malformed IDs and forged contexts', async () => {
      const unknown = establishTenantContext(randomUUID(), 'internal-harness');
      await expect(
        withTenantTransaction(runtime, unknown, () => Promise.resolve('ran')),
      ).rejects.toMatchObject({
        code: 'TENANT_NOT_FOUND',
      });
      expect(() => establishTenantContext("x' or '1'='1", 'internal-harness')).toThrow(
        TenantContextError,
      );
      // A structurally identical object that trusted code did not issue (e.g. from request JSON).
      const forged = JSON.parse(JSON.stringify(A)) as TenantContext;
      await expect(
        withTenantTransaction(runtime, forged, () => Promise.resolve('ran')),
      ).rejects.toMatchObject({
        code: 'UNTRUSTED_CONTEXT',
      });
    });
  });

  describe('context lifecycle and connection pooling', () => {
    it('switches tenants correctly between transactions on the same connection', async () => {
      const single = createDb<ProbeDb>(cfg.runtimeUrl, { maxConnections: 1 });
      try {
        const look = (ctx: TenantContext) =>
          withTenantTransaction(single, ctx, async (tx) => ({
            pid: (await sql<{ pid: number }>`select pg_backend_pid() as pid`.execute(tx)).rows[0]!
              .pid,
            parents: (await tx.selectFrom('rls_probe.parents').select('id').execute()).map(
              (p) => p.id,
            ),
          }));
        const a1 = await look(A);
        const b1 = await look(B);
        const a2 = await look(A);
        expect(new Set([a1.pid, b1.pid, a2.pid]).size).toBe(1); // one physical connection
        expect(a1.parents).toEqual([seed.parentA]);
        expect(b1.parents).toEqual([seed.parentB]);
        expect(a2.parents).toEqual([seed.parentA]);
      } finally {
        await single.destroy();
      }
    });

    it('a pooled connection carries no context after commit or rollback', async () => {
      const single = createDb<ProbeDb>(cfg.runtimeUrl, { maxConnections: 1 });
      const setting = async () =>
        (
          await sql<{ v: string | null; pid: number }>`
            select current_setting('app.tenant_id', true) as v, pg_backend_pid() as pid`.execute(
            single,
          )
        ).rows[0]!;
      try {
        const inside = await withTenantTransaction(
          single,
          A,
          async (tx) =>
            (
              await sql<{ v: string; pid: number }>`
            select current_setting('app.tenant_id', true) as v, pg_backend_pid() as pid`.execute(tx)
            ).rows[0]!,
        );
        expect(inside.v).toBe(A.tenantId);

        const afterCommit = await setting();
        expect(afterCommit.pid).toBe(inside.pid);
        expect(afterCommit.v ?? '').toBe('');
        expect(
          (await pgFailure(single.selectFrom('rls_probe.parents').selectAll().execute())).message,
        ).toMatch(NO_CONTEXT);

        await expect(
          withTenantTransaction(single, B, () => Promise.reject(new Error('use case failed'))),
        ).rejects.toThrow('use case failed');
        const afterRollback = await setting();
        expect(afterRollback.pid).toBe(inside.pid);
        expect(afterRollback.v ?? '').toBe('');
      } finally {
        await single.destroy();
      }
    });

    it('concurrent transactions of different tenants never see each other', async () => {
      const pool = createDb<ProbeDb>(cfg.runtimeUrl, { maxConnections: 4 });
      try {
        const runs = Array.from({ length: 24 }, (_, i) => (i % 2 === 0 ? A : B)).map((ctx) =>
          withTenantTransaction(pool, ctx, async (tx) => {
            await sql`select pg_sleep(0.01)`.execute(tx);
            const rows = await tx.selectFrom('rls_probe.parents').select('tenant_id').execute();
            const v = (
              await sql<{ v: string }>`select current_setting('app.tenant_id') as v`.execute(tx)
            ).rows[0]!.v;
            return { expected: ctx.tenantId, v, tenants: rows.map((r) => r.tenant_id) };
          }),
        );
        for (const r of await Promise.all(runs)) {
          expect(r.v).toBe(r.expected);
          expect(r.tenants).toEqual([r.expected]);
        }
      } finally {
        await pool.destroy();
      }
    });
  });

  describe('the runtime role cannot bypass RLS', () => {
    it('is not a superuser, has no BYPASSRLS, owns nothing and passes the startup self-check', async () => {
      const report = await inspectRuntimeRole(runtime);
      expect(report).toEqual({
        role: 'app_runtime',
        superuser: false,
        bypassRls: false,
        ownedSchemas: 0,
        ownedRelations: 0,
        privilegedMemberships: [],
      });
      await expect(assertRuntimeRoleIsSafe(runtime)).resolves.toMatchObject({
        role: 'app_runtime',
      });
    });

    it('cannot switch row security off', async () => {
      const f = await pgFailure(
        withTenantTransaction(runtime, A, async (tx) => {
          await sql`set local row_security = off`.execute(tx);
          return tx.selectFrom('rls_probe.parents').selectAll().execute();
        }),
      );
      expect(f.code).toBe(SQLSTATE.insufficientPrivilege);
      expect(f.message).toMatch(/would be affected by row-level security policy/);
    });

    it('cannot disable RLS, drop policies, assume the owner role or create objects', async () => {
      const attempts: [string, RegExp][] = [
        ['alter table rls_probe.parents disable row level security', /must be owner/],
        ['alter table kernel.idempotency_records no force row level security', /must be owner/],
        ['drop policy tenant_isolation on kernel.idempotency_records', /must be owner/],
        ['set role app_owner', /permission denied/],
        ['create table kernel.sneaky (id int)', /permission denied for schema/],
        ['create schema sneaky', /permission denied for database/],
        [
          'create or replace function kernel.current_tenant_id() returns uuid language sql as $$ select null::uuid $$',
          /must be owner|permission denied/,
        ],
      ];
      for (const [stmt, expected] of attempts) {
        const f = await pgFailure(sql.raw(stmt).execute(runtime));
        expect(f.code, stmt).toBe(SQLSTATE.insufficientPrivilege);
        expect(f.message, stmt).toMatch(expected);
      }
    });

    it('has no DELETE on idempotency records and cannot rewrite their tenant_id', async () => {
      const del = await pgFailure(
        asA((tx) =>
          tx.deleteFrom('kernel.idempotency_records').where('tenant_id', '=', A.tenantId).execute(),
        ),
      );
      expect(del.code).toBe(SQLSTATE.insufficientPrivilege);
      expect(del.message).toMatch(/permission denied for table idempotency_records/);

      const move = await pgFailure(
        asA((tx) =>
          tx.updateTable('kernel.idempotency_records').set({ tenant_id: B.tenantId }).execute(),
        ),
      );
      expect(move.code).toBe(SQLSTATE.insufficientPrivilege);
      expect(move.message).toMatch(/permission denied/);
    });
  });

  describe('migration, runtime and platform privileges are separated', () => {
    it('app_owner owns every application object and is neither superuser nor BYPASSRLS', async () => {
      const r = await sql<{
        rolsuper: boolean;
        rolbypassrls: boolean;
        foreign_owned: number;
        owned: number;
      }>`
        select o.rolsuper, o.rolbypassrls,
          (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname in ('kernel', 'tenancy', 'migration') and c.relowner <> o.oid) as foreign_owned,
          (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname in ('kernel', 'tenancy', 'migration') and c.relowner = o.oid) as owned
        from pg_roles o where o.rolname = 'app_owner'`.execute(admin);
      expect(r.rows[0]).toMatchObject({ rolsuper: false, rolbypassrls: false, foreign_owned: 0 });
      expect(r.rows[0]!.owned).toBeGreaterThan(0);
    });

    it('no role can assume another: runtime and platform are members of nothing', async () => {
      const r = await sql<{ member: string; of: string }>`
        select m.rolname as member, g.rolname as of from pg_auth_members am
        join pg_roles m on m.oid = am.member join pg_roles g on g.oid = am.roleid
        where m.rolname in ('app_owner', 'app_runtime', 'app_platform')`.execute(admin);
      expect(r.rows).toEqual([]);
    });

    it('the self-check rejects the owner and a superuser as runtime roles', async () => {
      await expect(assertRuntimeRoleIsSafe(owner)).rejects.toThrow(/owns \d+ schema/);
      await expect(assertRuntimeRoleIsSafe(owner)).rejects.toThrow(
        /role app_owner must not be used as the runtime role/,
      );
      await expect(assertRuntimeRoleIsSafe(admin)).rejects.toThrow(/superuser/);
      // P0.3 (PO §4): app_platform owns nothing, yet is never the ordinary application role.
      await expect(assertRuntimeRoleIsSafe(platform)).rejects.toThrow(
        /role app_platform must not be used as the runtime role/,
      );
    });

    it('FORCE RLS applies to the owner too: without a policy it sees no tenant rows', async () => {
      const r = await sql<{
        n: number;
      }>`select count(*)::int as n from kernel.idempotency_records`.execute(owner);
      expect(r.rows[0]!.n).toBe(0);
      const total = await sql<{
        n: number;
      }>`select count(*)::int as n from kernel.idempotency_records`.execute(admin);
      expect(total.rows[0]!.n).toBeGreaterThanOrEqual(2); // rows exist (superuser view)
    });

    it('app_platform manages the registry but cannot read tenant-owned tables', async () => {
      const all = await platform.selectFrom('tenancy.tenants').select('id').execute();
      expect(all.map((t) => t.id)).toEqual(expect.arrayContaining([A.tenantId, B.tenantId]));
      const keys = await pgFailure(
        platform.selectFrom('kernel.idempotency_records').selectAll().execute(),
      );
      expect(keys.code).toBe(SQLSTATE.insufficientPrivilege);
      expect(keys.message).toMatch(/permission denied for table idempotency_records/);
      const probe = await pgFailure(sql`select * from rls_probe.parents`.execute(platform));
      expect(probe.message).toMatch(/permission denied for schema rls_probe/);
      const del = await pgFailure(
        platform.deleteFrom('tenancy.tenants').where('id', '=', A.tenantId).execute(),
      );
      expect(del.message).toMatch(/permission denied for table tenants/);
    });

    it('the runtime role cannot provision or modify tenants', async () => {
      const ins = await pgFailure(
        asA((tx) =>
          tx.insertInto('tenancy.tenants').values({ code: 'EVIL-1', name: 'x' }).execute(),
        ),
      );
      expect(ins.message).toMatch(/permission denied for table tenants/);
      const upd = await pgFailure(
        asA((tx) => tx.updateTable('tenancy.tenants').set({ name: 'Renamed' }).execute()),
      );
      expect(upd.message).toMatch(/permission denied for table tenants/);
      // Activation is the exception (0010), and only with an active Owner.
      const early = await pgFailure(
        asA((tx) => tx.updateTable('tenancy.tenants').set({ status: 'ACTIVE' }).execute()),
      );
      expect(early.code).toBe(SQLSTATE.insufficientPrivilege);
      expect(early.message).toMatch(/row-level security policy/);
    });
  });

  describe('schema conformance (ADR-002 mandatory CI check)', () => {
    it('every table with a tenant_id column has RLS enabled and forced, with a tenant policy', async () => {
      const r = await sql<{
        table: string;
        enabled: boolean;
        forced: boolean;
        policies: number;
        tenant_policies: number;
      }>`
        select n.nspname || '.' || c.relname as table,
               c.relrowsecurity as enabled, c.relforcerowsecurity as forced,
               (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
               (select count(*)::int from pg_policy p where p.polrelid = c.oid
                  and pg_get_expr(p.polqual, p.polrelid) like '%kernel.current_tenant_id()%') as tenant_policies
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p')
          and n.nspname not in ('pg_catalog', 'information_schema')
          and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
        order by 1`.execute(admin);
      expect(r.rows.map((t) => t.table)).toEqual(
        expect.arrayContaining([
          'audit.audit_events',
          'iam.invitation_roles',
          'iam.invitations',
          'iam.memberships',
          'iam.role_assignments',
          'kernel.idempotency_records',
          'rls_probe.children',
          'rls_probe.parents',
          'tenancy.branches',
          'tenancy.business_units',
          'tenancy.companies',
          'tenancy.document_prefixes',
          'tenancy.numbering_settings',
          'tenancy.tax_business_locations',
          'tenancy.tenant_security_settings',
          'tenancy.warehouses',
        ]),
      );
      for (const t of r.rows) {
        expect(t, t.table).toMatchObject({ enabled: true, forced: true });
        expect(t.tenant_policies, t.table).toBeGreaterThanOrEqual(1);
      }
    });

    it('the tenant registry itself has RLS enabled and forced', async () => {
      const r = await sql<{ enabled: boolean; forced: boolean }>`
        select relrowsecurity as enabled, relforcerowsecurity as forced
        from pg_class where oid = 'tenancy.tenants'::regclass`.execute(admin);
      expect(r.rows[0]).toEqual({ enabled: true, forced: true });
    });

    it('every foreign key between tenant-owned tables includes tenant_id on both sides', async () => {
      const r = await sql<{ name: string; from_cols: string[]; to_cols: string[] }>`
        select con.conname as name,
          array(select a.attname::text from unnest(con.conkey) k join pg_attribute a
                on a.attrelid = con.conrelid and a.attnum = k) as from_cols,
          array(select a.attname::text from unnest(con.confkey) k join pg_attribute a
                on a.attrelid = con.confrelid and a.attnum = k) as to_cols
        from pg_constraint con
        where con.contype = 'f'
          and exists (select 1 from pg_attribute a where a.attrelid = con.conrelid and a.attname = 'tenant_id')
          and exists (select 1 from pg_attribute a where a.attrelid = con.confrelid and a.attname = 'tenant_id')`.execute(
        admin,
      );
      expect(r.rows.length).toBeGreaterThanOrEqual(1);
      for (const fk of r.rows) {
        expect(fk.from_cols, fk.name).toContain('tenant_id');
        expect(fk.to_cols, fk.name).toContain('tenant_id');
      }
    });
  });

  describe('idempotency store (SD-06, AI-02) under tenant isolation', () => {
    it('claims, replays, detects payload reuse and keeps keys per tenant', async () => {
      const actorId = randomUUID();
      const request = { amount: '10.00', lines: [1, 2] };

      const first = await asA((tx) => claimIdempotencyKey(tx, A, { actorId, key: 'k-1', request }));
      expect(first.kind).toBe('claimed');
      const pending = await asA((tx) =>
        claimIdempotencyKey(tx, A, {
          actorId,
          key: 'k-1',
          request: { lines: [1, 2], amount: '10.00' },
        }),
      );
      expect(pending.kind).toBe('in_progress'); // key order does not change the fingerprint

      await asA((tx) =>
        completeIdempotencyKey(tx, A, (first as { recordId: string }).recordId, {
          status: 201,
          body: { id: 'doc-1' },
        }),
      );
      const replay = await asA((tx) =>
        claimIdempotencyKey(tx, A, { actorId, key: 'k-1', request }),
      );
      expect(replay).toEqual({
        kind: 'replay',
        responseStatus: 201,
        responseBody: { id: 'doc-1' },
      });

      const reused = await asA((tx) =>
        claimIdempotencyKey(tx, A, { actorId, key: 'k-1', request: { amount: '99.00' } }),
      );
      expect(reused).toEqual({ kind: 'key_reused' });

      // The same actor ID and key in tenant B is a different record.
      const otherTenant = await asB((tx) =>
        claimIdempotencyKey(tx, B, { actorId, key: 'k-1', request }),
      );
      expect(otherTenant.kind).toBe('claimed');
    });
  });
});
