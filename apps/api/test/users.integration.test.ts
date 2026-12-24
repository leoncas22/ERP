import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import type { LightMyRequestResponse } from 'fastify';
import { runOnce } from 'graphile-worker';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { createPgPool } from '../src/db.js';
import { JOB_SCHEMA } from '../src/db/job-schema.js';
import { withIdentityTransaction } from '../src/db/identity-context.js';
import { withInvitationTransaction } from '../src/db/invitation-context.js';
import type { Database } from '../src/db/schema.js';
import { hashToken, newOpaqueToken, parseKeyring } from '../src/iam/crypto.js';
import { consumeInvitation } from '../src/iam/invitations.js';
import { notificationSend } from '../src/iam/notification-job.js';
import type { TenantRole } from '../src/iam/permissions.js';
import { createMemoryLimiter } from '../src/iam/rate-limit.js';
import type { ScopeRef } from '../src/iam/role-assignments.js';
import { AuthService } from '../src/iam/service.js';
import { buildTaskList, graphileLogger } from '../src/jobs/runtime.js';
import { SERVICE_IDENTITIES, serviceActor } from '../src/kernel/identity.js';
import { createLogger } from '../src/kernel/logging.js';
import { MailDeliveryError, type MailMessage } from '../src/notifications/mail.js';
import { createCompany, createWarehouse } from '../src/tenancy/organization.js';
import { provisionTenant } from '../src/tenancy/tenant-registry.js';
import { Browser, errorCode, TEST_ORIGIN } from './support/browser.js';
import { integrationDb, pgFailure, SQLSTATE } from './support/integration.js';
import { people, type Person, TEST_PASSWORD } from './support/tenants.js';

/**
 * P0.5c users, invitations, role administration and email against real PostgreSQL through HTTP
 * and the real worker, with an in-memory mail transport (c-1…c-10; no SMTP server needed).
 */

const it_db = integrationDb();
const seed = serviceActor(SERVICE_IDENTITIES.devSeed);
const CTX = { correlationId: 'users-harness' };
const key = () => ({ 'idempotency-key': `k-${randomBytes(8).toString('hex')}` });
const address = () => `new-${randomBytes(5).toString('hex')}@example.test`;
const T = { level: 'T' } as const;
const owner = [{ role: 'TO', scope: T }] as { role: TenantRole; scope: ScopeRef }[];
const adminRole = [{ role: 'TA', scope: T }] as { role: TenantRole; scope: ScopeRef }[];

type Res = LightMyRequestResponse;
interface Invitation {
  id: string;
  email: string;
  status: string;
  version: number;
  expiresAt: string;
  lastSentAt: string | null;
  roles: unknown[];
}
interface Member {
  id: string;
  email: string;
  status: string;
  version: number;
  isSelf: boolean;
  roles: { role: string; scope: Record<string, string> }[];
}
const fields = (r: Res) =>
  r.json<{ error: { fields?: { field: string; code: string }[] } }>().error.fields ?? [];

describe.skipIf(!it_db)('users and invitations (real PostgreSQL and worker)', () => {
  let runtime: Kysely<Database>;
  let admin: Kysely<Database>;
  let platform: Kysely<Database>;
  let app: ReturnType<typeof buildApp>;
  let p: ReturnType<typeof people>;
  const limiter = createMemoryLimiter();
  const logs: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _e, cb) {
      logs.push(chunk.toString('utf8'));
      cb();
    },
  });

  // ---- Mail and worker ---------------------------------------------------------------------
  const outbox: MailMessage[] = [];
  let smtpDown = false;
  let onSend: ((m: MailMessage) => Promise<void>) | undefined;
  const mail = {
    async send(m: MailMessage) {
      if (smtpDown) throw new MailDeliveryError('ECONNECTION');
      await onSend?.(m);
      outbox.push(m);
    },
  };
  async function work() {
    const log = createLogger({ level: 'debug' }, stream);
    await runOnce({
      connectionString: it_db!.runtimeUrl,
      schema: JOB_SCHEMA,
      noHandleSignals: true,
      logger: graphileLogger(log),
      taskList: buildTaskList([notificationSend], {
        db: runtime,
        logger: log,
        effects: { mail, baseUrl: 'https://erp.example.test' },
      }),
    });
    await vi.waitFor(async () => {
      const r = await sql<{ n: number }>`
        select count(*)::int as n from ${sql.id(JOB_SCHEMA)}.jobs
        where task_identifier = 'notification.send' and locked_at is not null`.execute(admin);
      expect(r.rows[0]!.n).toBe(0);
    });
  }
  const mailTo = (email: string) => outbox.filter((m) => m.to === email);
  const tokenIn = (m: MailMessage | undefined) => {
    const t = /https:\/\/erp\.example\.test\/invitation#([\w-]{43})/.exec(m?.text ?? '')?.[1];
    if (!t) throw new Error('no invitation link in the email');
    return t;
  };

  interface Org {
    id: string;
    name: string;
    company: string;
    ho: string;
    warehouse: string;
    owner: Person;
    b: Browser;
  }
  async function newTenant(): Promise<Org> {
    const code = `US-${randomBytes(3).toString('hex').toUpperCase()}`;
    const { id } = await provisionTenant(platform, { code, name: `Org ${code}` });
    const o = await p.member(id, owner);
    const units = await p.asTenant(id, async (tx) => {
      const c = await createCompany(tx, seed, CTX, { code: 'CO', name: 'Company' });
      const w = await createWarehouse(tx, seed, CTX, c.headOfficeBranchId, {
        code: 'WH-1',
        name: 'W',
      });
      return { company: c.companyId, ho: c.headOfficeBranchId, warehouse: w };
    });
    return { id, name: `Org ${code}`, ...units, owner: o, b: await p.signIn(o) };
  }

  const invite = (b: Browser, email: string, roles: unknown[], extra: object = {}) =>
    b.post('/api/v1/invitations', { email, roles, ...extra }, key());
  /** Invites, delivers the email and returns the invitation with its token. */
  async function invited(b: Browser, email: string, roles: unknown[]) {
    const res = await invite(b, email, roles);
    expect(res.statusCode, res.body).toBe(201);
    await work();
    return { inv: res.json<Invitation>(), token: tokenIn(mailTo(email).at(-1)) };
  }
  const account = (extra: object = {}) => ({
    displayName: 'Rina Baru',
    password: TEST_PASSWORD,
    language: 'id',
    ...extra,
  });
  const accept = (b: Browser, token: string, body: object = { account: account() }) =>
    b.post('/api/v1/auth/invitations/accept', { token, ...body });
  const scoped = (roles: unknown[]) => roles as { role: TenantRole; scope: ScopeRef }[];
  const wh = (o: Org) => [{ role: 'WH', scope: { level: 'W', warehouseId: o.warehouse } }];

  async function members(b: Browser): Promise<Member[]> {
    const r = await b.get('/api/v1/users?limit=200');
    expect(r.statusCode, r.body).toBe(200);
    return r.json<{ items: Member[] }>().items;
  }
  const find = async (b: Browser, who: Person) =>
    (await members(b)).find((m) => m.id === who.membershipId)!;
  const auditOf = (tenant: string, targetId: string) =>
    p.asTenant(tenant, (tx) =>
      tx
        .selectFrom('audit.audit_events')
        .select(['action', 'actor_id', 'actor_type', 'changes', 'metadata'])
        .where('target_id', '=', targetId)
        .orderBy('occurred_at')
        .execute(),
    );

  let A: Org;
  let B: Org;

  beforeAll(async () => {
    const connect = (url: string, max: number) =>
      new Kysely<Database>({
        dialect: new PostgresDialect({ pool: createPgPool(url, { maxConnections: max }) }),
      });
    runtime = connect(it_db!.runtimeUrl, 6);
    admin = connect(it_db!.adminUrl, 2);
    platform = connect(it_db!.platformUrl, 1);
    p = people(runtime, () => app);
    app = buildApp({
      config: { logLevel: 'debug', version: 'test' },
      logger: { stream },
      probe: { check: () => Promise.resolve({ status: 'up', latencyMs: 0 }) },
      allowedOrigins: [TEST_ORIGIN],
      auth: {
        service: new AuthService({
          db: runtime,
          limiter,
          keyring: parseKeyring(`k1:${randomBytes(32).toString('base64')}`, 'k1'),
        }),
        db: runtime,
      },
    });
    await app.ready();
    A = await newTenant();
    B = await newTenant();
  });

  beforeEach(() => {
    smtpDown = false;
    onSend = undefined;
  });

  afterAll(async () => {
    await app?.close();
    for (const db of [runtime, admin, platform]) await db?.destroy();
  });

  // ---- Invitations ---------------------------------------------------------------------------

  describe('invite and accept (FR-IAM-01/02, FR-NOTIF-01)', () => {
    it('a new person accepts, gets the requested role only, and the link works once (US-IAM-01, c-1)', async () => {
      const email = address();
      const res = await invite(A.b, ` ${email.toUpperCase()} `, wh(A), { message: 'Halo <Rina>' });
      expect(res.statusCode, res.body).toBe(201);
      const inv = res.json<Invitation>();
      expect(inv).toMatchObject({ email, status: 'INVITED', lastSentAt: null, version: 1 });
      const days = (new Date(inv.expiresAt).getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(6.99);
      expect(days).toBeLessThanOrEqual(7);

      await work();
      expect(mailTo(email)).toHaveLength(1);
      const m = mailTo(email)[0]!;
      expect(m.subject).toBe(`Invitation to join ${A.name} on STOCKWISE`);
      expect(m.text).toContain('"Halo <Rina>"');
      expect(m.html).toContain('Halo &lt;Rina&gt;');
      const token = tokenIn(m);
      const listed = (await A.b.get('/api/v1/invitations?status=INVITED&limit=200'))
        .json<{ items: Invitation[] }>()
        .items.find((i) => i.id === inv.id);
      expect(listed?.lastSentAt).not.toBeNull();

      const b = new Browser(app);
      const preview = await b.post('/api/v1/auth/invitations/preview', { token });
      expect(preview.json()).toEqual({
        tenantName: A.name,
        email,
        expiresAt: inv.expiresAt,
        accountExists: false,
      });
      const missing = await accept(b, token, {});
      expect(fields(missing).map((f) => f.field)).toEqual(['displayName', 'password']);
      const weak = await accept(b, token, { account: account({ password: 'short' }) });
      expect(fields(weak)[0]).toMatchObject({ field: 'password', code: 'password_too_short' });

      const ok = await accept(b, token);
      expect(ok.statusCode, ok.body).toBe(200);
      expect(ok.json()).toEqual({ state: 'AUTHENTICATED' });
      const session = (await b.get('/api/v1/auth/session')).json<{
        activeTenant: { tenantId: string };
        identity: { email: string; language: string; displayName: string };
      }>();
      expect(session.activeTenant.tenantId).toBe(A.id);
      expect(session.identity).toMatchObject({ email, language: 'id', displayName: 'Rina Baru' });
      const units = (await b.get('/api/v1/org/warehouses')).json<{ items: { id: string }[] }>();
      expect(units.items.map((u) => u.id)).toEqual([A.warehouse]);
      expect((await b.get('/api/v1/org/companies')).json()).toMatchObject({ items: [] });

      const again = await accept(new Browser(app), token);
      expect(again.statusCode).toBe(410);
      expect(errorCode(again)).toBe('INVITATION_INVALID');
      const used = await p.asTenant(A.id, (tx) =>
        tx
          .selectFrom('iam.invitations')
          .select(['status', 'token_digest'])
          .where('id', '=', inv.id)
          .executeTakeFirst(),
      );
      expect(used).toEqual({ status: 'ACCEPTED', token_digest: null });
      expect((await auditOf(A.id, inv.id)).map((e) => e.action)).toEqual([
        'iam.invitation.created',
        'iam.invitation.email_sent',
        'iam.invitation.accepted',
      ]);
    });

    it('the token is only in the email: not in the database, jobs, audit, responses or logs (c-2)', async () => {
      const email = address();
      const roles = [{ role: 'FIN', scope: { level: 'C', companyId: A.company } }];
      const created = await invite(A.b, email, roles);
      const queued = await sql<{ payload: unknown }>`
        select j.payload from ${sql.id(JOB_SCHEMA)}._private_jobs j
        where j.payload::text like ${`%${created.json<Invitation>().id}%`}`.execute(admin);
      expect(queued.rows).toHaveLength(1);
      expect(queued.rows[0]!.payload).toEqual({
        v: 1,
        tenantId: A.id,
        initiatingActorId: A.owner.identityId,
        correlationId: expect.any(String) as string,
        data: { kind: 'invitation', invitationId: created.json<Invitation>().id, sendNo: 1 },
      });
      // The mail is sent with no transaction open: the digest is already committed (PC-08).
      let committed = false;
      onSend = async (m) => {
        const r = await admin
          .selectFrom('iam.invitations')
          .select('id')
          .where('token_digest', '=', hashToken(tokenIn(m)))
          .executeTakeFirst();
        committed = r !== undefined;
      };
      await work();
      expect(committed).toBe(true);
      const token = tokenIn(mailTo(email)[0]);
      const preview = await new Browser(app).post('/api/v1/auth/invitations/preview', { token });
      const accepted = await accept(new Browser(app), token);
      const list = await A.b.get('/api/v1/invitations?limit=200');
      for (const r of [created, preview, accepted, list]) expect(r.body).not.toContain(token);

      const tables = await sql<{ t: string }>`
        select format('%I.%I', n.nspname, c.relname) as t
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema')`.execute(
        admin,
      );
      expect(tables.rows.length).toBeGreaterThan(20);
      const digest = hashToken(token).toString('hex');
      for (const { t } of tables.rows) {
        const hit = await sql<{ n: number }>`
          select count(*)::int as n from ${sql.raw(t)} x
          where position(${token} in x::text) > 0
             or (${t} like 'audit.%' and position(${digest} in x::text) > 0)`.execute(admin);
        expect(hit.rows[0]!.n, t).toBe(0);
      }
      const text = logs.join('');
      expect(text).toContain('notification.send');
      expect(text).not.toContain(token);
      expect(text).not.toContain(email);
      // The masked address is the only personal data in the audit trail.
      const audit = await auditOf(A.id, created.json<Invitation>().id);
      expect(audit[0]!.changes).toMatchObject({
        email: { after: '••••test' },
        requested_roles: { after: `FIN:C:${A.company}` },
      });
    });

    it('expired, revoked and replaced links are refused; resending renews the 7 days (c-1)', async () => {
      const email = address();
      const { inv, token } = await invited(A.b, email, wh(A));
      await sql`update iam.invitations set expires_at = now() - interval '1 second' where id = ${inv.id}`.execute(
        admin,
      );
      for (const path of ['preview', 'accept']) {
        const r = await new Browser(app).post(`/api/v1/auth/invitations/${path}`, {
          token,
          ...(path === 'accept' ? { account: account() } : {}),
        });
        expect(errorCode(r), path).toBe('INVITATION_INVALID');
      }
      const expired = (await A.b.get('/api/v1/invitations?status=EXPIRED&limit=200')).json<{
        items: Invitation[];
      }>().items;
      expect(expired.map((i) => i.id)).toContain(inv.id);

      const resend = await A.b.post(`/api/v1/invitations/${inv.id}/resend`, { version: 1 });
      expect(resend.statusCode, resend.body).toBe(200);
      const fresh = resend.json<Invitation>();
      expect(fresh).toMatchObject({ status: 'INVITED', version: 2, lastSentAt: null });
      expect(new Date(fresh.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6.9 * 86_400_000);
      // The old link is dead even before the new email goes out.
      expect(errorCode(await accept(new Browser(app), token))).toBe('INVITATION_INVALID');
      await work();
      const second = tokenIn(mailTo(email).at(-1));
      expect(second).not.toBe(token);
      expect(errorCode(await accept(new Browser(app), token))).toBe('INVITATION_INVALID');

      const stale = await A.b.post(`/api/v1/invitations/${inv.id}/revoke`, { version: 1 });
      expect(errorCode(stale)).toBe('STALE_VERSION');
      const revoked = await A.b.post(`/api/v1/invitations/${inv.id}/revoke`, { version: 2 });
      expect(revoked.json()).toMatchObject({ status: 'REVOKED' });
      expect(errorCode(await accept(new Browser(app), second))).toBe('INVITATION_INVALID');
      for (const verb of ['resend', 'revoke']) {
        const r = await A.b.post(`/api/v1/invitations/${inv.id}/${verb}`, { version: 3 });
        expect(errorCode(r), verb).toBe('INVALID_STATUS_TRANSITION');
      }
    });

    it('a person with an account signs in to accept and keeps one identity (US-IAM-01 AC3)', async () => {
      const person = await p.member(
        B.id,
        [{ role: 'SAL', scope: { level: 'C', companyId: B.company } }],
        'id',
      );
      const { token } = await invited(A.b, person.email, wh(A));
      expect(mailTo(person.email)[0]!.subject).toBe(
        `Undangan bergabung dengan ${A.name} di STOCKWISE`,
      );
      const anonymous = new Browser(app);
      expect(
        (await anonymous.post('/api/v1/auth/invitations/preview', { token })).json(),
      ).toMatchObject({ accountExists: true });
      // Holding the link is not enough, and it cannot set a password for an existing account.
      expect(errorCode(await accept(anonymous, token))).toBe('UNAUTHENTICATED');
      const stranger = await p.signIn(await p.member(B.id));
      expect(errorCode(await accept(stranger, token, {}))).toBe('FORBIDDEN');

      const b = await p.signIn(person);
      const ok = await accept(b, token, {});
      expect(ok.statusCode, ok.body).toBe(200);
      const s = (await b.get('/api/v1/auth/session')).json<{
        identity: { id: string };
        memberships: { tenantId: string }[];
        activeTenant: { tenantId: string };
      }>();
      expect(s.identity.id).toBe(person.identityId);
      expect(s.memberships.map((m) => m.tenantId).sort()).toEqual([A.id, B.id].sort());
      expect(s.activeTenant.tenantId).toBe(A.id);
    });

    it('a privileged invitee enrolls MFA before reaching any data (c-8)', async () => {
      const { token } = await invited(A.b, address(), adminRole);
      const b = new Browser(app);
      expect((await accept(b, token)).json()).toEqual({ state: 'MFA_ENROLLMENT_REQUIRED' });
      expect(errorCode(await b.get('/api/v1/tenant'))).toBe('MFA_ENROLLMENT_REQUIRED');
      expect(errorCode(await b.get('/api/v1/users'))).toBe('MFA_ENROLLMENT_REQUIRED');
      await p.enroll(b);
      expect((await b.get('/api/v1/users')).statusCode).toBe(200);
    });

    it('an existing user without MFA who accepts an administrator role must enroll in every session', async () => {
      const person = await p.member(B.id);
      const [one, two] = [await p.signIn(person), await p.signIn(person)];
      const { token } = await invited(A.b, person.email, adminRole);
      expect((await accept(one, token, {})).json()).toEqual({ state: 'MFA_ENROLLMENT_REQUIRED' });
      expect(errorCode(await one.get('/api/v1/users'))).toBe('MFA_ENROLLMENT_REQUIRED');
      expect(errorCode(await two.get('/api/v1/tenant'))).toBe('MFA_ENROLLMENT_REQUIRED');
      await p.enroll(one);
      expect((await one.get('/api/v1/users')).statusCode).toBe(200);
    });

    it('one token accepted twice at once creates one account', async () => {
      const email = address();
      const { token } = await invited(A.b, email, wh(A));
      const both = await Promise.all([
        accept(new Browser(app), token),
        accept(new Browser(app), token),
      ]);
      expect(both.filter((r) => r.statusCode === 200)).toHaveLength(1);
      expect([409, 410]).toContain(both.find((r) => r.statusCode !== 200)!.statusCode);
      expect((await members(A.b)).filter((m) => m.email === email)).toHaveLength(1);
    });

    it('checks the token again on the locked row: a link replaced meanwhile is not used', async () => {
      const { inv, token } = await invited(A.b, address(), wh(A));
      const person = await p.member(B.id);
      const consume = (t: string) =>
        p.asTenant(A.id, (tx) =>
          consumeInvitation(tx, {
            invitationId: inv.id,
            token: t,
            now: new Date(),
            ctx: CTX,
            identity: () => Promise.resolve(person.identityId),
          }),
        );
      await expect(consume(newOpaqueToken())).rejects.toMatchObject({ code: 'INVITATION_INVALID' });
      await A.b.post(`/api/v1/invitations/${inv.id}/resend`, { version: 1 });
      await expect(consume(token)).rejects.toMatchObject({ code: 'INVITATION_INVALID' });
      expect((await members(A.b)).some((m) => m.email === person.email)).toBe(false);
    });

    it('refuses members, open duplicates and bad input; an expired invitation is replaced', async () => {
      expect(fields(await invite(A.b, A.owner.email, wh(A)))[0]).toMatchObject({
        field: 'email',
        code: 'already_member',
      });
      const email = address();
      const first = (await invite(A.b, email, wh(A))).json<Invitation>();
      expect(fields(await invite(A.b, email, wh(A)))[0]).toMatchObject({ code: 'already_invited' });
      await sql`update iam.invitations set expires_at = now() where id = ${first.id}`.execute(
        admin,
      );
      expect((await invite(A.b, email, adminRole)).statusCode).toBe(201);
      expect((await auditOf(A.id, first.id)).at(-1)).toMatchObject({
        action: 'iam.invitation.revoked',
        metadata: { reason: 'replaced_after_expiry' },
      });
      const bad: [unknown, string][] = [
        [[], 'roles'],
        [[{ role: 'BOSS', scope: T }], 'roles.0.role'],
        [[{ role: 'WH', scope: T }], 'roles.0.scope.level'],
        // US-IAM-02 AC2: a business unit is never a scope.
        [[{ role: 'CM', scope: { level: 'U', businessUnitId: A.company } }], 'roles.0.scope.level'],
        [[{ role: 'CM', scope: { level: 'C', branchId: A.ho } }], 'roles.0.scope.companyId'],
      ];
      for (const [roles, field] of bad) {
        const r = await invite(A.b, address(), roles as unknown[]);
        expect(r.statusCode, field).toBe(422);
        expect(fields(r).map((f) => f.field)).toContain(field);
      }
      expect((await invite(A.b, 'not-an-address', wh(A))).statusCode).toBe(422);
      // A unit of another tenant does not exist here.
      expect((await invite(A.b, address(), wh(B))).statusCode).toBe(404);
      // Repeating a request with the same key sends one invitation.
      const k = key();
      const body = { email: address(), roles: wh(A) };
      const r1 = await A.b.post('/api/v1/invitations', body, k);
      const r2 = await A.b.post('/api/v1/invitations', body, k);
      expect(r2.json()).toEqual(r1.json());
    });

    it('a suspended tenant neither invites nor accepts (AZ-07)', async () => {
      const o = await newTenant();
      const { token } = await invited(o.b, address(), wh(o));
      await platform
        .updateTable('tenancy.tenants')
        .set({ status: 'SUSPENDED' })
        .where('id', '=', o.id)
        .execute();
      expect(errorCode(await accept(new Browser(app), token))).toBe('TENANT_SUSPENDED');
      expect(errorCode(await invite(o.b, address(), wh(o)))).toBe('TENANT_SUSPENDED');
      const patch = await o.b.patch('/api/v1/tenant/security', {
        version: 1,
        mfaRequiredForAll: true,
      });
      expect(errorCode(patch)).toBe('TENANT_SUSPENDED');
    });
  });

  // ---- Delivery ------------------------------------------------------------------------------

  describe('the email job (FR-NOTIF-01; PD-05)', () => {
    it('retries with backoff, records no address, and the delivered link works (c-10)', async () => {
      const email = address();
      const inv = (await invite(A.b, email, wh(A))).json<Invitation>();
      smtpDown = true;
      await work();
      const job = async () =>
        (
          await sql<{ attempts: number; max: number; wait: number; last_error: string | null }>`
            select attempts, max_attempts as max, last_error,
                   extract(epoch from run_at - now())::float as wait
            from ${sql.id(JOB_SCHEMA)}._private_jobs
            where payload::text like ${`%${inv.id}%`}`.execute(admin)
        ).rows[0];
      const failed = (await job())!;
      expect(failed).toMatchObject({ attempts: 1, max: 10 });
      expect(failed.wait).toBeGreaterThan(0);
      expect(failed.last_error).toContain('email delivery failed: ECONNECTION');
      expect(failed.last_error).not.toContain(email);
      expect(mailTo(email)).toHaveLength(0);

      smtpDown = false;
      await sql`update ${sql.id(JOB_SCHEMA)}._private_jobs set run_at = now()
                where payload::text like ${`%${inv.id}%`}`.execute(admin);
      await work();
      expect(await job()).toBeUndefined();
      expect((await accept(new Browser(app), tokenIn(mailTo(email)[0]))).statusCode).toBe(200);
    });

    it('sends nothing for an invitation revoked or resent before the job ran', async () => {
      const [gone, twice] = [address(), address()];
      const a = (await invite(A.b, gone, wh(A))).json<Invitation>();
      await A.b.post(`/api/v1/invitations/${a.id}/revoke`, { version: 1 });
      const c = (await invite(A.b, twice, wh(A))).json<Invitation>();
      await A.b.post(`/api/v1/invitations/${c.id}/resend`, { version: 1 });
      await work();
      expect(mailTo(gone)).toHaveLength(0);
      expect(mailTo(twice)).toHaveLength(1);
      expect((await accept(new Browser(app), tokenIn(mailTo(twice)[0]))).statusCode).toBe(200);
    });
  });

  // ---- Roles ---------------------------------------------------------------------------------

  describe('role administration (FR-IAM-03; 05 footnote 3)', () => {
    const put = (b: Browser, who: Person, version: number, roles: unknown[]) =>
      b.put(`/api/v1/users/${who.membershipId}/roles`, { version, roles });

    it('replaces assignments, audits each one, and applies on the next request (c-5)', async () => {
      const user = await p.member(A.id, [
        { role: 'CM', scope: { level: 'C', companyId: A.company } },
      ]);
      const b = await p.signIn(user);
      expect(
        (await b.get('/api/v1/org/companies')).json<{ items: unknown[] }>().items,
      ).toHaveLength(1);
      const res = await put(A.b, user, 1, [...wh(A), ...wh(A)]);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({
        version: 2,
        roles: [{ role: 'WH', scope: { level: 'W', warehouseId: A.warehouse } }],
      });
      expect((await b.get('/api/v1/org/companies')).json()).toMatchObject({ items: [] });
      const trail = await p.asTenant(A.id, (tx) =>
        tx
          .selectFrom('audit.audit_events')
          .select(['action', 'changes'])
          .where('target_type', '=', 'iam.role_assignment')
          .where('actor_id', '=', A.owner.identityId)
          .where(sql<boolean>`changes::text like ${`%${user.membershipId}%`}`)
          .execute(),
      );
      expect(trail.map((e) => e.action).sort()).toEqual([
        'iam.role_assignment.created',
        'iam.role_assignment.removed',
      ]);
      // The same list again changes nothing, and an old version is refused.
      expect((await put(A.b, user, 2, wh(A))).json()).toMatchObject({ version: 2 });
      expect(errorCode(await put(A.b, user, 1, []))).toBe('STALE_VERSION');
      expect((await put(A.b, user, 2, [])).json()).toMatchObject({ roles: [], version: 3 });
      expect((await b.get('/api/v1/org/warehouses')).json()).toMatchObject({ items: [] });
    });

    it('nobody changes their own roles, Owners included (c-3, AZ-10)', async () => {
      const ta = await p.member(A.id, adminRole);
      const taB = await p.signIn(ta);
      for (const [b, who, roles] of [
        [A.b, A.owner, owner],
        [A.b, A.owner, [...owner, ...wh(A)]],
        [taB, ta, owner],
        [taB, ta, []],
      ] as const) {
        const r = await put(b, who, 1, [...roles]);
        expect(r.statusCode).toBe(403);
        expect(errorCode(r)).toBe('SELF_ROLE_ASSIGNMENT_PROHIBITED');
      }
      expect((await find(A.b, ta)).roles).toEqual([{ role: 'TA', scope: T }]);
    });

    it('an Administrator manages neither Owners nor their invitations; the last Owner stays (c-4)', async () => {
      const o = await newTenant();
      const taB = await p.signIn(await p.member(o.id, adminRole));
      const staff = await p.member(o.id);
      // The only Owner cannot be removed by anybody.
      expect(errorCode(await put(taB, o.owner, 1, []))).toBe('LAST_OWNER');
      const second = await p.member(o.id, owner);
      expect(errorCode(await put(taB, second, 1, []))).toBe('FORBIDDEN');
      expect(errorCode(await put(taB, staff, 1, owner))).toBe('FORBIDDEN');
      expect(errorCode(await invite(taB, address(), owner))).toBe('FORBIDDEN');
      const toOwner = (await invite(o.b, address(), owner)).json<Invitation>();
      for (const verb of ['resend', 'revoke']) {
        const r = await taB.post(`/api/v1/invitations/${toOwner.id}/${verb}`, { version: 1 });
        expect(errorCode(r), verb).toBe('FORBIDDEN');
      }
      // Within its own limits the Administrator works normally.
      expect((await put(taB, staff, 1, adminRole)).statusCode).toBe(200);
      expect((await put(o.b, second, 1, [])).statusCode).toBe(200);
    });

    it('only an Owner removes the Administrator role; the refused attempt is recorded (N-1)', async () => {
      const o = await newTenant();
      const ta = await p.member(o.id, adminRole);
      const other = await p.member(o.id, [...adminRole, ...scoped(wh(o))]);
      const taB = await p.signIn(ta);
      for (const roles of [[], wh(o), [{ role: 'AUD', scope: T }]]) {
        const r = await put(taB, other, 1, roles);
        expect(r.statusCode, r.body).toBe(403);
        expect(errorCode(r)).toBe('FORBIDDEN');
      }
      expect(await find(o.b, other)).toMatchObject({ version: 1, roles: { length: 2 } });
      const denied = await admin
        .selectFrom('audit.security_events')
        .select(['actor_id', 'outcome', 'target_type', 'context_tenant_id', 'metadata'])
        .where('action', '=', 'authz.permission_denied')
        .where('target_id', '=', other.membershipId)
        .execute();
      expect(denied).toHaveLength(3);
      expect(denied[0]).toEqual({
        actor_id: ta.identityId,
        outcome: 'failure',
        target_type: 'iam.membership',
        context_tenant_id: o.id,
        metadata: { permission: 'tenant.owner.manage' },
      });
      await work();
      expect(mailTo(o.owner.email)).toHaveLength(0);

      // An Owner can, and every Owner is told.
      expect((await put(o.b, other, 1, wh(o))).json()).toMatchObject({
        version: 2,
        roles: [{ role: 'WH' }],
      });
      await work();
      expect(mailTo(o.owner.email).map((m) => m.text)).toEqual([
        expect.stringContaining('no longer has the role Tenant Administrator'),
      ]);
    });

    it('an Administrator still changes every other role, also of another Administrator (N-1)', async () => {
      const o = await newTenant();
      const taB = await p.signIn(await p.member(o.id, adminRole));
      const staff = await p.member(o.id, scoped(wh(o)));
      expect((await put(taB, staff, 1, [])).json()).toMatchObject({ roles: [], version: 2 });
      const other = await p.member(o.id, [...adminRole, ...scoped(wh(o))]);
      expect((await put(taB, other, 1, adminRole)).json()).toMatchObject({
        roles: [{ role: 'TA' }],
        version: 2,
      });
    });

    it('two Owners removing each other at once leave one Owner', async () => {
      const o = await newTenant();
      const second = await p.member(o.id, owner);
      const b2 = await p.signIn(second);
      const results = await Promise.all([put(o.b, second, 1, []), put(b2, o.owner, 1, [])]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 403]);
      const left = await p.asTenant(o.id, (tx) =>
        tx.selectFrom('iam.role_assignments').select('id').where('role_code', '=', 'TO').execute(),
      );
      expect(left).toHaveLength(1);
    });

    it('a signed-in user who becomes Administrator must enroll MFA first, and Owners are told', async () => {
      const o = await newTenant();
      const user = await p.member(o.id);
      const b = await p.signIn(user);
      expect((await b.get('/api/v1/tenant')).statusCode).toBe(200);
      expect((await put(o.b, user, 1, adminRole)).statusCode).toBe(200);
      expect(errorCode(await b.get('/api/v1/users'))).toBe('MFA_ENROLLMENT_REQUIRED');
      await p.enroll(b);
      expect((await b.get('/api/v1/users')).statusCode).toBe(200);
      expect((await put(o.b, user, 2, wh(o))).statusCode).toBe(200);
      await work();
      const told = mailTo(o.owner.email);
      expect(told.map((m) => m.subject)).toEqual([
        `Administrator roles changed in ${o.name}`,
        `Administrator roles changed in ${o.name}`,
      ]);
      const texts = told.map((m) => m.text).join();
      expect(texts).toContain('now has the role Tenant Administrator');
      expect(texts).toContain('no longer has the role Tenant Administrator');
      expect(mailTo(user.email)).toHaveLength(0);
    });

    it('an enrolled user keeps working when they become Administrator', async () => {
      const user = await p.member(A.id);
      const b = await p.signIn(user);
      await p.enroll(b);
      expect((await put(A.b, user, 1, adminRole)).statusCode).toBe(200);
      expect((await b.get('/api/v1/users')).statusCode).toBe(200);
    });
  });

  // ---- Disable and enable --------------------------------------------------------------------

  describe('disabling a user (FR-IAM-05; US-IAM-03)', () => {
    const disable = (b: Browser, who: Person, version = 1, reason = 'Left the company') =>
      b.post(`/api/v1/users/${who.membershipId}/disable`, { version, reason });
    const enable = (b: Browser, who: Person, version: number) =>
      b.post(`/api/v1/users/${who.membershipId}/enable`, { version });

    it('cuts access in this tenant at once and leaves other tenants alone (c-6)', async () => {
      const user = await p.member(A.id, wh(A) as { role: TenantRole; scope: ScopeRef }[]);
      await p.join(B.id, user.identityId, []);
      const [inA, inB] = [await p.signIn(user), await p.signIn(user)];
      expect((await inA.post('/api/v1/auth/tenant', { tenantId: A.id })).statusCode).toBe(204);
      expect((await inB.post('/api/v1/auth/tenant', { tenantId: B.id })).statusCode).toBe(204);
      expect(fields(await disable(A.b, user, 1, ' '))[0]).toMatchObject({ field: 'reason' });
      const res = await disable(A.b, user);
      expect(res.json()).toMatchObject({ status: 'DISABLED', version: 2 });
      expect((await inA.get('/api/v1/tenant')).statusCode).toBe(401);
      expect((await inA.post('/api/v1/auth/refresh')).statusCode).toBe(401);
      expect((await inB.get('/api/v1/tenant')).statusCode).toBe(200);
      expect((await inB.post('/api/v1/auth/tenant', { tenantId: A.id })).statusCode).toBe(404);
      expect((await auditOf(A.id, user.membershipId)).at(-1)).toMatchObject({
        action: 'iam.membership.disabled',
        changes: { status: { before: 'ACTIVE', after: 'DISABLED' } },
        metadata: { reason: 'Left the company', sessions_revoked: 1 },
      });
      expect(errorCode(await disable(A.b, user, 2))).toBe('INVALID_STATUS_TRANSITION');
      const roles = await A.b.put(`/api/v1/users/${user.membershipId}/roles`, {
        version: 2,
        roles: [],
      });
      expect(errorCode(roles)).toBe('INVALID_STATUS_TRANSITION');
      expect(fields(await invite(A.b, user.email, wh(A)))[0]).toMatchObject({
        code: 'already_member',
      });
      expect(errorCode(await enable(A.b, user, 1))).toBe('STALE_VERSION');
      expect((await enable(A.b, user, 2)).json()).toMatchObject({ status: 'ACTIVE', version: 3 });
      expect((await inB.post('/api/v1/auth/tenant', { tenantId: A.id })).statusCode).toBe(204);
      expect(
        (await inB.get('/api/v1/org/warehouses')).json<{ items: unknown[] }>().items,
      ).toHaveLength(1);
      expect(errorCode(await enable(A.b, user, 3))).toBe('INVALID_STATUS_TRANSITION');
    });

    it('only Owners disable or enable Owners and Administrators; the last Owner stays (c-4)', async () => {
      const o = await newTenant();
      const [ta, ta2, second] = [
        await p.member(o.id, adminRole),
        await p.member(o.id, adminRole),
        await p.member(o.id, owner),
      ];
      const taB = await p.signIn(ta);
      expect(errorCode(await disable(taB, second))).toBe('FORBIDDEN');
      expect(errorCode(await disable(taB, ta2))).toBe('FORBIDDEN');
      expect((await disable(o.b, ta2)).statusCode).toBe(200);
      expect(errorCode(await enable(taB, ta2, 2))).toBe('FORBIDDEN');
      expect((await disable(o.b, second)).statusCode).toBe(200);
      expect(errorCode(await enable(taB, second, 2))).toBe('FORBIDDEN');
      expect(errorCode(await disable(o.b, o.owner))).toBe('LAST_OWNER');
      expect(errorCode(await disable(taB, o.owner))).toBe('LAST_OWNER');
      expect((await enable(o.b, second, 2)).statusCode).toBe(200);
    });

    it('an Administrator enabled again without MFA must enroll in a session they still have', async () => {
      const user = await p.member(A.id, adminRole);
      await p.join(B.id, user.identityId, []);
      expect((await disable(A.b, user)).statusCode).toBe(200);
      const b = await p.signIn(user); // only tenant B counts now: no enrollment needed
      expect((await b.get('/api/v1/tenant')).statusCode).toBe(200);
      expect((await enable(A.b, user, 2)).statusCode).toBe(200);
      expect(errorCode(await b.get('/api/v1/tenant'))).toBe('MFA_ENROLLMENT_REQUIRED');
    });
  });

  // ---- MFA for everyone ----------------------------------------------------------------------

  it('MFA for everyone applies at the next sign-in, in that tenant only (c-7, FR-IAM-06)', async () => {
    const o = await newTenant();
    const user = await p.member(o.id);
    const now = await p.signIn(user);
    expect((await o.b.get('/api/v1/tenant/security')).json()).toEqual({
      mfaRequiredForAll: false,
      version: 1,
    });
    const on = await o.b.patch('/api/v1/tenant/security', { version: 1, mfaRequiredForAll: true });
    expect(on.json()).toEqual({ mfaRequiredForAll: true, version: 2 });
    const stale = await o.b.patch('/api/v1/tenant/security', {
      version: 1,
      mfaRequiredForAll: false,
    });
    expect(errorCode(stale)).toBe('STALE_VERSION');
    expect((await auditOf(o.id, o.id)).at(-1)).toMatchObject({
      action: 'tenancy.security_settings.updated',
      changes: { second_factor_for_all: { before: false, after: true } },
    });
    expect((await now.get('/api/v1/tenant')).statusCode).toBe(200); // the open session continues
    const state = async (u: Person) =>
      (
        await new Browser(app).post('/api/v1/auth/sign-in', {
          email: u.email,
          password: TEST_PASSWORD,
        })
      ).json<{ state: string }>().state;
    expect(await state(user)).toBe('MFA_ENROLLMENT_REQUIRED');
    expect(await state(await p.member(A.id))).toBe('AUTHENTICATED');
    // A tenant that disabled the user no longer decides how they sign in elsewhere.
    await o.b.post(`/api/v1/users/${user.membershipId}/disable`, { version: 1, reason: 'Left' });
    expect(await state(user)).toBe('AUTHENTICATED');
    const { token } = await invited(o.b, address(), wh(o));
    expect((await accept(new Browser(app), token)).json()).toEqual({
      state: 'MFA_ENROLLMENT_REQUIRED',
    });
  });

  // ---- Rate limits ---------------------------------------------------------------------------

  describe('rate limits (c-9; P0.5 plan §4)', () => {
    it('50 invitations per inviter per hour, resends included', async () => {
      const o = await newTenant();
      const inv = (await invite(o.b, address(), wh(o))).json<Invitation>();
      for (let i = 0; i < 48; i++) await limiter.take('inviteSender', o.id, o.owner.identityId);
      expect(
        (await o.b.post(`/api/v1/invitations/${inv.id}/resend`, { version: 1 })).statusCode,
      ).toBe(200);
      for (const r of [
        await invite(o.b, address(), wh(o)),
        await o.b.post(`/api/v1/invitations/${inv.id}/resend`, { version: 2 }),
      ]) {
        expect(r.statusCode).toBe(429);
        expect(errorCode(r)).toBe('RATE_LIMITED');
        expect(Number(r.headers['retry-after'])).toBeGreaterThan(3000);
      }
      // Another administrator of the tenant still can.
      const ta = await p.signIn(await p.member(o.id, adminRole));
      expect((await invite(ta, address(), wh(o))).statusCode).toBe(201);
    });

    it('200 per tenant per day, and refused callers do not use it up', async () => {
      const o = await newTenant();
      const staff = await p.signIn(
        await p.member(o.id, wh(o) as { role: TenantRole; scope: ScopeRef }[]),
      );
      for (let i = 0; i < 199; i++) await limiter.take('inviteTenant', o.id);
      expect((await invite(staff, address(), wh(o))).statusCode).toBe(403);
      expect((await invite(o.b, address(), wh(o))).statusCode).toBe(201);
      const over = await invite(o.b, address(), wh(o));
      expect(over.statusCode).toBe(429);
      expect(Number(over.headers['retry-after'])).toBeGreaterThan(80_000);
    });

    it('20 accept attempts per address per 15 minutes, wrong previews included', async () => {
      const { token } = await invited(A.b, address(), wh(A));
      const b = new Browser(app, '203.0.113.77');
      for (let i = 0; i < 20; i++) {
        const r =
          i % 2
            ? await b.post('/api/v1/auth/invitations/preview', { token: newOpaqueToken() })
            : await accept(b, newOpaqueToken());
        expect(r.statusCode).toBe(410);
      }
      expect((await b.post('/api/v1/auth/invitations/preview', { token })).statusCode).toBe(429);
      expect((await accept(b, token)).statusCode).toBe(429);
      expect((await accept(new Browser(app, '203.0.113.78'), token)).statusCode).toBe(200);
    });
  });

  // ---- Isolation and permissions -------------------------------------------------------------

  describe('tenant isolation and the permission matrix (05 §1.4)', () => {
    it("another tenant's users and invitations are not found, and the attempt is recorded", async () => {
      const victim = await p.member(B.id, [
        { role: 'CM', scope: { level: 'C', companyId: B.company } },
      ]);
      const inv = (await invite(B.b, address(), wh(B))).json<Invitation>();
      const u = `/api/v1/users/${victim.membershipId}`;
      const i = `/api/v1/invitations/${inv.id}`;
      for (const r of [
        await A.b.put(`${u}/roles`, { version: 1, roles: [] }),
        await A.b.post(`${u}/disable`, { version: 1, reason: 'x' }),
        await A.b.post(`${u}/enable`, { version: 1 }),
        await A.b.post(`${i}/resend`, { version: 1 }),
        await A.b.post(`${i}/revoke`, { version: 1 }),
      ]) {
        expect(r.statusCode, r.body).toBe(404);
      }
      const events = await admin
        .selectFrom('audit.security_events')
        .select(['target_type', 'context_tenant_id'])
        .where('action', '=', 'authz.target_not_found')
        .where('target_id', 'in', [victim.membershipId, inv.id])
        .execute();
      expect(events).toHaveLength(5);
      expect(events.every((e) => e.context_tenant_id === A.id)).toBe(true);
      expect((await members(A.b)).some((m) => m.id === victim.membershipId)).toBe(false);
      expect((await A.b.get('/api/v1/invitations?limit=200')).body).not.toContain(inv.id);
      expect(await find(B.b, victim)).toMatchObject({ status: 'ACTIVE', version: 1 });
      // A company of tenant A cannot be used as a scope in tenant B.
      const cross = await B.b.put(`${u}/roles`, {
        version: 1,
        roles: [{ role: 'CM', scope: { level: 'C', companyId: A.company } }],
      });
      expect(cross.statusCode).toBe(404);
    });

    it('row-level security: an invitation is visible only to its tenant or by its own digest', async () => {
      const email = address();
      const { inv, token } = await invited(A.b, email, wh(A));
      const all = (tx: Kysely<Database>) => tx.selectFrom('iam.invitations').select('id').execute();
      const byToken = await withInvitationTransaction(runtime, hashToken(token), all);
      expect(byToken.map((r) => r.id)).toEqual([inv.id]);
      expect(await withInvitationTransaction(runtime, hashToken(newOpaqueToken()), all)).toEqual(
        [],
      );
      expect((await p.asTenant(B.id, all)).map((r) => r.id)).not.toContain(inv.id);
      expect((await pgFailure(all(runtime))).code).toBe(SQLSTATE.insufficientPrivilege);
      // The token context opens nothing else, and an identity sees only its own tenants' settings.
      const roles = await pgFailure(
        withInvitationTransaction(runtime, hashToken(token), (tx) =>
          tx.selectFrom('iam.invitation_roles').select('id').execute(),
        ),
      );
      expect(roles.code).toBe(SQLSTATE.insufficientPrivilege);
      await B.b.patch('/api/v1/tenant/security', { version: 1, mfaRequiredForAll: false });
      await sql`insert into tenancy.tenant_security_settings (tenant_id) values (${B.id}) on conflict do nothing`.execute(
        admin,
      );
      const settings = (identityId: string) =>
        withIdentityTransaction(runtime, identityId, (tx) =>
          tx.selectFrom('tenancy.tenant_security_settings').select('tenant_id').execute(),
        );
      expect(await settings(B.owner.identityId)).toEqual([{ tenant_id: B.id }]);
      expect((await settings(A.owner.identityId)).some((s) => s.tenant_id === B.id)).toBe(false);
      // The address and the roles of an invitation cannot be rewritten.
      const rewrite = await pgFailure(
        p.asTenant(A.id, (tx) =>
          tx.updateTable('iam.invitations').set({ email: 'x@example.test' }).execute(),
        ),
      );
      expect(rewrite.code).toBe(SQLSTATE.insufficientPrivilege);
    });

    it('every role gets exactly what 05 allows on user administration', async () => {
      const o = await newTenant();
      const C = { level: 'C', companyId: o.company } as const;
      const seats: [string, { role: TenantRole; scope: ScopeRef }[], boolean][] = [
        ['TO', owner, true],
        ['TA', adminRole, true],
        ['CM', [{ role: 'CM', scope: C }], false],
        ['PUR', [{ role: 'PUR', scope: C }], false],
        ['SAL', [{ role: 'SAL', scope: C }], false],
        ['WH', [{ role: 'WH', scope: { level: 'B', branchId: o.ho } }], false],
        ['FIN', [{ role: 'FIN', scope: C }], false],
        ['AUD', [{ role: 'AUD', scope: T }], false],
        ['AUDX', [{ role: 'AUDX', scope: T }], false],
        ['none', [], false],
      ];
      for (const [name, roles, allowed] of seats) {
        const b = await p.signIn(await p.member(o.id, roles));
        const target = await p.member(o.id);
        const inv = (await invite(o.b, address(), wh(o))).json<Invitation>();
        const u = `/api/v1/users/${target.membershipId}`;
        const sec = (await o.b.get('/api/v1/tenant/security')).json<{ version: number }>();
        const calls: [string, Res][] = [
          ['list users', await b.get('/api/v1/users')],
          ['set roles', await b.put(`${u}/roles`, { version: 1, roles: wh(o) })],
          ['disable', await b.post(`${u}/disable`, { version: allowed ? 2 : 1, reason: 'x' })],
          ['enable', await b.post(`${u}/enable`, { version: allowed ? 3 : 1 })],
          ['list invitations', await b.get('/api/v1/invitations')],
          ['invite', await invite(b, address(), wh(o))],
          ['resend', await b.post(`/api/v1/invitations/${inv.id}/resend`, { version: 1 })],
          [
            'revoke',
            await b.post(`/api/v1/invitations/${inv.id}/revoke`, { version: allowed ? 2 : 1 }),
          ],
          ['read security', await b.get('/api/v1/tenant/security')],
          [
            'set security',
            await b.patch('/api/v1/tenant/security', {
              version: sec.version,
              mfaRequiredForAll: false,
            }),
          ],
        ];
        for (const [action, r] of calls) {
          expect(r.statusCode, `${name}: ${action} ${r.body}`).toBe(
            allowed ? (action === 'invite' ? 201 : 200) : 403,
          );
        }
      }
    });

    it('lists paginate with an opaque cursor and filter by status', async () => {
      const o = await newTenant();
      for (let i = 0; i < 4; i++) await p.member(o.id);
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const q: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
        const page = (await o.b.get(`/api/v1/users?limit=2${q}`)).json<{
          items: Member[];
          nextCursor: string | null;
        }>();
        expect(page.items.length).toBeLessThanOrEqual(2);
        seen.push(...page.items.map((m) => m.email));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toHaveLength(5);
      expect(seen).toEqual([...seen].sort());
      expect((await members(o.b)).filter((m) => m.isSelf).map((m) => m.email)).toEqual([
        o.owner.email,
      ]);
      expect((await o.b.get('/api/v1/users?status=DISABLED')).json()).toMatchObject({ items: [] });
      expect((await o.b.get('/api/v1/users?cursor=zzz')).statusCode).toBe(400);
    });
  });
});
