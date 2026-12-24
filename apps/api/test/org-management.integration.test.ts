import { randomBytes } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import type { LightMyRequestResponse } from 'fastify';
import { Secret } from 'otpauth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createPgPool } from '../src/db.js';
import type { Database } from '../src/db/schema.js';
import { establishTenantContext, withTenantTransaction } from '../src/db/tenant-context.js';
import { Authorizer } from '../src/iam/authorization.js';
import { parseKeyring } from '../src/iam/crypto.js';
import { hashPassword } from '../src/iam/password.js';
import type { TenantRole } from '../src/iam/permissions.js';
import { createMemoryLimiter } from '../src/iam/rate-limit.js';
import { assignRole, type ScopeRef } from '../src/iam/role-assignments.js';
import { AuthService } from '../src/iam/service.js';
import { totpCodeAt } from '../src/iam/totp.js';
import { SERVICE_IDENTITIES, serviceActor } from '../src/kernel/identity.js';
import { createCompany, createWarehouse } from '../src/tenancy/organization.js';
import { provisionTenant } from '../src/tenancy/tenant-registry.js';
import { Browser, errorCode, TEST_ORIGIN } from './support/browser.js';
import { integrationDb } from './support/integration.js';

/**
 * P0.5b organization management against real PostgreSQL through HTTP (10 §4): create, update,
 * deactivate and reactivate every unit kind, company settings and identifiers, Tax Business
 * Locations, numbering, API-03 conventions, audit, tenant and scope isolation, and the
 * permission matrix for every write action (b-1…b-8).
 */

const it_db = integrationDb();
const PASSWORD = `Synthetic pass ${randomBytes(6).toString('hex')} phrase`; // secret-scan:allow (random per run)
const seed = serviceActor(SERVICE_IDENTITIES.devSeed);
const CTX = { correlationId: 'org-mgmt-harness' };
const NPWP = '0123456789012345';
const NPWP_OTHER = '9876543210987654';
const key = () => ({ 'idempotency-key': `k-${randomBytes(8).toString('hex')}` });

type Res = LightMyRequestResponse;
const body = <T = Record<string, unknown>>(r: Res) => r.json<T>();
const fields = (r: Res) =>
  r.json<{ error: { fields?: { field: string; code: string }[] } }>().error.fields ?? [];

describe.skipIf(!it_db)('organization management (real PostgreSQL)', () => {
  let runtime: Kysely<Database>;
  let owner: Kysely<Database>;
  let admin: Kysely<Database>;
  let platform: Kysely<Database>;
  let app: ReturnType<typeof buildApp>;
  let tenantA: string;
  let tenantB: string;

  const asTenant = <T>(tenant: string, fn: Parameters<typeof withTenantTransaction<T>>[2]) =>
    withTenantTransaction(runtime, establishTenantContext(tenant, 'internal-harness'), fn);

  async function member(tenant: string, seats: { role: TenantRole; scope: ScopeRef }[] = []) {
    const email = `o-${randomBytes(5).toString('hex')}@example.test`;
    const identity = await runtime
      .insertInto('iam.identities')
      .values({ email, display_name: 'Org User', password_hash: await hashPassword(PASSWORD) })
      .returning('id')
      .executeTakeFirstOrThrow();
    await asTenant(tenant, async (tx) => {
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
    });
    return { id: identity.id, email };
  }

  async function signIn(u: { email: string }) {
    const b = new Browser(app);
    const res = await b.post('/api/v1/auth/sign-in', { email: u.email, password: PASSWORD });
    expect(res.statusCode).toBe(200);
    if (res.json<{ state: string }>().state === 'MFA_ENROLLMENT_REQUIRED') {
      const { secret } = (await b.post('/api/v1/auth/mfa/enrollment')).json<{ secret: string }>();
      const code = totpCodeAt(Buffer.from(Secret.fromBase32(secret).buffer), Date.now());
      expect((await b.post('/api/v1/auth/mfa/enrollment/confirm', { code })).statusCode).toBe(200);
    }
    return b;
  }

  async function auditFor(tenant: string, targetId: string) {
    return asTenant(tenant, (tx) =>
      tx
        .selectFrom('audit.audit_events')
        .select(['action', 'actor_id', 'changes', 'metadata', 'company_id'])
        .where('target_id', '=', targetId)
        .orderBy('occurred_at')
        .orderBy('id')
        .execute(),
    );
  }

  let ownerA: Browser;
  let ownerAId: string;

  beforeAll(async () => {
    const pool = createPgPool(it_db!.runtimeUrl, { maxConnections: 5 });
    runtime = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
    owner = new Kysely<Database>({
      dialect: new PostgresDialect({ pool: createPgPool(it_db!.ownerUrl, { maxConnections: 2 }) }),
    });
    admin = new Kysely<Database>({
      dialect: new PostgresDialect({ pool: createPgPool(it_db!.adminUrl, { maxConnections: 1 }) }),
    });
    platform = new Kysely<Database>({
      dialect: new PostgresDialect({
        pool: createPgPool(it_db!.platformUrl, { maxConnections: 2 }),
      }),
    });
    const tag = () => randomBytes(3).toString('hex').toUpperCase();
    tenantA = (await provisionTenant(platform, { code: `OM-${tag()}`, name: 'Org A' })).id;
    tenantB = (await provisionTenant(platform, { code: `OM-${tag()}`, name: 'Org B' })).id;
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
    const o = await member(tenantA, [{ role: 'TO', scope: { level: 'T' } }]);
    ownerAId = o.id;
    ownerA = await signIn(o);
  });

  afterAll(async () => {
    await app?.close();
    for (const db of [runtime, owner, admin, platform]) await db?.destroy();
  });

  /** A company created through the API, with its Head Office branch. */
  async function newCompany(
    b = ownerA,
    code = `C-${randomBytes(3).toString('hex').toUpperCase()}`,
  ) {
    const res = await b.post('/api/v1/org/companies', { code, name: `Company ${code}` }, key());
    expect(res.statusCode, res.body).toBe(201);
    const c = body<{ id: string; version: number; code: string }>(res);
    const branches = body<{ items: { id: string; code: string; version: number }[] }>(
      await b.get(`/api/v1/org/branches?companyId=${c.id}`),
    ).items;
    return { ...c, ho: branches.find((x) => x.code === 'HO')! };
  }

  // ---- API-03 conventions ---------------------------------------------------------------------

  describe('create commands, idempotency and optimistic concurrency (API-03)', () => {
    it('creates a company with exactly one Head Office branch and the numbering defaults (b-1, FR-ORG-07)', async () => {
      const c = await newCompany();
      expect(c.version).toBe(1);
      const branches = body<{ items: { code: string; isHeadOffice: boolean; status: string }[] }>(
        await ownerA.get(`/api/v1/org/branches?companyId=${c.id}`),
      ).items;
      expect(branches).toEqual([
        expect.objectContaining({ code: 'HO', isHeadOffice: true, status: 'ACTIVE' }),
      ]);
      const numbering = body<{ branchSegment: boolean; prefixes: Record<string, string> }>(
        await ownerA.get(`/api/v1/org/companies/${c.id}/numbering`),
      );
      expect(numbering.branchSegment).toBe(false);
      expect(Object.keys(numbering.prefixes)).toHaveLength(22);
      expect(numbering.prefixes).toMatchObject({
        PURCHASE_ORDER: 'PO',
        SUPPLIER_INVOICE: 'SI-AP',
        SALES_INVOICE: 'INV',
      });
      // Both are written in one transaction, so they share a timestamp: compare as a set.
      const actions = (await auditFor(tenantA, c.id)).map((a) => a.action).sort();
      expect(actions).toEqual(['tenancy.company.created', 'tenancy.numbering_settings.created']);
    });

    it('needs an Idempotency-Key; a repeat replays the first response; another body is refused', async () => {
      const code = `C-${randomBytes(3).toString('hex').toUpperCase()}`;
      const missing = await ownerA.post('/api/v1/org/companies', { code, name: 'X' });
      expect(missing.statusCode).toBe(400);
      expect(fields(missing)).toHaveLength(1);
      expect(fields(missing)[0]).toMatchObject({ field: 'Idempotency-Key', code: 'required' });

      const k = key();
      const first = await ownerA.post('/api/v1/org/companies', { code, name: 'Once' }, k);
      const again = await ownerA.post('/api/v1/org/companies', { code, name: 'Once' }, k);
      expect(first.statusCode).toBe(201);
      expect(again.statusCode).toBe(201);
      expect(body(again)).toEqual(body(first));
      const list = body<{ items: { code: string }[] }>(
        await ownerA.get('/api/v1/org/companies?limit=200'),
      );
      expect(list.items.filter((x) => x.code === code)).toHaveLength(1);

      const reused = await ownerA.post('/api/v1/org/companies', { code, name: 'Different' }, k);
      expect(reused.statusCode).toBe(409);
      expect(errorCode(reused)).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('a failed create leaves the key unused, so a corrected retry with the same key succeeds', async () => {
      const k = key();
      const bad = await ownerA.post(
        '/api/v1/org/business-units',
        { companyId: randomUuid(), code: 'BU-X', name: 'x' },
        k,
      );
      expect(bad.statusCode).toBe(404);
      const c = await newCompany();
      const ok = await ownerA.post(
        '/api/v1/org/business-units',
        { companyId: c.id, code: 'BU-X', name: 'x' },
        k,
      );
      expect(ok.statusCode).toBe(201);
    });

    it('PATCH changes only the sent fields, bumps the version, is audited, and refuses a stale version', async () => {
      const c = await newCompany();
      const res = await ownerA.patch(`/api/v1/org/companies/${c.id}`, {
        version: 1,
        name: 'Renamed Co',
      });
      expect(res.statusCode).toBe(200);
      expect(body(res)).toMatchObject({ name: 'Renamed Co', code: c.code, version: 2 });
      const stale = await ownerA.patch(`/api/v1/org/companies/${c.id}`, {
        version: 1,
        name: 'Again',
      });
      expect(stale.statusCode).toBe(409);
      expect(errorCode(stale)).toBe('STALE_VERSION');
      const same = await ownerA.patch(`/api/v1/org/companies/${c.id}`, {
        version: 2,
        name: 'Renamed Co',
      });
      expect(body(same)).toMatchObject({ version: 2 }); // no change, no new version
      const updated = (await auditFor(tenantA, c.id)).filter(
        (a) => a.action === 'tenancy.company.updated',
      );
      expect(updated).toHaveLength(1);
      expect(updated[0]).toMatchObject({
        actor_id: ownerAId,
        company_id: c.id,
        changes: { name: { before: `Company ${c.code}`, after: 'Renamed Co' } },
      });
    });

    it('an idempotency key belongs to one user and one endpoint, and must be well formed', async () => {
      const malformed = await ownerA.post(
        '/api/v1/org/companies',
        { code: 'KEY-1', name: 'x' },
        { 'idempotency-key': 'two words' },
      );
      expect(malformed.statusCode).toBe(400);
      expect(fields(malformed)[0]).toMatchObject({ field: 'Idempotency-Key' });

      const c = await newCompany();
      const k = key();
      const same = { companyId: c.id, code: 'SAME', name: 'Same body' };
      expect((await ownerA.post('/api/v1/org/branches', same, k)).statusCode).toBe(201);
      const elsewhere = await ownerA.post('/api/v1/org/business-units', same, k);
      expect(errorCode(elsewhere)).toBe('IDEMPOTENCY_KEY_REUSED');
      // Another administrator who happens to use the same key is not affected.
      const admin2 = await signIn(await member(tenantA, [{ role: 'TA', scope: { level: 'T' } }]));
      const theirs = await admin2.post(
        '/api/v1/org/business-units',
        { companyId: c.id, code: 'THEIRS', name: 'x' },
        k,
      );
      expect(theirs.statusCode, theirs.body).toBe(201);
    });

    it('every command refuses a stale version and changes nothing', async () => {
      const c = await newCompany();
      const npwp = randomDigits(16);
      await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, { version: 1, npwp });
      const make = async (path: string, extra: Record<string, unknown>) =>
        body<{ id: string }>(
          await ownerA.post(`/api/v1/org/${path}`, { code: 'V-1', name: 'V', ...extra }, key()),
        ).id;
      const units: [string, string][] = [
        ['branches', await make('branches', { companyId: c.id })],
        ['business-units', await make('business-units', { companyId: c.id })],
        ['warehouses', await make('warehouses', { branchId: c.ho.id })],
        ['tax-locations', await make('tax-locations', { companyId: c.id, nitku: `${npwp}000001` })],
      ];
      const stale = (r: Res, what: string) => {
        expect(r.statusCode, what).toBe(409);
        expect(errorCode(r), what).toBe('STALE_VERSION');
      };
      for (const [path, id] of units) {
        const url = `/api/v1/org/${path}/${id}`;
        const first = await ownerA.patch(url, { version: 1, name: 'Second' });
        expect(body(first), path).toMatchObject({ version: 2 });
        stale(await ownerA.patch(url, { version: 1, name: 'Lost update' }), `${path} update`);
        stale(await ownerA.post(`${url}/deactivate`, { version: 1 }), `${path} deactivate`);
        expect(body(await ownerA.get(url)), path).toMatchObject({
          name: 'Second',
          status: 'ACTIVE',
          version: 2,
        });
        expect((await ownerA.post(`${url}/deactivate`, { version: 2 })).statusCode, path).toBe(200);
        stale(await ownerA.post(`${url}/reactivate`, { version: 2 }), `${path} reactivate`);
        expect((await ownerA.post(`${url}/reactivate`, { version: 3 })).statusCode, path).toBe(200);
        const twice = await ownerA.post(`${url}/reactivate`, { version: 4 });
        expect(errorCode(twice), path).toBe('INVALID_STATUS_TRANSITION');
      }
      const settings = `/api/v1/org/companies/${c.id}/settings`;
      stale(await ownerA.patch(settings, { version: 1, buMandatory: true }), 'settings');
      const numbering = `/api/v1/org/companies/${c.id}/numbering`;
      await ownerA.patch(numbering, { version: 1, branchSegment: true });
      stale(await ownerA.patch(numbering, { version: 1, branchSegment: false }), 'numbering');
      expect(body(await ownerA.get(numbering))).toMatchObject({ branchSegment: true });
    });

    it('validates input: code format, unknown fields, malformed ids', async () => {
      const lower = await ownerA.post('/api/v1/org/companies', { code: 'lower', name: 'x' }, key());
      expect(lower.statusCode).toBe(422);
      expect(fields(lower)[0]).toMatchObject({ field: 'code', code: 'invalid_format' });
      const extra = await ownerA.post(
        '/api/v1/org/companies',
        { code: 'OK-1', name: 'x', tenantId: tenantB },
        key(),
      );
      expect(extra.statusCode).toBe(422);
      expect(fields(extra)[0]).toMatchObject({ code: 'unrecognized_keys' });
      const badId = await ownerA.patch('/api/v1/org/companies/nope', { version: 1 });
      expect(badId.statusCode).toBe(400);
    });
  });

  // ---- Structure rules ---------------------------------------------------------------------

  describe('units, codes and deactivation (FR-ORG-02; b-1, b-2)', () => {
    it('codes are unique within their parent; the same code under another parent is fine', async () => {
      const c1 = await newCompany();
      const c2 = await newCompany();
      const dupCompany = await ownerA.post(
        '/api/v1/org/companies',
        { code: c1.code, name: 'x' },
        key(),
      );
      expect(dupCompany.statusCode).toBe(422);
      expect(fields(dupCompany)[0]).toMatchObject({ field: 'code', code: 'duplicate' });
      for (const companyId of [c1.id, c2.id]) {
        const r = await ownerA.post(
          '/api/v1/org/branches',
          { companyId, code: 'SBY', name: 'Surabaya' },
          key(),
        );
        expect(r.statusCode).toBe(201);
      }
      const dup = await ownerA.post(
        '/api/v1/org/branches',
        { companyId: c1.id, code: 'SBY', name: 'Again' },
        key(),
      );
      expect(fields(dup)[0]).toMatchObject({ field: 'code', code: 'duplicate' });
    });

    it('a warehouse belongs to one branch and cannot be moved to another (b-2)', async () => {
      const c = await newCompany();
      const w = body<{ id: string; branchId: string; companyId: string }>(
        await ownerA.post(
          '/api/v1/org/warehouses',
          { branchId: c.ho.id, code: 'W-1', name: 'Main' },
          key(),
        ),
      );
      expect(w).toMatchObject({ branchId: c.ho.id, companyId: c.id });
      const move = await ownerA.patch(`/api/v1/org/warehouses/${w.id}`, {
        version: 1,
        branchId: c.ho.id,
      });
      expect(move.statusCode).toBe(422);
      expect(fields(move)[0]).toMatchObject({ code: 'unrecognized_keys' });
    });

    it('the last active branch cannot be deactivated; a branch with active warehouses neither (b-1)', async () => {
      const c = await newCompany();
      const last = await ownerA.post(`/api/v1/org/branches/${c.ho.id}/deactivate`, {
        version: c.ho.version,
      });
      expect(last.statusCode).toBe(409);
      expect(errorCode(last)).toBe('DEACTIVATION_BLOCKED');
      expect(fields(last)[0]).toMatchObject({ field: 'branches', code: 'last_active_branch' });

      const b2 = body<{ id: string; version: number }>(
        await ownerA.post(
          '/api/v1/org/branches',
          { companyId: c.id, code: 'B-2', name: 'Two' },
          key(),
        ),
      );
      const w = body<{ id: string; version: number }>(
        await ownerA.post(
          '/api/v1/org/warehouses',
          { branchId: b2.id, code: 'W-2', name: 'W' },
          key(),
        ),
      );
      const withStock = await ownerA.post(`/api/v1/org/branches/${b2.id}/deactivate`, {
        version: b2.version,
      });
      expect(fields(withStock)[0]).toMatchObject({ field: 'warehouses', code: 'active_children' });

      expect(
        (await ownerA.post(`/api/v1/org/warehouses/${w.id}/deactivate`, { version: w.version }))
          .statusCode,
      ).toBe(200);
      const ok = await ownerA.post(`/api/v1/org/branches/${b2.id}/deactivate`, {
        version: b2.version,
      });
      expect(ok.statusCode).toBe(200);
      expect(body(ok)).toMatchObject({ status: 'INACTIVE', version: b2.version + 1 });
      const twice = await ownerA.post(`/api/v1/org/branches/${b2.id}/deactivate`, {
        version: b2.version + 1,
      });
      expect(errorCode(twice)).toBe('INVALID_STATUS_TRANSITION');
      // Nothing new under an inactive parent, and a child cannot come back before its parent.
      const under = await ownerA.post(
        '/api/v1/org/warehouses',
        { branchId: b2.id, code: 'W-3', name: 'W' },
        key(),
      );
      expect(errorCode(under)).toBe('INACTIVE_MASTER_RECORD');
      const back = await ownerA.post(`/api/v1/org/warehouses/${w.id}/reactivate`, {
        version: w.version + 1,
      });
      expect(errorCode(back)).toBe('INACTIVE_MASTER_RECORD');
      const reb = await ownerA.post(`/api/v1/org/branches/${b2.id}/reactivate`, {
        version: b2.version + 1,
      });
      expect(body(reb)).toMatchObject({ status: 'ACTIVE' });
      const actions = (await auditFor(tenantA, b2.id)).map((a) => a.action);
      expect(actions).toEqual([
        'tenancy.branch.created',
        'tenancy.branch.deactivated',
        'tenancy.branch.reactivated',
      ]);
    });

    it('a company is deactivated after its children, together with its last branch, and returns with its Head Office', async () => {
      const c = await newCompany();
      const bu = body<{ id: string; version: number }>(
        await ownerA.post(
          '/api/v1/org/business-units',
          { companyId: c.id, code: 'RTL', name: 'Retail' },
          key(),
        ),
      );
      const blocked = await ownerA.post(`/api/v1/org/companies/${c.id}/deactivate`, { version: 1 });
      expect(fields(blocked)[0]).toMatchObject({ field: 'businessUnits', code: 'active_children' });
      await ownerA.post(`/api/v1/org/business-units/${bu.id}/deactivate`, { version: bu.version });
      const done = await ownerA.post(`/api/v1/org/companies/${c.id}/deactivate`, { version: 1 });
      expect(body(done)).toMatchObject({ status: 'INACTIVE' });
      const ho = body<{ status: string; version: number }>(
        await ownerA.get(`/api/v1/org/branches/${c.ho.id}`),
      );
      expect(ho.status).toBe('INACTIVE');
      const hoAudit = await auditFor(tenantA, c.ho.id);
      expect(hoAudit.at(-1)).toMatchObject({
        action: 'tenancy.branch.deactivated',
        metadata: { reason: 'company_deactivated' },
      });

      const back = await ownerA.post(`/api/v1/org/companies/${c.id}/reactivate`, { version: 2 });
      expect(body(back)).toMatchObject({ status: 'ACTIVE' });
      expect(
        body<{ status: string }>(await ownerA.get(`/api/v1/org/branches/${c.ho.id}`)).status,
      ).toBe('ACTIVE');
    });

    it('a company with active warehouses or more than one active branch stays active', async () => {
      const c = await newCompany();
      const w = body<{ id: string; version: number }>(
        await ownerA.post(
          '/api/v1/org/warehouses',
          { branchId: c.ho.id, code: 'W-1', name: 'W' },
          key(),
        ),
      );
      const off = () => ownerA.post(`/api/v1/org/companies/${c.id}/deactivate`, { version: 1 });
      expect(fields(await off())[0]).toMatchObject({
        field: 'warehouses',
        code: 'active_children',
      });
      await ownerA.post(`/api/v1/org/warehouses/${w.id}/deactivate`, { version: w.version });
      await ownerA.post(
        '/api/v1/org/branches',
        { companyId: c.id, code: 'B-2', name: 'Two' },
        key(),
      );
      expect(fields(await off())[0]).toMatchObject({ field: 'branches', code: 'active_children' });
    });
  });

  describe('concurrency: the company row serializes structural changes', () => {
    it('two administrators deactivating the last two branches at once leave one active (b-1)', async () => {
      const c = await newCompany();
      const b2 = body<{ id: string; version: number }>(
        await ownerA.post(
          '/api/v1/org/branches',
          { companyId: c.id, code: 'B-2', name: 'Two' },
          key(),
        ),
      );
      const ownerA2 = await signIn(await member(tenantA, [{ role: 'TA', scope: { level: 'T' } }]));
      const results = await Promise.all([
        ownerA.post(`/api/v1/org/branches/${c.ho.id}/deactivate`, { version: c.ho.version }),
        ownerA2.post(`/api/v1/org/branches/${b2.id}/deactivate`, { version: b2.version }),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      const active = body<{ items: unknown[] }>(
        await ownerA.get(`/api/v1/org/branches?companyId=${c.id}&status=ACTIVE`),
      ).items;
      expect(active).toHaveLength(1);
    });

    it('a warehouse created while its branch is deactivated never ends up under an inactive branch', async () => {
      const c = await newCompany();
      const b2 = body<{ id: string; version: number }>(
        await ownerA.post(
          '/api/v1/org/branches',
          { companyId: c.id, code: 'B-2', name: 'Two' },
          key(),
        ),
      );
      const [create, off] = await Promise.all([
        ownerA.post(
          '/api/v1/org/warehouses',
          { branchId: b2.id, code: 'W-R', name: 'Race' },
          key(),
        ),
        ownerA.post(`/api/v1/org/branches/${b2.id}/deactivate`, { version: b2.version }),
      ]);
      // Either order is fine; both succeeding is not.
      expect([create.statusCode, off.statusCode]).not.toEqual([201, 200]);
    });
  });

  // ---- Settings and identifiers -----------------------------------------------------------------

  describe('company settings and Indonesian identifiers (FR-ORG-03, FR-L10N-02…09; b-3…b-6)', () => {
    async function settings(id: string) {
      return body<Record<string, unknown> & { version: number }>(
        await ownerA.get(`/api/v1/org/companies/${id}/settings`),
      );
    }

    it('defaults: IDR, id-ID, Asia/Jakarta, January, BU optional', async () => {
      const c = await newCompany();
      expect(await settings(c.id)).toMatchObject({
        baseCurrency: 'IDR',
        baseCurrencyLocked: false,
        locale: 'id-ID',
        timezone: 'Asia/Jakarta',
        fiscalYearStartMonth: 1,
        buMandatory: false,
        npwp: null,
        pkp: false,
        taxSetup: { headOfficeLocationMissing: false },
      });
    });

    it('NPWP takes 16 digits after removing separators; 15 digits only fit the legacy field (b-3)', async () => {
      const c = await newCompany();
      const fifteen = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
        version: 1,
        npwp: '01.234.567.8-901.234',
      });
      expect(fifteen.statusCode).toBe(422);
      expect(errorCode(fifteen)).toBe('IDENTIFIER_FORMAT_INVALID');
      expect(fields(fifteen)[0]).toMatchObject({ field: 'npwp', code: 'invalid_format' });
      const nib = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
        version: 1,
        nib: '123456789012',
      });
      expect(fields(nib)[0]).toMatchObject({ field: 'nib', code: 'invalid_format' });
      const ok = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
        version: 1,
        npwp: '0123 4567 8901 2345',
        legacyNpwp: '01.234.567.8-901.234',
        nib: '1234567890123',
        legalName: 'PT Contoh Abadi Tbk',
      });
      expect(ok.statusCode, ok.body).toBe(200);
      expect(body(ok)).toMatchObject({
        npwp: NPWP,
        legacyNpwp: '012345678901234',
        nib: '1234567890123',
        legalName: 'PT Contoh Abadi Tbk',
        version: 2,
        taxSetup: { headOfficeLocationMissing: true },
      });
      const sixteenLegacy = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
        version: 2,
        legacyNpwp: NPWP,
      });
      expect(errorCode(sixteenLegacy)).toBe('IDENTIFIER_FORMAT_INVALID');
      const audit = (await auditFor(tenantA, c.id)).find(
        (a) => a.action === 'tenancy.company.settings_updated',
      );
      expect(audit?.changes).toMatchObject({ npwp: { before: null, after: NPWP } });
    });

    it('PKP needs its effective date; currency, timezone and month are checked', async () => {
      const c = await newCompany();
      const noDate = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
        version: 1,
        pkp: true,
      });
      expect(fields(noDate)[0]).toMatchObject({ field: 'pkpEffectiveDate', code: 'required' });
      const pkp = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
        version: 1,
        pkp: true,
        pkpEffectiveDate: '2026-01-01',
      });
      expect(body(pkp)).toMatchObject({ pkp: true, pkpEffectiveDate: '2026-01-01' });
      const off = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
        version: 2,
        pkp: false,
      });
      expect(body(off)).toMatchObject({ pkp: false, pkpEffectiveDate: null });
      for (const patch of [
        { baseCurrency: 'XYZ' },
        { timezone: 'Europe/Paris' },
        { fiscalYearStartMonth: 13 },
        { pkpEffectiveDate: '2026-02-30' },
        { locale: 'fr-FR' },
      ]) {
        const r = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
          version: 3,
          ...patch,
        });
        expect(r.statusCode, JSON.stringify(patch)).toBe(422);
      }
      const usd = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
        version: 3,
        baseCurrency: 'USD',
      });
      expect(body(usd)).toMatchObject({ baseCurrency: 'USD' });
    });

    it('the base currency is locked after the first posting (b-6)', async () => {
      const c = await newCompany();
      // The posting service sets this marker from P1.4; the test stands in for it.
      await sql`update tenancy.companies set first_posted_at = now() where id = ${c.id}`.execute(
        admin,
      );
      const s = await settings(c.id);
      expect(s.baseCurrencyLocked).toBe(true);
      const r = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
        version: s.version,
        baseCurrency: 'USD',
      });
      expect(r.statusCode).toBe(409);
      expect(errorCode(r)).toBe('BASE_CURRENCY_LOCKED');
      const other = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
        version: s.version,
        locale: 'en-US',
      });
      expect(other.statusCode).toBe(200);
    });

    it('a branch shows its own local time, while "today" follows the company timezone (b-5)', async () => {
      const c = await newCompany();
      const jpr = body<{ timezoneOverride: string; effectiveTimezone: string }>(
        await ownerA.post(
          '/api/v1/org/branches',
          { companyId: c.id, code: 'JPR', name: 'Jayapura', timezoneOverride: 'Asia/Jayapura' },
          key(),
        ),
      );
      expect(jpr).toMatchObject({
        timezoneOverride: 'Asia/Jayapura',
        effectiveTimezone: 'Asia/Jayapura',
      });
      expect(body(await ownerA.get(`/api/v1/org/branches/${c.ho.id}`))).toMatchObject({
        timezoneOverride: null,
        effectiveTimezone: 'Asia/Jakarta',
      });
      const s = await settings(c.id);
      const jakartaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(
        new Date(),
      );
      expect(s.today).toBe(jakartaToday);
    });
  });

  describe('Tax Business Locations and NITKU (PRD §4.2a; FR-L10N-07…09; b-3, b-4)', () => {
    /** Each company gets its own NPWP: a NITKU is unique within the tenant. */
    async function companyWithNpwp() {
      const c = await newCompany();
      const npwp = randomDigits(16);
      const r = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, { version: 1, npwp });
      expect(r.statusCode, r.body).toBe(200);
      return { ...c, npwp };
    }

    it('needs the company NPWP first, and the NITKU must belong to that taxpayer (b-3)', async () => {
      const c = await newCompany();
      const noNpwp = await ownerA.post(
        '/api/v1/org/tax-locations',
        { companyId: c.id, code: 'TKU-1', name: 'Head office', nitku: `${NPWP}000000` },
        key(),
      );
      expect(fields(noNpwp)[0]).toMatchObject({ field: 'nitku', code: 'npwp_required' });
      await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, { version: 1, npwp: NPWP });
      const other = await ownerA.post(
        '/api/v1/org/tax-locations',
        { companyId: c.id, code: 'TKU-1', name: 'x', nitku: `${NPWP_OTHER}000000` },
        key(),
      );
      expect(errorCode(other)).toBe('NPWP_NITKU_MISMATCH');
      const npwpInNitku = await ownerA.post(
        '/api/v1/org/tax-locations',
        { companyId: c.id, code: 'TKU-1', name: 'x', nitku: NPWP },
        key(),
      );
      expect(errorCode(npwpInNitku)).toBe('IDENTIFIER_FORMAT_INVALID');
      const ok = await ownerA.post(
        '/api/v1/org/tax-locations',
        {
          companyId: c.id,
          code: 'TKU-1',
          name: 'Head office',
          nitku: `${NPWP}-000000`,
          isHeadOffice: true,
        },
        key(),
      );
      expect(ok.statusCode, ok.body).toBe(201);
      expect(body(ok)).toMatchObject({ nitku: `${NPWP}000000`, isHeadOffice: true });
      expect((await ownerA.get(`/api/v1/org/companies/${c.id}/settings`)).json()).toMatchObject({
        taxSetup: { headOfficeLocationMissing: false },
      });
      const secondHo = await ownerA.post(
        '/api/v1/org/tax-locations',
        { companyId: c.id, code: 'TKU-2', name: 'x', nitku: `${NPWP}000001`, isHeadOffice: true },
        key(),
      );
      expect(fields(secondHo)[0]).toMatchObject({ field: 'isHeadOffice', code: 'duplicate' });
    });

    it('a branch links a location of its own company; renaming its code changes no tax identifier (b-4)', async () => {
      const c = await companyWithNpwp();
      const tku = body<{ id: string; nitku: string; version: number }>(
        await ownerA.post(
          '/api/v1/org/tax-locations',
          {
            companyId: c.id,
            code: 'TKU-1',
            name: 'HO',
            nitku: `${c.npwp}000000`,
            isHeadOffice: true,
          },
          key(),
        ),
      );
      const linked = await ownerA.patch(`/api/v1/org/branches/${c.ho.id}`, {
        version: c.ho.version,
        taxLocationId: tku.id,
      });
      expect(body(linked)).toMatchObject({ taxLocationId: tku.id });
      const renamed = await ownerA.patch(`/api/v1/org/branches/${c.ho.id}`, {
        version: c.ho.version + 1,
        code: 'HQ-JKT',
      });
      expect(body(renamed)).toMatchObject({ code: 'HQ-JKT', taxLocationId: tku.id });
      expect(body(await ownerA.get(`/api/v1/org/tax-locations/${tku.id}`))).toMatchObject({
        nitku: tku.nitku,
        version: tku.version,
      });
      expect((await auditFor(tenantA, tku.id)).map((a) => a.action)).toEqual([
        'tenancy.tax_business_location.created',
      ]);

      const other = await companyWithNpwp().catch(() => null);
      expect(other).not.toBeNull();
      const cross = await ownerA.patch(`/api/v1/org/branches/${other!.ho.id}`, {
        version: other!.ho.version,
        taxLocationId: tku.id,
      });
      expect(errorCode(cross)).toBe('CROSS_COMPANY_REFERENCE');
    });

    it('an inactive location still blocks an NPWP change: it could be reactivated', async () => {
      const c = await companyWithNpwp();
      const l = body<{ id: string; version: number }>(
        await ownerA.post(
          '/api/v1/org/tax-locations',
          { companyId: c.id, code: 'TKU-1', name: 'Closed', nitku: `${c.npwp}000001` },
          key(),
        ),
      );
      await ownerA.post(`/api/v1/org/tax-locations/${l.id}/deactivate`, { version: l.version });
      const change = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
        version: 2,
        npwp: randomDigits(16),
      });
      expect(errorCode(change)).toBe('NPWP_NITKU_MISMATCH');
    });

    it('locations stay consistent with the NPWP, and in-use or head-office locations stay active', async () => {
      const c = await companyWithNpwp();
      const ho = body<{ id: string; version: number }>(
        await ownerA.post(
          '/api/v1/org/tax-locations',
          {
            companyId: c.id,
            code: 'TKU-1',
            name: 'HO',
            nitku: `${c.npwp}000000`,
            isHeadOffice: true,
          },
          key(),
        ),
      );
      const s = body<{ version: number }>(
        await ownerA.get(`/api/v1/org/companies/${c.id}/settings`),
      );
      const change = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
        version: s.version,
        npwp: NPWP_OTHER,
      });
      expect(errorCode(change)).toBe('NPWP_NITKU_MISMATCH');
      const clear = await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, {
        version: s.version,
        npwp: null,
      });
      expect(errorCode(clear)).toBe('NPWP_NITKU_MISMATCH');
      const foreign = await ownerA.patch(`/api/v1/org/tax-locations/${ho.id}`, {
        version: ho.version,
        nitku: `${NPWP_OTHER}000000`,
      });
      expect(errorCode(foreign)).toBe('NPWP_NITKU_MISMATCH');
      const hoOff = await ownerA.post(`/api/v1/org/tax-locations/${ho.id}/deactivate`, {
        version: ho.version,
      });
      expect(fields(hoOff)[0]).toMatchObject({ code: 'head_office_tax_location' });

      const branchLoc = body<{ id: string; version: number }>(
        await ownerA.post(
          '/api/v1/org/tax-locations',
          { companyId: c.id, code: 'TKU-2', name: 'Branch', nitku: `${c.npwp}000001` },
          key(),
        ),
      );
      await ownerA.patch(`/api/v1/org/branches/${c.ho.id}`, {
        version: c.ho.version,
        taxLocationId: branchLoc.id,
      });
      const inUse = await ownerA.post(`/api/v1/org/tax-locations/${branchLoc.id}/deactivate`, {
        version: branchLoc.version,
      });
      expect(fields(inUse)[0]).toMatchObject({ field: 'branches', code: 'in_use' });
      const dupNitku = await ownerA.post(
        '/api/v1/org/tax-locations',
        { companyId: c.id, code: 'TKU-3', name: 'x', nitku: `${c.npwp}000001` },
        key(),
      );
      expect(fields(dupNitku)[0]).toMatchObject({ field: 'nitku', code: 'duplicate' });
    });
  });

  describe('a company with an NPWP and its head-office tax location (09 DB-25)', () => {
    it('is deactivated with its head-office location and gets it back on reactivation', async () => {
      const c = await newCompany();
      const npwp = randomDigits(16);
      await ownerA.patch(`/api/v1/org/companies/${c.id}/settings`, { version: 1, npwp });
      const ho = body<{ id: string }>(
        await ownerA.post(
          '/api/v1/org/tax-locations',
          {
            companyId: c.id,
            code: 'TKU-1',
            name: 'HO',
            nitku: `${npwp}000000`,
            isHeadOffice: true,
          },
          key(),
        ),
      );
      const other = body<{ id: string; version: number }>(
        await ownerA.post(
          '/api/v1/org/tax-locations',
          { companyId: c.id, code: 'TKU-2', name: 'Other', nitku: `${npwp}000001` },
          key(),
        ),
      );
      let version = body<{ version: number }>(
        await ownerA.get(`/api/v1/org/companies/${c.id}`),
      ).version;
      const blockedByOther = await ownerA.post(`/api/v1/org/companies/${c.id}/deactivate`, {
        version,
      });
      expect(fields(blockedByOther)[0]).toMatchObject({
        field: 'taxLocations',
        code: 'active_children',
      });

      await ownerA.post(`/api/v1/org/tax-locations/${other.id}/deactivate`, {
        version: other.version,
      });
      const off = await ownerA.post(`/api/v1/org/companies/${c.id}/deactivate`, { version });
      expect(off.statusCode, off.body).toBe(200);
      expect(body(await ownerA.get(`/api/v1/org/tax-locations/${ho.id}`))).toMatchObject({
        status: 'INACTIVE',
      });
      expect((await auditFor(tenantA, ho.id)).at(-1)).toMatchObject({
        action: 'tenancy.tax_business_location.deactivated',
        metadata: { reason: 'company_deactivated' },
      });

      version = body<{ version: number }>(off).version;
      const on = await ownerA.post(`/api/v1/org/companies/${c.id}/reactivate`, { version });
      expect(on.statusCode, on.body).toBe(200);
      expect(body(await ownerA.get(`/api/v1/org/tax-locations/${ho.id}`))).toMatchObject({
        status: 'ACTIVE',
      });
      expect(body(await ownerA.get(`/api/v1/org/tax-locations/${other.id}`))).toMatchObject({
        status: 'INACTIVE',
      });
      expect((await ownerA.get(`/api/v1/org/companies/${c.id}/settings`)).json()).toMatchObject({
        taxSetup: { headOfficeLocationMissing: false },
      });
    });
  });

  describe('numbering settings (SD-04)', () => {
    it('prefixes are validated, unique per company, and can be swapped in one request', async () => {
      const c = await newCompany();
      const dup = await ownerA.patch(`/api/v1/org/companies/${c.id}/numbering`, {
        version: 1,
        prefixes: { PURCHASE_ORDER: 'PR' },
      });
      expect(fields(dup)[0]).toMatchObject({ field: 'prefixes.PURCHASE_ORDER', code: 'duplicate' });
      const bad = await ownerA.patch(`/api/v1/org/companies/${c.id}/numbering`, {
        version: 1,
        prefixes: { PURCHASE_ORDER: 'po' },
      });
      expect(bad.statusCode).toBe(422);
      const unknown = await ownerA.patch(`/api/v1/org/companies/${c.id}/numbering`, {
        version: 1,
        prefixes: { MAGIC: 'MG' },
      });
      expect(unknown.statusCode).toBe(422);
      const swap = await ownerA.patch(`/api/v1/org/companies/${c.id}/numbering`, {
        version: 1,
        branchSegment: true,
        prefixes: { PURCHASE_ORDER: 'PR', PURCHASE_REQUEST: 'PO' },
      });
      expect(swap.statusCode, swap.body).toBe(200);
      expect(body(swap)).toMatchObject({
        branchSegment: true,
        version: 2,
        prefixes: { PURCHASE_ORDER: 'PR', PURCHASE_REQUEST: 'PO' },
      });
      const a = (await auditFor(tenantA, c.id)).find(
        (x) => x.action === 'tenancy.numbering_settings.updated',
      );
      expect(a?.changes).toEqual({
        branch_segment: { before: false, after: true },
        prefix_purchase_order: { before: 'PO', after: 'PR' },
        prefix_purchase_request: { before: 'PR', after: 'PO' },
      });
    });
  });

  // ---- Isolation and permissions ----------------------------------------------------------------

  describe('tenant isolation, scope and the permission matrix for write actions (b-8; 05 §1.4)', () => {
    it("another tenant's units are not found for any command, and lists never show them", async () => {
      const ownerB = await signIn(await member(tenantB, [{ role: 'TO', scope: { level: 'T' } }]));
      const bCompany = await newCompany(ownerB);
      const attempts = [
        ownerA.patch(`/api/v1/org/companies/${bCompany.id}`, { version: 1, name: 'Mine' }),
        ownerA.patch(`/api/v1/org/companies/${bCompany.id}/settings`, { version: 1, npwp: NPWP }),
        ownerA.patch(`/api/v1/org/companies/${bCompany.id}/numbering`, {
          version: 1,
          branchSegment: true,
        }),
        ownerA.post(`/api/v1/org/branches/${bCompany.ho.id}/deactivate`, { version: 1 }),
        ownerA.post(
          '/api/v1/org/branches',
          { companyId: bCompany.id, code: 'X-1', name: 'x' },
          key(),
        ),
        ownerA.post(
          '/api/v1/org/warehouses',
          { branchId: bCompany.ho.id, code: 'X-1', name: 'x' },
          key(),
        ),
        ownerA.get(`/api/v1/org/companies/${bCompany.id}/settings`),
      ];
      for (const r of await Promise.all(attempts)) expect(r.statusCode, r.body).toBe(404);
      const list = body<{ items: { id: string }[] }>(
        await ownerA.get(`/api/v1/org/branches?companyId=${bCompany.id}`),
      );
      expect(list.items).toEqual([]);
      const events = await owner
        .selectFrom('audit.security_events')
        .select(['target_id', 'context_tenant_id'])
        .where('actor_id', '=', ownerAId)
        .where('action', '=', 'authz.target_not_found')
        .where('target_id', 'in', [bCompany.id, bCompany.ho.id])
        .execute();
      expect(events.length).toBeGreaterThanOrEqual(7);
      expect(events.every((e) => e.context_tenant_id === tenantA)).toBe(true);
      // Tenant B's data is untouched.
      expect(body(await ownerB.get(`/api/v1/org/companies/${bCompany.id}`))).toMatchObject({
        version: 1,
        name: `Company ${bCompany.code}`,
      });
    });

    it('every role gets exactly what 05 allows on every write action', async () => {
      // A fixed structure: C1 (HO, W1) and C2, created by the seed service.
      const { c1, ho1, w1, c2 } = await asTenant(tenantA, async (tx) => {
        const one = await createCompany(tx, seed, CTX, {
          code: `PM-${randomBytes(2).toString('hex').toUpperCase()}`,
          name: 'P1',
        });
        const two = await createCompany(tx, seed, CTX, {
          code: `PM-${randomBytes(2).toString('hex').toUpperCase()}`,
          name: 'P2',
        });
        const w = await createWarehouse(tx, seed, CTX, one.headOfficeBranchId, {
          code: 'W-PM',
          name: 'W',
        });
        return { c1: one.companyId, ho1: one.headOfficeBranchId, w1: w, c2: two.companyId };
      });
      const seats: [string, { role: TenantRole; scope: ScopeRef }[]][] = [
        ['TA', [{ role: 'TA', scope: { level: 'T' } }]],
        ['CM@C1', [{ role: 'CM', scope: { level: 'C', companyId: c1 } }]],
        ['PUR@C1', [{ role: 'PUR', scope: { level: 'C', companyId: c1 } }]],
        ['SAL@B', [{ role: 'SAL', scope: { level: 'B', branchId: ho1 } }]],
        ['FIN@C1', [{ role: 'FIN', scope: { level: 'C', companyId: c1 } }]],
        ['WH@W1', [{ role: 'WH', scope: { level: 'W', warehouseId: w1 } }]],
        ['AUD@T', [{ role: 'AUD', scope: { level: 'T' } }]],
        ['AUDX@C2', [{ role: 'AUDX', scope: { level: 'C', companyId: c2 } }]],
        ['no role', []],
      ];
      // Each action with its target scope and permission; the expected status comes from the
      // policy engine fed with the same assignments (05 §1.4: not covered → 404, else 403).
      const actions: [
        string,
        (b: Browser) => Promise<Res>,
        { companyId?: string; branchId?: string; warehouseId?: string } | null,
        'tenant.org.manage' | 'tenant.numbering.manage',
      ][] = [
        [
          'create company',
          (b) =>
            b.post(
              '/api/v1/org/companies',
              { code: `Z-${randomBytes(3).toString('hex').toUpperCase()}`, name: 'z' },
              key(),
            ),
          null,
          'tenant.org.manage',
        ],
        [
          'create branch in C1',
          (b) =>
            b.post(
              '/api/v1/org/branches',
              {
                companyId: c1,
                code: `Z-${randomBytes(3).toString('hex').toUpperCase()}`,
                name: 'z',
              },
              key(),
            ),
          { companyId: c1 },
          'tenant.org.manage',
        ],
        [
          'create warehouse in HO1',
          (b) =>
            b.post(
              '/api/v1/org/warehouses',
              {
                branchId: ho1,
                code: `Z-${randomBytes(3).toString('hex').toUpperCase()}`,
                name: 'z',
              },
              key(),
            ),
          { companyId: c1, branchId: ho1 },
          'tenant.org.manage',
        ],
        [
          'create BU in C2',
          (b) =>
            b.post(
              '/api/v1/org/business-units',
              {
                companyId: c2,
                code: `Z-${randomBytes(3).toString('hex').toUpperCase()}`,
                name: 'z',
              },
              key(),
            ),
          { companyId: c2 },
          'tenant.org.manage',
        ],
        [
          'rename W1',
          (b) => b.patch(`/api/v1/org/warehouses/${w1}`, { version: 999, name: 'z' }),
          { companyId: c1, branchId: ho1, warehouseId: w1 },
          'tenant.org.manage',
        ],
        [
          'settings C1',
          (b) => b.patch(`/api/v1/org/companies/${c1}/settings`, { version: 999, locale: 'en-US' }),
          { companyId: c1 },
          'tenant.org.manage',
        ],
        [
          'numbering C1',
          (b) =>
            b.patch(`/api/v1/org/companies/${c1}/numbering`, { version: 999, branchSegment: true }),
          { companyId: c1 },
          'tenant.numbering.manage',
        ],
        [
          'deactivate C2',
          (b) => b.post(`/api/v1/org/companies/${c2}/deactivate`, { version: 999 }),
          { companyId: c2 },
          'tenant.org.manage',
        ],
      ];
      for (const [label, roleSeats] of seats) {
        const b = await signIn(await member(tenantA, roleSeats));
        const authz = new Authorizer(
          roleSeats.map((s, i) => ({
            id: String(i),
            role: s.role,
            level: s.scope.level,
            companyId: s.scope.level === 'T' ? null : c1Of(s.scope),
            branchId: s.scope.level === 'B' || s.scope.level === 'W' ? ho1 : null,
            warehouseId: s.scope.level === 'W' ? w1 : null,
          })),
        );
        for (const [name, act, target, permission] of actions) {
          const t = target ?? {};
          const expected = authz.holds(permission, t)
            ? 'allowed'
            : !target || authz.covers(t)
              ? 403
              : 404;
          const r = await act(b);
          // Allowed writes on a version-999 target fail later with STALE_VERSION (409).
          if (expected === 'allowed')
            expect([200, 201, 409], `${label}: ${name} ${r.body}`).toContain(r.statusCode);
          else expect(r.statusCode, `${label}: ${name}`).toBe(expected);
        }
      }

      function c1Of(scope: ScopeRef) {
        return scope.level === 'C' ? scope.companyId : c1;
      }
    });

    it("lists follow the caller's scope and paginate with an opaque cursor", async () => {
      const c = await newCompany();
      for (const code of ['W-A', 'W-B', 'W-C']) {
        await ownerA.post('/api/v1/org/warehouses', { branchId: c.ho.id, code, name: code }, key());
      }
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: { items: { code: string }[]; nextCursor: string | null } = body(
          await ownerA.get(
            `/api/v1/org/warehouses?companyId=${c.id}&limit=2${cursor ? `&cursor=${cursor}` : ''}`,
          ),
        );
        expect(page.items.length).toBeLessThanOrEqual(2);
        seen.push(...page.items.map((i) => i.code));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toEqual(['W-A', 'W-B', 'W-C']);
      expect((await ownerA.get('/api/v1/org/warehouses?cursor=not-a-cursor')).statusCode).toBe(400);
      expect((await ownerA.get('/api/v1/org/warehouses?limit=500')).statusCode).toBe(422);

      const whW = body<{ items: { id: string }[] }>(
        await ownerA.get(`/api/v1/org/warehouses?companyId=${c.id}&limit=1`),
      ).items[0]!;
      const wh = await signIn(
        await member(tenantA, [{ role: 'WH', scope: { level: 'W', warehouseId: whW.id } }]),
      );
      expect(
        body<{ items: { id: string }[] }>(
          await wh.get('/api/v1/org/warehouses?limit=200'),
        ).items.map((i) => i.id),
      ).toEqual([whW.id]);
      expect(body<{ items: unknown[] }>(await wh.get('/api/v1/org/companies')).items).toEqual([]);
    });

    it('settings, numbering and tax locations outside the scope are not found', async () => {
      const mine = await newCompany();
      const other = await newCompany();
      const npwp = randomDigits(16);
      await ownerA.patch(`/api/v1/org/companies/${other.id}/settings`, { version: 1, npwp });
      const tku = body<{ id: string }>(
        await ownerA.post(
          '/api/v1/org/tax-locations',
          { companyId: other.id, code: 'TKU-1', name: 'x', nitku: `${npwp}000001` },
          key(),
        ),
      );
      const cm = await signIn(
        await member(tenantA, [{ role: 'CM', scope: { level: 'C', companyId: mine.id } }]),
      );
      for (const path of ['settings', 'numbering']) {
        expect((await cm.get(`/api/v1/org/companies/${mine.id}/${path}`)).statusCode).toBe(200);
        expect((await cm.get(`/api/v1/org/companies/${other.id}/${path}`)).statusCode).toBe(404);
      }
      expect((await cm.get(`/api/v1/org/tax-locations/${tku.id}`)).statusCode).toBe(404);
    });

    it('a suspended tenant accepts no organization command (AZ-07)', async () => {
      const c = await newCompany();
      await platform
        .updateTable('tenancy.tenants')
        .set({ status: 'SUSPENDED' })
        .where('id', '=', tenantA)
        .execute();
      try {
        const r = await ownerA.patch(`/api/v1/org/companies/${c.id}`, {
          version: 1,
          name: 'Blocked',
        });
        expect(r.statusCode).toBe(403);
        expect(errorCode(r)).toBe('TENANT_SUSPENDED');
      } finally {
        await platform
          .updateTable('tenancy.tenants')
          .set({ status: 'PROVISIONED' })
          .where('id', '=', tenantA)
          .execute();
      }
    });
  });
});

function randomDigits(n: number): string {
  return Array.from(randomBytes(n), (b) => String(b % 10)).join('');
}

function randomUuid(): string {
  return crypto.randomUUID();
}
