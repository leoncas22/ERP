import { randomBytes } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Secret } from 'otpauth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createPgPool } from '../src/db.js';
import { withIdentityTransaction } from '../src/db/identity-context.js';
import type { Database } from '../src/db/schema.js';
import { establishTenantContext, withTenantTransaction } from '../src/db/tenant-context.js';
import { parseKeyring } from '../src/iam/crypto.js';
import { loadAuthorizer } from '../src/iam/authorization.js';
import { hashPassword } from '../src/iam/password.js';
import { createMemoryLimiter } from '../src/iam/rate-limit.js';
import { assignRole, type ScopeRef } from '../src/iam/role-assignments.js';
import { AuthService } from '../src/iam/service.js';
import { totpCodeAt } from '../src/iam/totp.js';
import type { TenantRole } from '../src/iam/permissions.js';
import { SERVICE_IDENTITIES, serviceActor } from '../src/kernel/identity.js';
import {
  createBranch,
  createBusinessUnit,
  createCompany,
  createWarehouse,
} from '../src/tenancy/organization.js';
import { provisionTenant } from '../src/tenancy/tenant-registry.js';
import { Browser, errorCode, TEST_ORIGIN } from './support/browser.js';
import { integrationDb, pgFailure, SQLSTATE } from './support/integration.js';

/**
 * P0.5a RBAC core and organization units against real PostgreSQL, through the HTTP layer
 * (10 §3) and directly against the schema (09 §5.10–5.11). Covers the P0 forms of BT-01,
 * BT-02, BT-03, BT-04 and BT-07 on organization-unit reads (Q-07).
 */

const it_db = integrationDb();
const PASSWORD = `Synthetic pass ${randomBytes(6).toString('hex')} phrase`; // secret-scan:allow (random per run)
const seed = serviceActor(SERVICE_IDENTITIES.devSeed);
const CTX = { correlationId: 'rbac-test-harness' };

interface Org {
  tenant: string;
  c1: string;
  c2: string;
  ho1: string; // Head Office of C1
  b2: string; // second branch of C1
  ho2: string; // Head Office of C2
  w1: string; // C1 / HO
  w2: string; // C1 / B2
  w3: string; // C2 / HO
  bu1: string; // business unit of C1
}

describe.skipIf(!it_db)('RBAC core and organization units (real PostgreSQL)', () => {
  let pool: ReturnType<typeof createPgPool>;
  let runtime: Kysely<Database>;
  let owner: Kysely<Database>;
  let platform: Kysely<Database>;
  let app: ReturnType<typeof buildApp>;
  let A: Org;
  let B: Org;

  const asTenant = <T>(tenant: string, fn: Parameters<typeof withTenantTransaction<T>>[2]) =>
    withTenantTransaction(runtime, establishTenantContext(tenant, 'internal-harness'), fn);

  async function organization(tag: string): Promise<Org> {
    const tenant = (
      await provisionTenant(platform, {
        code: `${tag}-${randomBytes(3).toString('hex').toUpperCase()}`,
        name: `RBAC ${tag}`,
      })
    ).id;
    return asTenant(tenant, async (tx) => {
      const one = await createCompany(tx, seed, CTX, { code: 'C-ONE', name: 'Company One' });
      const two = await createCompany(tx, seed, CTX, { code: 'C-TWO', name: 'Company Two' });
      const b2 = await createBranch(tx, seed, CTX, one.companyId, {
        code: 'B-TWO',
        name: 'Branch 2',
      });
      return {
        tenant,
        c1: one.companyId,
        c2: two.companyId,
        ho1: one.headOfficeBranchId,
        b2,
        ho2: two.headOfficeBranchId,
        w1: await createWarehouse(tx, seed, CTX, one.headOfficeBranchId, {
          code: 'W-ONE',
          name: 'W1',
        }),
        w2: await createWarehouse(tx, seed, CTX, b2, { code: 'W-TWO', name: 'W2' }),
        w3: await createWarehouse(tx, seed, CTX, two.headOfficeBranchId, {
          code: 'W-THREE',
          name: 'W3',
        }),
        bu1: await createBusinessUnit(tx, seed, CTX, one.companyId, {
          code: 'BU-ONE',
          name: 'Retail',
        }),
      };
    });
  }

  /** An identity with one membership in `tenant` and the given roles. */
  async function member(tenant: string, seats: { role: TenantRole; scope: ScopeRef }[] = []) {
    const email = `r-${randomBytes(5).toString('hex')}@example.test`;
    const identity = await runtime
      .insertInto('iam.identities')
      .values({ email, display_name: 'RBAC User', password_hash: await hashPassword(PASSWORD) })
      .returning('id')
      .executeTakeFirstOrThrow();
    const membershipId = await asTenant(tenant, async (tx) => {
      const m = await tx
        .insertInto('iam.memberships')
        .values({ identity_id: identity.id })
        .returning('id')
        .executeTakeFirstOrThrow();
      for (const s of seats) {
        await assignRole(tx, seed, CTX, {
          membershipId: m.id,
          role: s.role,
          scope: s.scope,
          createdBy: null,
        });
      }
      return m.id;
    });
    return { id: identity.id, email, membershipId };
  }

  /** Signs in (enrolling TOTP when the role requires it) and returns a browser in the tenant. */
  async function browserFor(u: { email: string }, language?: string) {
    const b = new Browser(app);
    const res = await b.post('/api/v1/auth/sign-in', { email: u.email, password: PASSWORD });
    expect(res.statusCode).toBe(200);
    if (res.json<{ state: string }>().state === 'MFA_ENROLLMENT_REQUIRED') {
      const start = await b.post('/api/v1/auth/mfa/enrollment');
      const { secret } = start.json<{ secret: string }>();
      const code = totpCodeAt(Buffer.from(Secret.fromBase32(secret).buffer), Date.now());
      expect((await b.post('/api/v1/auth/mfa/enrollment/confirm', { code })).statusCode).toBe(200);
    }
    const get = (url: string, headers: Record<string, string> = {}) =>
      b.get(url, language ? { 'accept-language': language, ...headers } : headers);
    return { b, get };
  }

  async function deniedEvents(identityId: string) {
    return owner
      .selectFrom('audit.security_events')
      .select(['action', 'outcome', 'target_type', 'target_id', 'context_tenant_id'])
      .where('actor_id', '=', identityId)
      .where('action', '=', 'authz.target_not_found')
      .orderBy('occurred_at')
      .execute();
  }

  beforeAll(async () => {
    pool = createPgPool(it_db!.runtimeUrl, { maxConnections: 5 });
    runtime = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
    owner = new Kysely<Database>({
      dialect: new PostgresDialect({ pool: createPgPool(it_db!.ownerUrl, { maxConnections: 2 }) }),
    });
    platform = new Kysely<Database>({
      dialect: new PostgresDialect({
        pool: createPgPool(it_db!.platformUrl, { maxConnections: 2 }),
      }),
    });
    A = await organization('RBA');
    B = await organization('RBB');
    const auth = new AuthService({
      db: runtime,
      limiter: createMemoryLimiter(),
      keyring: parseKeyring(`k1:${randomBytes(32).toString('base64')}`, 'k1'),
    });
    app = buildApp({
      config: { logLevel: 'silent', version: 'test' },
      logger: false,
      probe: { check: () => Promise.resolve({ status: 'up', latencyMs: 0 }) },
      allowedOrigins: [TEST_ORIGIN],
      auth: { service: auth, db: runtime },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await runtime?.destroy();
    await owner?.destroy();
    await platform?.destroy();
  });

  // ---- schema rules (09 §5.10–5.11) ---------------------------------------------------------

  describe('organization and assignment constraints', () => {
    it('a company gets exactly one Head Office branch, and a second one is rejected (FR-ORG-07)', async () => {
      const branches = await asTenant(A.tenant, (tx) =>
        tx
          .selectFrom('tenancy.branches')
          .select(['code', 'name', 'is_head_office'])
          .where('company_id', '=', A.c1)
          .orderBy('code')
          .execute(),
      );
      expect(branches.filter((b) => b.is_head_office)).toEqual([
        { code: 'HO', name: 'Head Office', is_head_office: true },
      ]);
      const dup = await pgFailure(
        asTenant(A.tenant, (tx) =>
          tx
            .insertInto('tenancy.branches')
            .values({ company_id: A.c1, code: 'HO-TWO', name: 'x', is_head_office: true })
            .execute(),
        ),
      );
      expect(dup.message).toMatch(/branches_one_head_office/);
    });

    it('codes are unique within their parent and follow the format (DB-15)', async () => {
      const dupCompany = await pgFailure(
        asTenant(A.tenant, (tx) =>
          tx.insertInto('tenancy.companies').values({ code: 'C-ONE', name: 'x' }).execute(),
        ),
      );
      expect(dupCompany.message).toMatch(/companies_code_key/);
      // The same branch code under another company is fine; within the company it is not.
      await asTenant(A.tenant, (tx) =>
        tx
          .insertInto('tenancy.branches')
          .values({ company_id: A.c2, code: 'B-TWO', name: 'ok' })
          .execute(),
      );
      const dupBranch = await pgFailure(
        asTenant(A.tenant, (tx) =>
          tx
            .insertInto('tenancy.branches')
            .values({ company_id: A.c1, code: 'B-TWO', name: 'x' })
            .execute(),
        ),
      );
      expect(dupBranch.message).toMatch(/branches_code_key/);
      for (const code of ['x', 'lower', 'A', 'TOO-LONG-CODE-123456789', 'SP ACE']) {
        const bad = await pgFailure(
          asTenant(A.tenant, (tx) =>
            tx.insertInto('tenancy.companies').values({ code, name: 'x' }).execute(),
          ),
        );
        expect(bad.message, code).toMatch(/companies_code_format/);
      }
    });

    it('a warehouse belongs to exactly one branch of its own company (BR-TEN-08)', async () => {
      const crossCompany = await pgFailure(
        asTenant(A.tenant, (tx) =>
          tx
            .insertInto('tenancy.warehouses')
            .values({ company_id: A.c2, branch_id: A.b2, code: 'W-X', name: 'x' })
            .execute(),
        ),
      );
      expect(crossCompany.code).toBe(SQLSTATE.foreignKeyViolation);
      const crossTenant = await pgFailure(
        asTenant(A.tenant, (tx) =>
          tx
            .insertInto('tenancy.warehouses')
            .values({ company_id: B.c1, branch_id: B.ho1, code: 'W-X', name: 'x' })
            .execute(),
        ),
      );
      expect(crossTenant.code).toBe(SQLSTATE.foreignKeyViolation);
    });

    it('assignment scopes have the right shape, an allowed level, and stay inside tenant and company', async () => {
      const m = await member(A.tenant);
      const insert = (values: Record<string, unknown>) =>
        pgFailure(
          asTenant(A.tenant, (tx) =>
            tx
              .insertInto('iam.role_assignments')
              .values({ membership_id: m.membershipId, ...values } as never)
              .execute(),
          ),
        );
      expect((await insert({ role_code: 'CM', scope_level: 'C' })).message).toMatch(/scope_shape/);
      expect((await insert({ role_code: 'CM', scope_level: 'T' })).message).toMatch(
        /scope_allowed/,
      );
      expect(
        (await insert({ role_code: 'TO', scope_level: 'C', company_id: A.c1 })).message,
      ).toMatch(/scope_allowed/);
      expect(
        (await insert({ role_code: 'FIN', scope_level: 'B', company_id: A.c1, branch_id: A.ho1 }))
          .message,
      ).toMatch(/scope_allowed/);
      expect((await insert({ role_code: 'XX', scope_level: 'T' })).message).toMatch(/role_check/);
      // Branch of C1 paired with company C2: rejected by the composite key.
      expect(
        (await insert({ role_code: 'CM', scope_level: 'B', company_id: A.c2, branch_id: A.b2 }))
          .code,
      ).toBe(SQLSTATE.foreignKeyViolation);
      // Company of tenant B inside tenant A: rejected.
      expect((await insert({ role_code: 'CM', scope_level: 'C', company_id: B.c1 })).code).toBe(
        SQLSTATE.foreignKeyViolation,
      );
      // Warehouse paired with the wrong branch: rejected.
      expect(
        (
          await insert({
            role_code: 'WH',
            scope_level: 'W',
            company_id: A.c1,
            branch_id: A.ho1,
            warehouse_id: A.w2,
          })
        ).code,
      ).toBe(SQLSTATE.foreignKeyViolation);
      // The service also refuses a level the role cannot take, before the database does.
      await expect(
        asTenant(A.tenant, (tx) =>
          assignRole(tx, seed, CTX, {
            membershipId: m.membershipId,
            role: 'FIN',
            scope: { level: 'W', warehouseId: A.w1 },
            createdBy: null,
          }),
        ),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    });

    it('the same assignment cannot exist twice, and the runtime cannot update an assignment', async () => {
      const m = await member(A.tenant, [{ role: 'AUD', scope: { level: 'T' } }]);
      const dup = await pgFailure(
        asTenant(A.tenant, (tx) =>
          assignRole(tx, seed, CTX, {
            membershipId: m.membershipId,
            role: 'AUD',
            scope: { level: 'T' },
            createdBy: null,
          }),
        ),
      );
      expect(dup.message).toMatch(/role_assignments_unique/);
      const upd = await pgFailure(
        asTenant(A.tenant, (tx) =>
          sql`update iam.role_assignments set role_code = 'TO' where membership_id = ${m.membershipId}`.execute(
            tx,
          ),
        ),
      );
      expect(upd.code).toBe(SQLSTATE.insufficientPrivilege);
    });

    it("assignments are tenant-isolated, and without a tenant only the identity's own are visible", async () => {
      const multi = await member(A.tenant, [{ role: 'AUD', scope: { level: 'T' } }]);
      await asTenant(B.tenant, async (tx) => {
        const m = await tx
          .insertInto('iam.memberships')
          .values({ identity_id: multi.id })
          .returning('id')
          .executeTakeFirstOrThrow();
        await assignRole(tx, seed, CTX, {
          membershipId: m.id,
          role: 'CM',
          scope: { level: 'C', companyId: B.c1 },
          createdBy: null,
        });
      });
      const other = await member(A.tenant, [{ role: 'AUD', scope: { level: 'T' } }]);

      const inA = await asTenant(A.tenant, (tx) =>
        tx.selectFrom('iam.role_assignments').select('tenant_id').execute(),
      );
      expect(new Set(inA.map((r) => r.tenant_id))).toEqual(new Set([A.tenant]));

      const own = await withIdentityTransaction(runtime, multi.id, (tx) =>
        tx.selectFrom('iam.role_assignments').select(['tenant_id', 'role_code']).execute(),
      );
      expect(
        own.map((r) => `${r.tenant_id === A.tenant ? 'A' : 'B'}:${r.role_code}`).sort(),
      ).toEqual(['A:AUD', 'B:CM']);
      const ownIds = await withIdentityTransaction(runtime, multi.id, (tx) =>
        tx
          .selectFrom('iam.role_assignments')
          .select('membership_id')
          .where('membership_id', '=', other.membershipId)
          .execute(),
      );
      expect(ownIds).toEqual([]);

      const noContext = await pgFailure(
        runtime.selectFrom('iam.role_assignments').select('id').execute(),
      );
      expect(noContext.code).toBe(SQLSTATE.insufficientPrivilege);
    });

    it('creating units and assignments writes audit records in the same transaction', async () => {
      const m = await member(A.tenant, [{ role: 'CM', scope: { level: 'C', companyId: A.c1 } }]);
      const rows = await asTenant(A.tenant, (tx) =>
        tx
          .selectFrom('audit.audit_events')
          .select(['action', 'actor_id', 'target_type', 'changes', 'company_id'])
          .where('action', 'in', ['tenancy.company.created', 'iam.role_assignment.created'])
          .execute(),
      );
      expect(rows.filter((r) => r.action === 'tenancy.company.created')).toHaveLength(2);
      const ra = rows.find(
        (r) =>
          r.action === 'iam.role_assignment.created' &&
          (r.changes as { membership_id?: { after?: string } }).membership_id?.after ===
            m.membershipId,
      );
      expect(ra).toMatchObject({
        actor_id: 'system:dev-seed',
        target_type: 'iam.role_assignment',
        company_id: A.c1,
      });
      expect(ra?.changes).toMatchObject({
        role_code: { after: 'CM' },
        scope_level: { after: 'C' },
      });
    });
  });

  // ---- HTTP (10 §3) -------------------------------------------------------------------------

  describe('GET /me/permissions and /roles', () => {
    it('lists assignments and effective permissions, marking approval-matrix grants', async () => {
      const u = await member(A.tenant, [
        { role: 'CM', scope: { level: 'B', branchId: A.b2 } },
        { role: 'WH', scope: { level: 'W', warehouseId: A.w1 } },
      ]);
      const { get } = await browserFor(u);
      const res = await get('/api/v1/me/permissions');
      expect(res.statusCode).toBe(200);
      const body = res.json<{
        tenantId: string;
        assignments: { role: string; scope: Record<string, string> }[];
        permissions: {
          code: string;
          tenantWide: boolean;
          branchIds: string[];
          warehouseIds: string[];
          approvalMatrixOnly: boolean;
        }[];
      }>();
      expect(body.tenantId).toBe(A.tenant);
      expect(body.assignments.map((a) => a.role)).toEqual(['CM', 'WH']);
      expect(body.assignments[0]!.scope).toEqual({ level: 'B', companyId: A.c1, branchId: A.b2 });
      expect(body.assignments[1]!.scope).toEqual({
        level: 'W',
        companyId: A.c1,
        branchId: A.ho1,
        warehouseId: A.w1,
      });
      const inv = body.permissions.find((p) => p.code === 'inventory.view')!;
      expect(inv).toMatchObject({
        tenantWide: false,
        branchIds: [A.b2],
        warehouseIds: [A.w1],
        approvalMatrixOnly: false,
      });
      expect(body.permissions.find((p) => p.code === 'purchase_order.approve')).toMatchObject({
        approvalMatrixOnly: true,
      });
      expect(body.permissions.some((p) => p.code.startsWith('platform.'))).toBe(false);
      expect(body.permissions.map((p) => p.code)).toEqual(
        [...body.permissions.map((p) => p.code)].sort(),
      );
    });

    it('a member without roles gets empty lists (deny by default)', async () => {
      const u = await member(A.tenant);
      const { get } = await browserFor(u);
      expect((await get('/api/v1/me/permissions')).json()).toMatchObject({
        assignments: [],
        permissions: [],
      });
      const roles = await get('/api/v1/roles');
      expect(roles.statusCode).toBe(403);
      expect(errorCode(roles)).toBe('FORBIDDEN');
    });

    it('the role catalog needs tenant.user.role_assign and follows the request language (API-05)', async () => {
      const to = await member(A.tenant, [{ role: 'TO', scope: { level: 'T' } }]);
      const en = await browserFor(to, 'en');
      const res = await en.get('/api/v1/roles');
      expect(res.statusCode).toBe(200);
      const items = res.json<{
        items: {
          code: string;
          name: string;
          assignableScopes: string[];
          permissions: { code: string }[];
        }[];
      }>().items;
      expect(items.map((i) => i.code)).toEqual([
        'TO',
        'TA',
        'CM',
        'PUR',
        'WH',
        'SAL',
        'FIN',
        'AUD',
        'AUDX',
      ]);
      expect(items[0]).toMatchObject({ name: 'Tenant Owner', assignableScopes: ['T'] });
      expect(items.find((i) => i.code === 'WH')!.assignableScopes).toEqual(['B', 'W']);
      const id = await en.get('/api/v1/roles', { 'accept-language': 'id' });
      expect(id.json<{ items: { name: string }[] }>().items[0]!.name).toBe('Pemilik Organisasi');

      const cm = await member(A.tenant, [{ role: 'CM', scope: { level: 'C', companyId: A.c1 } }]);
      expect(errorCode(await (await browserFor(cm)).get('/api/v1/roles'))).toBe('FORBIDDEN');
    });

    it('a role change applies on the next request (no cache, FR-IAM-03)', async () => {
      const u = await member(A.tenant);
      const { get } = await browserFor(u);
      expect(
        (await get('/api/v1/me/permissions')).json<{ assignments: unknown[] }>().assignments,
      ).toEqual([]);
      await asTenant(A.tenant, (tx) =>
        assignRole(tx, seed, CTX, {
          membershipId: u.membershipId,
          role: 'AUD',
          scope: { level: 'T' },
          createdBy: null,
        }),
      );
      expect(
        (await get('/api/v1/me/permissions')).json<{ assignments: unknown[] }>().assignments,
      ).toHaveLength(1);
    });
  });

  describe('MFA requirement comes from TO/TA assignments (IAM-06)', () => {
    it('a TO must enroll before any tenant data; scoped roles need no MFA', async () => {
      const to = await member(A.tenant, [{ role: 'TO', scope: { level: 'T' } }]);
      const b = new Browser(app);
      const res = await b.post('/api/v1/auth/sign-in', { email: to.email, password: PASSWORD });
      expect(res.json<{ state: string }>().state).toBe('MFA_ENROLLMENT_REQUIRED');
      const blocked = await b.get('/api/v1/org/units');
      expect(errorCode(blocked)).toBe('MFA_ENROLLMENT_REQUIRED');

      const ta = await member(A.tenant, [{ role: 'TA', scope: { level: 'T' } }]);
      const tb = new Browser(app);
      const taRes = await tb.post('/api/v1/auth/sign-in', { email: ta.email, password: PASSWORD });
      expect(taRes.json<{ state: string }>().state).toBe('MFA_ENROLLMENT_REQUIRED');

      const cm = await member(A.tenant, [{ role: 'CM', scope: { level: 'C', companyId: A.c1 } }]);
      const cb = new Browser(app);
      const cmRes = await cb.post('/api/v1/auth/sign-in', { email: cm.email, password: PASSWORD });
      expect(cmRes.json<{ state: string }>().state).toBe('AUTHENTICATED');
    });
  });

  describe('organization reads and scope boundaries (10 §3.3; BT-01…04, BT-07)', () => {
    type Tree = {
      companies: {
        id: string;
        access: string;
        businessUnits: { id: string }[];
        branches: {
          id: string;
          access: string;
          isHeadOffice: boolean;
          warehouses: { id: string; access: string }[];
        }[];
      }[];
    };
    const shape = (t: Tree) =>
      t.companies.map((c) => ({
        id: c.id,
        access: c.access,
        bus: c.businessUnits.map((u) => u.id),
        branches: c.branches.map((b) => ({
          id: b.id,
          access: b.access,
          wh: b.warehouses.map((w) => w.id),
        })),
      }));

    it('a tenant-wide role sees the whole tree, with business units', async () => {
      const u = await member(A.tenant, [{ role: 'AUD', scope: { level: 'T' } }]);
      const tree = (await (await browserFor(u)).get('/api/v1/org/units')).json<Tree>();
      const c1 = shape(tree).find((c) => c.id === A.c1)!;
      expect(c1.access).toBe('scoped');
      expect(c1.bus).toEqual([A.bu1]);
      expect(c1.branches.map((b) => b.id).sort()).toEqual([A.ho1, A.b2].sort());
      expect(shape(tree).some((c) => c.id === A.c2)).toBe(true);
      expect(shape(tree).some((c) => c.id === B.c1)).toBe(false);
    });

    it('BT-02: a company-scoped user sees only that company; another company is not found', async () => {
      const u = await member(A.tenant, [{ role: 'CM', scope: { level: 'C', companyId: A.c1 } }]);
      const { get } = await browserFor(u);
      const tree = shape((await get('/api/v1/org/units')).json<Tree>());
      expect(tree.map((c) => c.id)).toEqual([A.c1]);
      expect(tree[0]!.access).toBe('scoped');
      expect((await get(`/api/v1/org/companies/${A.c1}`)).statusCode).toBe(200);
      for (const url of [
        `/api/v1/org/companies/${A.c2}`,
        `/api/v1/org/branches/${A.ho2}`,
        `/api/v1/org/warehouses/${A.w3}`,
      ]) {
        const res = await get(url);
        expect(res.statusCode, url).toBe(404);
        expect(errorCode(res)).toBe('NOT_FOUND');
      }
      const events = await deniedEvents(u.id);
      expect(events.map((e) => [e.target_type, e.target_id])).toEqual([
        ['tenancy.company', A.c2],
        ['tenancy.branch', A.ho2],
        ['tenancy.warehouse', A.w3],
      ]);
      expect(events.every((e) => e.outcome === 'failure' && e.context_tenant_id === A.tenant)).toBe(
        true,
      );
    });

    it('BT-03: a branch-scoped user sees its branch and warehouses; the company is a reference only', async () => {
      const u = await member(A.tenant, [{ role: 'CM', scope: { level: 'B', branchId: A.b2 } }]);
      const { get } = await browserFor(u);
      const tree = shape((await get('/api/v1/org/units')).json<Tree>());
      expect(tree).toEqual([
        {
          id: A.c1,
          access: 'reference',
          bus: [],
          branches: [{ id: A.b2, access: 'scoped', wh: [A.w2] }],
        },
      ]);
      expect((await get(`/api/v1/org/branches/${A.b2}`)).statusCode).toBe(200);
      expect((await get(`/api/v1/org/warehouses/${A.w2}`)).statusCode).toBe(200);
      expect((await get(`/api/v1/org/branches/${A.ho1}`)).statusCode).toBe(404);
      expect((await get(`/api/v1/org/warehouses/${A.w1}`)).statusCode).toBe(404);
      expect((await get(`/api/v1/org/companies/${A.c1}`)).statusCode).toBe(404); // reference only
    });

    it('BT-04 (P0 form): a warehouse-scoped user reaches only the assigned warehouse', async () => {
      const u = await member(A.tenant, [{ role: 'WH', scope: { level: 'W', warehouseId: A.w1 } }]);
      const { get } = await browserFor(u);
      const tree = shape((await get('/api/v1/org/units')).json<Tree>());
      expect(tree).toEqual([
        {
          id: A.c1,
          access: 'reference',
          bus: [],
          branches: [{ id: A.ho1, access: 'reference', wh: [A.w1] }],
        },
      ]);
      const ok = await get(`/api/v1/org/warehouses/${A.w1}`);
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toMatchObject({
        id: A.w1,
        companyId: A.c1,
        branchId: A.ho1,
        code: 'W-ONE',
        sellable: true,
      });
      for (const url of [
        `/api/v1/org/warehouses/${A.w2}`,
        `/api/v1/org/branches/${A.ho1}`,
        `/api/v1/org/companies/${A.c1}`,
      ]) {
        expect((await get(url)).statusCode, url).toBe(404);
      }
    });

    it('BT-01: a record of another tenant is not found, and the attempt is recorded', async () => {
      const u = await member(A.tenant, [{ role: 'AUD', scope: { level: 'T' } }]);
      const { get } = await browserFor(u);
      for (const url of [
        `/api/v1/org/companies/${B.c1}`,
        `/api/v1/org/branches/${B.ho1}`,
        `/api/v1/org/warehouses/${B.w1}`,
      ]) {
        expect((await get(url)).statusCode, url).toBe(404);
      }
      const events = await deniedEvents(u.id);
      expect(events.map((e) => e.target_id)).toEqual([B.c1, B.ho1, B.w1]);
      expect(events.every((e) => e.context_tenant_id === A.tenant)).toBe(true);
    });

    it('BT-07: tenant or company ids sent by the client change nothing', async () => {
      const u = await member(A.tenant, [{ role: 'CM', scope: { level: 'C', companyId: A.c1 } }]);
      const { get } = await browserFor(u);
      const plain = (await get('/api/v1/org/units')).json<Tree>();
      const forged = await get(`/api/v1/org/units?tenantId=${B.tenant}&companyId=${A.c2}`, {
        'x-tenant-id': B.tenant,
        'x-company-id': A.c2,
      });
      expect(forged.json<Tree>()).toEqual(plain);
      const perms = await get(`/api/v1/me/permissions?tenantId=${B.tenant}`, {
        'x-tenant-id': B.tenant,
      });
      expect(perms.json<{ tenantId: string }>().tenantId).toBe(A.tenant);
    });

    it('preconditions: session, tenant selection, well-formed ids', async () => {
      const anonymous = new Browser(app);
      expect(errorCode(await anonymous.get('/api/v1/org/units'))).toBe('UNAUTHENTICATED');

      const multi = await member(A.tenant, [{ role: 'AUD', scope: { level: 'T' } }]);
      await asTenant(B.tenant, (tx) =>
        tx.insertInto('iam.memberships').values({ identity_id: multi.id }).execute(),
      );
      const b = new Browser(app);
      await b.post('/api/v1/auth/sign-in', { email: multi.email, password: PASSWORD });
      expect(errorCode(await b.get('/api/v1/org/units'))).toBe('TENANT_SELECTION_REQUIRED');
      expect(errorCode(await b.get('/api/v1/me/permissions'))).toBe('TENANT_SELECTION_REQUIRED');

      const u = await member(A.tenant, [{ role: 'AUD', scope: { level: 'T' } }]);
      const { get } = await browserFor(u);
      const bad = await get('/api/v1/org/warehouses/not-a-uuid');
      expect(bad.statusCode).toBe(400);
      expect(errorCode(bad)).toBe('REQUEST_ERROR');
      expect(await deniedEvents(u.id)).toEqual([]);
    });

    it('a disabled membership loses access on the next request', async () => {
      const u = await member(A.tenant, [{ role: 'AUD', scope: { level: 'T' } }]);
      const { get } = await browserFor(u);
      expect((await get('/api/v1/org/units')).statusCode).toBe(200);
      await asTenant(A.tenant, (tx) =>
        tx
          .updateTable('iam.memberships')
          .set({ status: 'DISABLED' })
          .where('id', '=', u.membershipId)
          .execute(),
      );
      expect(errorCode(await get('/api/v1/org/units'))).toBe('TENANT_SELECTION_REQUIRED');
    });

    it('the authorizer itself ignores assignments of a disabled membership (defense in depth)', async () => {
      // The HTTP layer already refuses a disabled membership; this pins the authorizer's own
      // filter so that a future caller that skips that check still gets no rights.
      const u = await member(A.tenant, [{ role: 'TO', scope: { level: 'T' } }]);
      const before = await asTenant(A.tenant, (tx) => loadAuthorizer(tx, u.id));
      expect(before.holds('tenant.user.role_assign')).toBe(true);
      await asTenant(A.tenant, (tx) =>
        tx
          .updateTable('iam.memberships')
          .set({ status: 'DISABLED' })
          .where('id', '=', u.membershipId)
          .execute(),
      );
      const after = await asTenant(A.tenant, (tx) => loadAuthorizer(tx, u.id));
      expect(after.assignments).toEqual([]);
      expect(after.holds('tenant.user.role_assign')).toBe(false);
    });
  });
});
