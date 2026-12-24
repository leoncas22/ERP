import { randomUUID } from 'node:crypto';
import { type RawBuilder, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newOpaqueToken, hashToken } from '../src/iam/crypto.js';
import {
  ASSIGNABLE_SCOPES,
  operatorHolds,
  PERMISSION_CODES,
  type PermissionCode,
  TENANT_ROLES,
} from '../src/iam/permissions.js';
import type { ScopeRef } from '../src/iam/role-assignments.js';
import type { Browser } from './support/browser.js';
import { errorCode } from './support/browser.js';
import { integrationDb, pgFailure, SQLSTATE } from './support/integration.js';
import {
  type Operator,
  type OwnedTenant,
  PLATFORM,
  platformHarness,
  type PlatformHarness,
  uniqueEmail,
} from './support/platform.js';

/**
 * P0.5e: platform and tenants stay apart (AZ-09, BR-TEN-07; e-2, e-3). Operators reach no tenant
 * data, tenant users reach no platform function, and suspension blocks every write. The routes
 * come from the application itself, so a new route is covered or fails this suite.
 */

const it_db = integrationDb();
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
interface Route {
  method: Method;
  url: string;
}

/** Method and path of every route, from Fastify's route tree. */
function routesOf(tree: string): Route[] {
  const stack: { indent: number; path: string }[] = [];
  const out: Route[] = [];
  for (const line of tree.split('\n')) {
    const m = /^([\s│├└─]*)([\w/.:-]+)\s\(([^)]+)\)/.exec(line);
    if (!m) continue;
    const indent = m[1]!.length;
    while (stack.length && stack.at(-1)!.indent >= indent) stack.pop();
    const path = (stack.at(-1)?.path ?? '') + m[2]!;
    stack.push({ indent, path });
    for (const method of m[3]!.split(', ')) {
      if (method !== 'HEAD') out.push({ method: method as Method, url: path });
    }
  }
  return out;
}

const PLATFORM_ROUTES: Record<string, PermissionCode> = {
  'GET /api/v1/platform/tenants': 'platform.tenant.view',
  'POST /api/v1/platform/tenants': 'platform.tenant.provision',
  'POST /api/v1/platform/tenants/:id/owner-invitation': 'platform.tenant.provision',
  'POST /api/v1/platform/tenants/:id/suspend': 'platform.tenant.suspend',
  'POST /api/v1/platform/tenants/:id/reactivate': 'platform.tenant.suspend',
  'POST /api/v1/platform/identities/email-change': 'platform.identity.email_change',
  'GET /api/v1/platform/audit': 'platform.audit.view',
};

describe.skipIf(!it_db)('platform and tenant isolation (real PostgreSQL)', () => {
  let h: PlatformHarness;
  let op: Operator;
  let t: OwnedTenant;
  let all: Route[];
  let tenantRoutes: Route[];
  let org: Record<'company' | 'branch' | 'warehouse' | 'businessUnit' | 'taxLocation', string>;

  const key = () => ({ 'idempotency-key': randomUUID() });
  const create = async (path: string, body: object) => {
    const r = await t.owner.post(`/api/v1/org/${path}`, body, key());
    expect(r.statusCode, r.body).toBe(201);
    return r.json<{ id: string }>().id;
  };

  beforeAll(async () => {
    h = await platformHarness(it_db!);
    op = await h.operator();
    t = await h.activeTenant(op);
    const company = await create('companies', { code: 'CO', name: 'Company' });
    await t.owner.patch(`/api/v1/org/companies/${company}/settings`, {
      version: 1,
      npwp: '0123456789012345',
    });
    const branch = await create('branches', { companyId: company, code: 'BR', name: 'Branch' });
    org = {
      company,
      branch,
      warehouse: await create('warehouses', { branchId: branch, code: 'WH', name: 'Warehouse' }),
      businessUnit: await create('business-units', {
        companyId: company,
        code: 'BU',
        name: 'Unit',
      }),
      taxLocation: await create('tax-locations', {
        companyId: company,
        code: 'TL',
        name: 'Location',
        nitku: '0123456789012345000000',
      }),
    };
    all = routesOf(h.app.printRoutes({ commonPrefix: false }));
    tenantRoutes = all.filter(
      (r) => !/^\/api\/v1\/(auth|platform)\/|\/(health|ready)$/.test(r.url),
    );
  }, 60_000);
  afterAll(() => h?.close());

  describe('operators and tenant data', () => {
    it('every tenant route answers NOT_FOUND to an operator, read or write', async () => {
      expect(tenantRoutes.length).toBeGreaterThan(40);
      for (const { method, url } of tenantRoutes) {
        const path = url.replace(':id', org.company);
        const r = await op.b.request(method, path, method === 'GET' ? undefined : { version: 1 }, {
          ...(method === 'GET' ? {} : key()),
          'x-tenant-id': t.id,
        });
        // Bad input may be reported first; a tenant is never found.
        expect([404, 422], `${method} ${url} ${r.body}`).toContain(r.statusCode);
        if (method === 'GET') expect(errorCode(r), url).toBe('NOT_FOUND');
        expect(r.body).not.toContain('Company');
      }
    });

    it('an operator cannot choose a tenant, nor join one with an invitation', async () => {
      const chosen = await op.b.post('/api/v1/auth/tenant', { tenantId: t.id });
      expect(chosen.statusCode).toBe(404);
      const email = uniqueEmail('soon-op');
      const invited = await t.owner.post(
        '/api/v1/invitations',
        { email, roles: [{ role: 'TA', scope: { level: 'T' } }] },
        key(),
      );
      expect(invited.statusCode, invited.body).toBe(201);
      const token = await h.invitationToken(email);
      await h.grant(email);
      const { b } = await h.signIn(email);
      await h.enroll(b);
      const joined = await b.post('/api/v1/auth/invitations/accept', { token });
      expect(joined.statusCode, joined.body).toBe(403);
      const seats = await h.admin
        .selectFrom('iam.memberships as m')
        .innerJoin('iam.identities as i', 'i.id', 'm.identity_id')
        .select('m.id')
        .where('i.email', '=', email)
        .execute();
      expect(seats).toEqual([]);
    });

    it('the platform role holds exactly these database privileges', async () => {
      const r = await sql<{ g: string }>`
        with rel as (
          select c.oid, format('%s.%s', n.nspname, c.relname) as t
          from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where c.relkind in ('r', 'p', 'v', 'm')
            and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%'
        )
        select t || ' ' || p as g from rel, unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p
          where has_table_privilege('app_platform', oid, p)
        union all
        select t || ' ' || p || ' (' || string_agg(a.attname, ', ' order by a.attname) || ')'
          from rel join pg_attribute a on a.attrelid = rel.oid and a.attnum > 0 and not a.attisdropped,
               unnest(array['SELECT','INSERT','UPDATE']) p
          where has_column_privilege('app_platform', rel.oid, a.attnum, p)
            and not has_table_privilege('app_platform', rel.oid, p)
          group by t, p
        order by 1`.execute(h.admin);
      expect(r.rows.map((x) => x.g)).toEqual([
        'audit.audit_events INSERT',
        'audit.platform_events INSERT',
        'audit.platform_events SELECT',
        'iam.email_changes INSERT',
        'iam.email_changes SELECT (id)',
        'iam.identities SELECT (display_name, email, id, status)',
        'iam.identities UPDATE (email, updated_at)',
        'iam.invitation_roles INSERT (invitation_id, role_code, scope_level, tenant_id)',
        'iam.invitations INSERT (email, expires_at, invited_by, invitee_name, tenant_id)',
        'iam.invitations SELECT (created_at, email, expires_at, id, invitee_name, last_sent_at, send_no, status, tenant_id, version)',
        'iam.invitations UPDATE (expires_at, invitee_name, last_sent_at, send_no, status, token_digest, updated_at, version)',
        'iam.platform_role_assignments SELECT',
        'iam.sessions SELECT (id, identity_id, revoked_at)',
        'iam.sessions UPDATE (revoked_at, revoked_reason)',
        'tenancy.tenants INSERT',
        'tenancy.tenants SELECT',
        'tenancy.tenants UPDATE',
      ]);
    });

    it('the platform role reads no tenant data, also with a tenant context set', async () => {
      const inContext = (q: RawBuilder<unknown>) =>
        h.platform.transaction().execute(async (tx) => {
          await sql`select set_config('app.tenant_id', ${t.id}, true)`.execute(tx);
          return (await q.execute(tx)).rows;
        });
      for (const table of [
        'tenancy.companies',
        'tenancy.branches',
        'tenancy.warehouses',
        'tenancy.numbering_settings',
        'iam.memberships',
        'iam.role_assignments',
        'iam.totp_factors',
        'iam.recovery_codes',
        'iam.password_reset_tokens',
        'audit.audit_events',
        'audit.security_events',
        'kernel.idempotency_records',
        'graphile_worker.jobs',
      ]) {
        const denied = await pgFailure(inContext(sql`select * from ${sql.table(table)}`));
        expect(denied.code, table).toBe(SQLSTATE.insufficientPrivilege);
      }
      const secret = await pgFailure(inContext(sql`select password_hash from iam.identities`));
      expect(secret.code).toBe(SQLSTATE.insufficientPrivilege);
    });

    it('the owner role sees the memberships of one named person only', async () => {
      const one = await h.p.member(t.id);
      const memberships = (identityId: string) =>
        h.owner.transaction().execute(async (tx) => {
          await sql`select set_config('app.identity_id', ${identityId}, true)`.execute(tx);
          return tx.selectFrom('iam.memberships').select('identity_id').execute();
        });
      expect(await memberships(one.identityId)).toEqual([{ identity_id: one.identityId }]);
      expect(await memberships(op.id)).toEqual([]);
    });

    it('it sees and changes invitations only while a tenant is PROVISIONED, never as a link', async () => {
      const invited = async (tenantId: string) =>
        (
          await h.platform
            .selectFrom('iam.invitations')
            .select(['id', 'status'])
            .where('tenant_id', '=', tenantId)
            .execute()
        ).length;
      const active = await t.owner.post(
        '/api/v1/invitations',
        { email: uniqueEmail(), roles: [{ role: 'TA', scope: { level: 'T' } }] },
        key(),
      );
      expect(active.statusCode).toBe(201);
      expect(await invited(t.id)).toBe(0);
      const fresh = await h.provision(op);
      expect(await invited(fresh.id)).toBe(1);

      const insert = (tenant_id: string) =>
        h.platform
          .insertInto('iam.invitations')
          .values({
            tenant_id,
            email: uniqueEmail(),
            expires_at: new Date(Date.now() + 60_000),
            invited_by: op.id,
          })
          .execute();
      expect((await pgFailure(insert(t.id))).message).toMatch(/row-level security policy/);
      const link = await pgFailure(
        h.platform
          .updateTable('iam.invitations')
          .set({ token_digest: hashToken(newOpaqueToken()) })
          .where('tenant_id', '=', fresh.id)
          .execute(),
      );
      expect(link.message).toMatch(/row-level security policy/);
      const status = (to: 'ACCEPTED' | 'REVOKED' | 'INVITED') =>
        h.platform
          .updateTable('iam.invitations')
          .set({ status: to })
          .where('tenant_id', '=', fresh.id)
          .executeTakeFirstOrThrow();
      expect((await pgFailure(status('ACCEPTED'))).message).toMatch(/row-level security policy/);
      expect((await status('REVOKED')).numUpdatedRows).toBe(1n);
      expect((await status('INVITED')).numUpdatedRows).toBe(0n); // revoked for good
      const { id } = await h.platform
        .selectFrom('iam.invitations')
        .select('id')
        .where('tenant_id', '=', fresh.id)
        .executeTakeFirstOrThrow();
      for (const role_code of ['TA', 'AUD'] as const) {
        const other = await pgFailure(
          h.platform
            .insertInto('iam.invitation_roles')
            .values({ tenant_id: fresh.id, invitation_id: id, role_code, scope_level: 'T' })
            .execute(),
        );
        expect(other.message, role_code).toMatch(/row-level security policy/);
      }
    });

    it('it writes nothing in a tenant trail except about suspension', async () => {
      const write = (action: string, contextId: string | null, target = 'tenancy.tenant') =>
        h.platform.transaction().execute(async (tx) => {
          if (contextId)
            await sql`select set_config('app.tenant_id', ${contextId}, true)`.execute(tx);
          await sql`
            insert into audit.audit_events
              (id, tenant_id, actor_type, actor_id, action, target_type, correlation_id)
            values (${randomUUID()}, ${t.id}, 'user', ${op.id}, ${action}, ${target}, 'test-forged-1')`.execute(
            tx,
          );
        });
      const other = await h.provision(op);
      for (const args of [
        ['tenancy.tenant.activated', t.id],
        ['iam.membership.disabled', t.id, 'iam.membership'],
        ['tenancy.tenant.suspended', t.id, 'iam.membership'],
        ['tenancy.tenant.suspended', other.id],
        ['tenancy.tenant.suspended', null],
      ] as [string, string | null, string?][]) {
        expect((await pgFailure(write(...args))).code, args.join(' ')).toBe(
          SQLSTATE.insufficientPrivilege,
        );
      }
    });

    it('it can queue three kinds of jobs and no other', async () => {
      const add = (name: string, payload: object) =>
        sql`select kernel.enqueue_platform_job(${name}, ${JSON.stringify(payload)}::json, 5)`.execute(
          h.platform,
        );
      for (const [name, data] of [
        ['notification.send', { kind: 'privileged_role' }],
        ['notification.send', {}],
        ['identity.email', { kind: 'password_reset', requestId: randomUUID() }],
        ['identity.email', { kind: 'security' }],
        ['iam.expire_sessions', {}],
      ] as const) {
        const refused = await pgFailure(add(name, { v: 1, data }));
        expect(refused.code, name).toBe(SQLSTATE.insufficientPrivilege);
      }
      const runtime = await pgFailure(
        sql`
          select kernel.enqueue_platform_job(
            'notification.send', '{"data": {"kind": "invitation"}}'::json, 5)`.execute(h.runtime),
      );
      expect(runtime.code).toBe(SQLSTATE.insufficientPrivilege);
    });
  });

  describe('platform permissions (05 §4.1)', () => {
    /** Calls every platform route with a body that is no use, so only the permission counts. */
    async function probe(b: Browser): Promise<Map<string, [number, string | undefined]>> {
      const out = new Map<string, [number, string | undefined]>();
      for (const route of Object.keys(PLATFORM_ROUTES)) {
        const [method, url] = route.split(' ') as [Method, string];
        const r = await b.request(
          method,
          url.replace(':id', t.id),
          method === 'GET' ? undefined : { nonsense: true },
        );
        out.set(route, [r.statusCode, errorCode(r)]);
      }
      return out;
    }

    it('the map above names every platform route, and operators hold each permission', () => {
      const found = all.filter((r) => r.url.startsWith('/api/v1/platform/'));
      expect(found.map((r) => `${r.method} ${r.url}`).sort()).toEqual(
        Object.keys(PLATFORM_ROUTES).sort(),
      );
      for (const code of Object.values(PLATFORM_ROUTES)) expect(operatorHolds(code)).toBe(true);
      // An operator holds platform permissions and nothing else.
      for (const code of PERMISSION_CODES)
        expect(operatorHolds(code), code).toBe(code.startsWith('platform.'));
    });

    it('an operator passes the permission check on all of them', async () => {
      const answers = await probe(op.b);
      for (const [route, [status]] of answers) {
        expect(status, route).toBe(route.startsWith('GET') ? 200 : 422);
      }
    });

    it('no tenant role, and no member without a role, gets past it; each attempt is recorded', async () => {
      const scopes: Record<string, ScopeRef> = {
        T: { level: 'T' },
        C: { level: 'C', companyId: org.company },
        B: { level: 'B', branchId: org.branch },
        W: { level: 'W', warehouseId: org.warehouse },
      };
      for (const role of [null, ...TENANT_ROLES]) {
        const seats = role ? [{ role, scope: scopes[ASSIGNABLE_SCOPES[role][0]!]! }] : [];
        const person = await h.p.member(t.id, seats);
        const { b, res } = await h.signIn(person.email);
        if (res.json<{ state: string }>().state === 'MFA_ENROLLMENT_REQUIRED') await h.enroll(b);
        const answers = await probe(b);
        for (const [route, answer] of answers) {
          expect(answer, `${role} ${route}`).toEqual([403, 'FORBIDDEN']);
        }
        const denied = await h.admin
          .selectFrom('audit.security_events')
          .select(['metadata', 'outcome'])
          .where('actor_id', '=', person.identityId)
          .where('action', '=', 'authz.permission_denied')
          .where('target_type', '=', 'platform.console')
          .orderBy('occurred_at')
          .execute();
        expect(denied.map((d) => (d.metadata as { permission: string }).permission)).toEqual(
          Object.values(PLATFORM_ROUTES),
        );
      }
    });

    it('a visitor without a session gets 401', async () => {
      for (const answer of (await probe(h.browser())).values()) {
        expect(answer).toEqual([401, 'UNAUTHENTICATED']);
      }
    });
  });

  describe('suspension blocks every write (e-3, D-14)', () => {
    it('on every write route of the tenant API, with a valid request; reads still work', async () => {
      const person = await h.p.member(t.id);
      const invitation = (
        await t.owner.post(
          '/api/v1/invitations',
          { email: uniqueEmail(), roles: [{ role: 'TA', scope: { level: 'T' } }] },
          key(),
        )
      ).json<{ id: string }>().id;
      const unit = { code: 'NEW', name: 'New' };
      const patch = { version: 1, name: 'Changed' };
      /** Route → [id for the path, valid body]. */
      const requests: Record<string, [string | null, object]> = {
        'POST /org/companies': [null, unit],
        'POST /org/branches': [null, { ...unit, companyId: org.company }],
        'POST /org/business-units': [null, { ...unit, companyId: org.company }],
        'POST /org/warehouses': [null, { ...unit, branchId: org.branch }],
        'POST /org/tax-locations': [
          null,
          { ...unit, companyId: org.company, nitku: '0123456789012345000001' },
        ],
        'PATCH /org/companies/:id/settings': [org.company, { version: 2, buMandatory: true }],
        'PATCH /org/companies/:id/numbering': [org.company, { version: 1, branchSegment: true }],
        'PUT /users/:id/roles': [
          person.membershipId,
          { version: 1, roles: [{ role: 'AUD', scope: { level: 'T' } }] },
        ],
        'POST /users/:id/disable': [person.membershipId, { version: 1, reason: 'Left' }],
        'POST /users/:id/enable': [person.membershipId, { version: 1 }],
        'POST /invitations': [
          null,
          { email: uniqueEmail('late'), roles: [{ role: 'TA', scope: { level: 'T' } }] },
        ],
        'POST /invitations/:id/resend': [invitation, { version: 1 }],
        'POST /invitations/:id/revoke': [invitation, { version: 1 }],
        'PATCH /tenant/security': [null, { version: 1, mfaRequiredForAll: true }],
      };
      for (const [path, id] of [
        ['companies', org.company],
        ['branches', org.branch],
        ['business-units', org.businessUnit],
        ['warehouses', org.warehouse],
        ['tax-locations', org.taxLocation],
      ] as const) {
        requests[`PATCH /org/${path}/:id`] = [id, patch];
        requests[`POST /org/${path}/:id/deactivate`] = [id, { version: 1 }];
        requests[`POST /org/${path}/:id/reactivate`] = [id, { version: 1 }];
      }
      const writes = tenantRoutes.filter((r) => r.method !== 'GET');
      const name = (r: Route) => `${r.method} ${r.url.replace('/api/v1', '')}`;
      expect(writes.map(name).sort()).toEqual(Object.keys(requests).sort());

      const snapshot = async () => {
        const rows = [];
        for (const table of [
          'tenancy.companies',
          'tenancy.branches',
          'tenancy.business_units',
          'tenancy.warehouses',
          'tenancy.tax_business_locations',
          'tenancy.tenant_security_settings',
          'iam.memberships',
          'iam.role_assignments',
          'iam.invitations',
          'iam.invitation_roles',
          'kernel.idempotency_records',
          'audit.audit_events',
        ]) {
          const r = await sql<{ x: string }>`
            select coalesce(md5(string_agg(x::text, ',' order by x::text)), '') as x
            from ${sql.table(table)} x where tenant_id = ${t.id}`.execute(h.admin);
          rows.push([table, r.rows[0]!.x]);
        }
        return rows;
      };

      expect((await h.change(op, t, 'suspend')).statusCode).toBe(200);
      await h.box.work(); // the notices are recorded before the comparison starts
      const before = await snapshot();
      for (const r of writes) {
        const [id, body] = requests[name(r)]!;
        const url = r.url.replace(':id', id ?? '');
        const res = await t.owner.request(r.method, url, body, key());
        expect([res.statusCode, errorCode(res)], `${name(r)} ${res.body}`).toEqual([
          403,
          'TENANT_SUSPENDED',
        ]);
      }
      expect(await snapshot()).toEqual(before);
      for (const r of tenantRoutes.filter((x) => x.method === 'GET')) {
        const kind = /\/org\/([a-z-]+)\/:id/.exec(r.url)?.[1];
        const id =
          { branches: org.branch, warehouses: org.warehouse }[kind ?? ''] ??
          { 'business-units': org.businessUnit, 'tax-locations': org.taxLocation }[kind ?? ''] ??
          org.company;
        const res = await t.owner.get(r.url.replace(':id', id));
        expect(res.statusCode, `${r.url} ${res.body}`).toBe(200);
      }

      // The same requests work again after reactivation: they were valid.
      expect((await h.change(op, t, 'reactivate')).statusCode).toBe(200);
      const [id, body] = requests['PATCH /org/warehouses/:id']!;
      expect((await t.owner.patch(`/api/v1/org/warehouses/${id}`, body)).statusCode).toBe(200);
    });

    it('nobody can join a suspended tenant with an invitation sent before', async () => {
      const email = uniqueEmail('joiner');
      await t.owner.post(
        '/api/v1/invitations',
        { email, roles: [{ role: 'TA', scope: { level: 'T' } }] },
        key(),
      );
      const token = await h.invitationToken(email);
      await h.change(op, t, 'suspend');
      expect(errorCode(await h.accept(token))).toBe('TENANT_SUSPENDED');
      await h.change(op, t, 'reactivate');
      expect((await h.accept(token)).statusCode).toBe(200);
    });
  });

  it('no address, code, token or reason of these commands reaches the log', () => {
    const text = h.logs.join('');
    expect(text.length).toBeGreaterThan(1000);
    expect(text).not.toMatch(/@example\.test|invitation#|Unpaid invoices/);
    expect(text).toContain(PLATFORM);
  });
});
