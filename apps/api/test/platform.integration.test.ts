import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import type { LightMyRequestResponse } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { tenantAuditPolicy } from '../src/audit/catalog.js';
import { recordPlatformEvent } from '../src/audit/platform-events.js';
import { hashToken, newOpaqueToken } from '../src/iam/crypto.js';
import { identityEmail } from '../src/iam/identity-mail.js';
import { consumeReset, findReset } from '../src/iam/password-reset.js';
import { OperatorError } from '../src/iam/platform-operators.js';
import { totpCodeAt } from '../src/iam/totp.js';
import { defineTenantJob } from '../src/jobs/define.js';
import { enqueueSystemJob, enqueueTenantJob } from '../src/jobs/enqueue.js';
import { SERVICE_IDENTITIES, serviceActor } from '../src/kernel/identity.js';
import { assertTenantWritable } from '../src/tenancy/management.js';
import type { Browser } from './support/browser.js';
import { errorCode } from './support/browser.js';
import { integrationDb, pgFailure, SQLSTATE } from './support/integration.js';
import {
  type Operator,
  type OwnedTenant,
  PLATFORM,
  platformHarness,
  type PlatformHarness,
  REASON,
  type TenantView,
  uniqueCode,
  uniqueEmail,
} from './support/platform.js';
import { TEST_PASSWORD } from './support/tenants.js';

/**
 * P0.5e platform administration (FR-ORG-01, FR-ORG-04, Q-12, PD-03; e-1 … e-6) through HTTP and
 * the real worker. What the platform must not reach is in platform-isolation.integration.test.ts.
 */

const it_db = integrationDb();
const T = { level: 'T' } as const;
const fields = (r: LightMyRequestResponse) =>
  r.json<{ error: { fields?: { field: string; code: string }[] } }>().error.fields ?? [];
const DAY = 24 * 60 * 60_000;
/** Satisfies the format check of the column and matches no password. */
const NO_PASSWORD = '$argon2id$none';

/** A tenant job without `runsWhenSuspended`: most jobs are like this. */
const ordinaryRuns: string[] = [];
const ordinaryJob = defineTenantJob({
  name: 'test.ordinary',
  data: z.object({}).strict(),
  maxAttempts: 1,
  run: (ctx) => {
    ordinaryRuns.push(ctx.tenantId);
    return Promise.resolve();
  },
});

describe.skipIf(!it_db)('platform administration (real PostgreSQL and worker)', () => {
  let h: PlatformHarness;
  let op: Operator;

  beforeAll(async () => {
    h = await platformHarness(it_db!, [ordinaryJob]);
    op = await h.operator();
  }, 60_000);
  afterAll(() => h?.close());
  beforeEach(async () => {
    await h.limiter.reset('inviteSender', 'platform', op.id);
    await h.limiter.reset('totp', op.id);
  });

  const list = async (query = '') => {
    const r = await op.b.get(`${PLATFORM}/tenants?limit=200${query}`);
    expect(r.statusCode, r.body).toBe(200);
    return r.json<{ items: TenantView[]; nextCursor: string | null }>();
  };
  const actions = async (tenantId: string) => (await h.events({ tenantId })).map((e) => e.action);
  const subjects = (email: string) => h.box.to(email).map((m) => m.subject);

  describe('platform operators', () => {
    it('are created with the owner connection only, recorded once, with a masked address', async () => {
      const email = uniqueEmail('op');
      const first = await h.grant(email);
      expect(first).toMatchObject({ account: 'created', granted: true });
      const again = await h.grant(email);
      expect(again).toMatchObject({
        identityId: first.identityId,
        account: 'existing',
        granted: false,
      });
      const recorded = await h.events({ targetId: first.identityId });
      expect(recorded).toHaveLength(1);
      expect(recorded[0]).toMatchObject({
        action: 'platform.operator.granted',
        actor_type: 'service',
        actor_id: 'system:dev-seed',
        target_type: 'iam.platform_operator',
        context_tenant_id: null,
        metadata: { account: 'created', sessions_revoked: 0 },
      });
      expect(JSON.stringify(recorded[0])).not.toContain(email);
      for (const db of [h.runtime, h.platform]) {
        const failure = await pgFailure(
          db
            .insertInto('iam.platform_role_assignments')
            .values({ identity_id: first.identityId, role_code: 'PSA' })
            .execute(),
        );
        expect(failure.code).toBe(SQLSTATE.insufficientPrivilege);
      }
    });

    it('the command-line tool creates the first one, records it and prints no secret', async () => {
      const email = uniqueEmail('cli');
      const run = (...args: string[]) =>
        promisify(execFile)(
          process.execPath,
          ['--import', 'tsx', 'src/db/cli.ts', 'operator', ...args],
          {
            env: {
              ...process.env,
              DATABASE_MIGRATION_URL: h.urls.ownerUrl,
              NODE_ENV: 'production',
            },
          },
        );
      const [bad, done] = await Promise.all([
        run('--email', 'nobody').catch((e: { stderr: string; code: number }) => e),
        run('--email', email.toUpperCase(), '--name', 'First Operator'),
      ]);
      expect(bad).toMatchObject({ code: 1 });
      expect(bad.stderr).toMatch(/--email must be an email address; --name is required/);
      expect(done.stdout).toMatch(/is now a platform operator \(created account\)/);
      expect(done.stdout + done.stderr).not.toContain(new URL(h.urls.ownerUrl).password);
      const person = await h.admin
        .selectFrom('iam.identities')
        .select(['id', 'display_name'])
        .where('email', '=', email)
        .executeTakeFirstOrThrow();
      expect(person.display_name).toBe('First Operator');
      expect((await h.events({ targetId: person.id }))[0]).toMatchObject({
        action: 'platform.operator.granted',
        actor_id: 'system:operator-cli',
      });
      // Nobody knows the password: the person sets one with the ordinary reset link.
      const b = h.browser();
      await b.post('/api/v1/auth/password-reset/request', { email });
      await h.box.work();
      const reset = await b.post('/api/v1/auth/password-reset/complete', {
        token: h.box.token(h.box.to(email).at(-1), 'password-reset'),
        newPassword: TEST_PASSWORD,
      });
      expect(reset.statusCode, reset.body).toBe(204);
      expect((await h.signIn(email)).res.json()).toEqual({ state: 'MFA_ENROLLMENT_REQUIRED' });
    });

    it('need a second factor before anything works, and lose access when the role is removed', async () => {
      const g = await h.grant();
      const { b } = await h.signIn(g.email);
      const early = await b.get(`${PLATFORM}/tenants`);
      expect(early.statusCode).toBe(403);
      expect(errorCode(early)).toBe('MFA_ENROLLMENT_REQUIRED');
      const pending = (await b.get('/api/v1/auth/session')).json<object>();
      expect(pending).toMatchObject({ platformRole: null, mfa: { required: true } });
      await h.enroll(b);
      const session = (await b.get('/api/v1/auth/session')).json<object>();
      expect(session).toMatchObject({ platformRole: 'PSA', memberships: [], activeTenant: null });
      expect((await b.get(`${PLATFORM}/tenants`)).statusCode).toBe(200);
      await h.admin
        .deleteFrom('iam.platform_role_assignments')
        .where('identity_id', '=', g.identityId)
        .execute();
      expect(errorCode(await b.get(`${PLATFORM}/tenants`))).toBe('FORBIDDEN');
      expect((await b.get('/api/v1/auth/session')).json()).toMatchObject({ platformRole: null });
    });

    it('a session without a second factor is refused even if the role came later', async () => {
      const id = await h.p.member((await h.provision(op)).id);
      const { b } = await h.signIn(id.email);
      // Straight into the table: the account loses its membership and becomes an operator.
      await h.admin
        .deleteFrom('iam.memberships')
        .where('identity_id', '=', id.identityId)
        .execute();
      await h.admin
        .insertInto('iam.platform_role_assignments')
        .values({ identity_id: id.identityId, role_code: 'PSA' })
        .execute();
      const r = await b.get(`${PLATFORM}/tenants`);
      expect(r.statusCode).toBe(401);
      expect(errorCode(r)).toBe('MFA_REQUIRED');
    });

    it('an existing account that becomes an operator is signed out everywhere', async () => {
      const email = uniqueEmail('later');
      const identity = await h.runtime
        .insertInto('iam.identities')
        .values({ email, display_name: 'Later', password_hash: NO_PASSWORD })
        .returning('id')
        .executeTakeFirstOrThrow();
      const at = new Date(Date.now() + DAY);
      await h.runtime
        .insertInto('iam.sessions')
        .values({
          identity_id: identity.id,
          access_token_hash: hashToken(newOpaqueToken()),
          access_expires_at: at,
          refresh_token_hash: hashToken(newOpaqueToken()),
          refresh_expires_at: at,
          absolute_expires_at: at,
          auth_state: 'AUTHENTICATED',
        })
        .execute();
      expect(await h.grant(email)).toMatchObject({ account: 'existing', granted: true });
      const session = await h.admin
        .selectFrom('iam.sessions')
        .select(['revoked_at', 'revoked_reason'])
        .where('identity_id', '=', identity.id)
        .executeTakeFirstOrThrow();
      expect(session.revoked_at).not.toBeNull();
      expect(session.revoked_reason).toBe('operator_granted');
    });

    it('are never tenant members, and members never become operators, also at the same moment', async () => {
      const t = await h.provision(op);
      const member = await h.p.member(t.id);
      await expect(h.grant(member.email)).rejects.toThrow(OperatorError);
      expect(await h.events({ targetId: member.identityId })).toEqual([]);

      const operator = await h.grant();
      const join = await pgFailure(h.p.join(t.id, operator.identityId, []));
      expect(join).toMatchObject({ code: SQLSTATE.checkViolation });

      for (let i = 0; i < 5; i++) {
        const email = uniqueEmail('race');
        const { id } = await h.runtime
          .insertInto('iam.identities')
          .values({ email, display_name: 'Race', password_hash: NO_PASSWORD })
          .returning('id')
          .executeTakeFirstOrThrow();
        const results = await Promise.allSettled([h.grant(email), h.p.join(t.id, id, [])]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      }
    });
  });

  describe('provisioning (FR-ORG-01, US-ORG-01, W01)', () => {
    it('creates a PROVISIONED tenant and invites the Owner, whose acceptance activates it', async () => {
      const input = h.newTenant({ defaultLanguage: 'id' });
      const created = await op.b.post(`${PLATFORM}/tenants`, input);
      expect(created.statusCode, created.body).toBe(201);
      const t = created.json<TenantView>();
      expect(t).toMatchObject({
        code: input.code,
        name: input.name,
        status: 'PROVISIONED',
        defaultLanguage: 'id',
        ownerInvitation: {
          email: input.ownerEmail,
          name: 'Rina Pemilik',
          status: 'INVITED',
          lastSentAt: null,
        },
      });
      const life = Date.parse(t.ownerInvitation!.expiresAt) - Date.now();
      expect(life).toBeGreaterThan(7 * DAY - 60_000);
      expect(life).toBeLessThanOrEqual(7 * DAY);

      const token = await h.invitationToken(input.ownerEmail);
      const mail = h.box.to(input.ownerEmail)[0]!;
      expect(mail.subject).toMatch(/^Undangan .*PT Maju Bersama/);
      const listed = (await list(`&search=${t.code.toLowerCase()}`)).items;
      expect(listed).toHaveLength(1);
      expect(listed[0]!.ownerInvitation!.lastSentAt).not.toBeNull();

      const b = h.browser();
      const preview = await b.post('/api/v1/auth/invitations/preview', { token });
      expect(preview.json()).toMatchObject({
        tenantName: 'PT Maju Bersama',
        email: input.ownerEmail,
        accountExists: false,
        displayName: 'Rina Pemilik',
      });
      const accepted = await h.accept(token, b);
      expect(accepted.json()).toEqual({ state: 'MFA_ENROLLMENT_REQUIRED' });
      await h.enroll(b);
      const session = (await b.get('/api/v1/auth/session')).json<object>();
      expect(session).toMatchObject({
        activeTenant: { tenantId: t.id, status: 'ACTIVE' },
        platformRole: null,
      });
      expect(
        (await list(`&search=${t.code}`)).items.map((i) => [i.status, i.ownerInvitation]),
      ).toEqual([['ACTIVE', null]]);
      const company = await b.post(
        '/api/v1/org/companies',
        { code: 'C-1', name: 'First company' },
        { 'idempotency-key': 'first-company' },
      );
      expect(company.statusCode, company.body).toBe(201);

      const trail = await h.events({ tenantId: t.id });
      expect(trail.map((e) => e.action)).toEqual([
        'platform.tenant.provisioned',
        'platform.owner_invitation.created',
        'platform.tenant.activated',
      ]);
      const owner = await h.admin
        .selectFrom('iam.identities')
        .select('id')
        .where('email', '=', input.ownerEmail)
        .executeTakeFirstOrThrow();
      expect(trail.map((e) => e.actor_id)).toEqual([op.id, op.id, owner.id]);
      expect(trail[0]!.ip).toBe(op.b.remoteAddress);
      expect(trail[2]!.changes).toEqual({ status: { before: 'PROVISIONED', after: 'ACTIVE' } });
      expect(JSON.stringify(trail)).not.toContain(input.ownerEmail);
      expect(JSON.stringify(trail)).not.toContain(token);
      expect(await h.tenantTrail(t.id, 'tenancy.tenant.activated')).toHaveLength(1);
    });

    it('refuses a code that exists and bad input, and leaves nothing behind', async () => {
      const t = await h.provision(op);
      const before = (await h.events()).length;
      const duplicate = await op.b.post(
        `${PLATFORM}/tenants`,
        h.newTenant({ code: t.code, ownerEmail: uniqueEmail('never') }),
      );
      expect(duplicate.statusCode).toBe(422);
      expect(fields(duplicate)).toEqual([
        expect.objectContaining({ field: 'code', code: 'duplicate' }),
      ]);
      for (const [over, field] of [
        [{ code: 'lower-case' }, 'code'],
        [{ code: 'AB' }, 'code'],
        [{ name: '   ' }, 'name'],
        [{ ownerEmail: 'nobody' }, 'ownerEmail'],
        [{ ownerName: '' }, 'ownerName'],
        [{ defaultLanguage: 'fr' }, 'defaultLanguage'],
        [{ status: 'ACTIVE' }, '(root)'],
        [{ ownerEmail: op.email }, 'ownerEmail'],
      ] as const) {
        const r = await op.b.post(`${PLATFORM}/tenants`, h.newTenant(over));
        expect(r.statusCode, r.body).toBe(422);
        expect(fields(r).map((f) => f.field)).toEqual([field]);
      }
      expect((await h.events()).length).toBe(before);
    });

    it('sends the Owner a new link; the replaced one is dead (US-ORG-01 AC4)', async () => {
      const t = await h.provision(op);
      const email = t.ownerInvitation!.email;
      const first = await h.invitationToken(email);
      const again = await op.b.post(`${PLATFORM}/tenants/${t.id}/owner-invitation`, {
        ownerEmail: ` ${email.toUpperCase()} `,
        ownerName: 'Rina P.',
      });
      expect(again.statusCode, again.body).toBe(200);
      expect(again.json<TenantView>().ownerInvitation).toMatchObject({ email, name: 'Rina P.' });
      expect(errorCode(await h.accept(first))).toBe('LINK_INVALID'); // before the email is sent
      const second = await h.invitationToken(email);
      expect(second).not.toBe(first);
      expect(h.box.to(email)).toHaveLength(2);
      expect((await h.accept(second)).statusCode).toBe(200);
      expect(await actions(t.id)).toEqual([
        'platform.tenant.provisioned',
        'platform.owner_invitation.created',
        'platform.owner_invitation.resent',
        'platform.tenant.activated',
      ]);
    });

    it('a new invitation starts its seven days again, and only the newest email is sent', async () => {
      const t = await h.provision(op);
      const email = t.ownerInvitation!.email;
      const row = () =>
        h.admin
          .selectFrom('iam.invitations')
          .select(['version', 'expires_at'])
          .where('tenant_id', '=', t.id)
          .executeTakeFirstOrThrow();
      const shown = async () => (await list(`&search=${t.code}`)).items[0]!.ownerInvitation!;
      await h.admin
        .updateTable('iam.invitations')
        .set({ expires_at: new Date(Date.now() - 1000) })
        .where('tenant_id', '=', t.id)
        .execute();
      expect((await shown()).status).toBe('EXPIRED');
      const before = await row();
      // The first email is still waiting in the queue.
      const again = await op.b.post(`${PLATFORM}/tenants/${t.id}/owner-invitation`, {
        ownerEmail: email,
        ownerName: 'Rina',
      });
      expect(again.statusCode, again.body).toBe(200);
      const after = await row();
      expect((await shown()).status).toBe('INVITED');
      expect(Math.abs(after.expires_at.getTime() - Date.now() - 7 * DAY)).toBeLessThan(60_000);
      expect(after.version).toBe(before.version + 1);
      await h.box.work();
      expect(h.box.to(email)).toHaveLength(1);
    });

    it('accepting twice at the same moment works once and never fails inside', async () => {
      for (let i = 0; i < 3; i++) {
        const t = await h.provision(op);
        const token = await h.invitationToken(t.ownerInvitation!.email);
        const answers = await Promise.all([h.accept(token), h.accept(token)]);
        const codes = answers.map((r) => r.statusCode);
        expect(codes.filter((c) => c === 200)).toHaveLength(1);
        expect(codes.filter((c) => c >= 500)).toEqual([]);
        expect(await h.statusOf(t.id)).toBe('ACTIVE');
      }
    });

    it('a second Owner changes nothing about an active tenant', async () => {
      const t = await h.activeTenant(op);
      const email = uniqueEmail('second');
      const invited = await t.owner.post(
        '/api/v1/invitations',
        { email, roles: [{ role: 'TO', scope: T }] },
        { 'idempotency-key': randomUUID() },
      );
      expect(invited.statusCode, invited.body).toBe(201);
      expect((await h.accept(await h.invitationToken(email))).statusCode).toBe(200);
      expect((await actions(t.id)).filter((a) => a === 'platform.tenant.activated')).toHaveLength(
        1,
      );
      expect(await h.tenantTrail(t.id, 'tenancy.tenant.activated')).toHaveLength(1);
    });

    it('a corrected address revokes the link that went to the wrong one', async () => {
      const t = await h.provision(op);
      const wrong = await h.invitationToken(t.ownerInvitation!.email);
      const right = uniqueEmail('right');
      const invite = (ownerEmail: string) =>
        op.b.post(`${PLATFORM}/tenants/${t.id}/owner-invitation`, {
          ownerEmail,
          ownerName: 'Rina',
        });
      expect((await invite(right)).statusCode).toBe(200);
      expect(errorCode(await h.accept(wrong))).toBe('LINK_INVALID');
      expect(fields(await invite(op.email))).toEqual([
        expect.objectContaining({ field: 'ownerEmail', code: 'operator_address' }),
      ]);
      const open = await h.admin
        .selectFrom('iam.invitations')
        .select(['email', 'status'])
        .where('tenant_id', '=', t.id)
        .orderBy('created_at')
        .execute();
      expect(open).toEqual([
        { email: t.ownerInvitation!.email, status: 'REVOKED' },
        { email: right, status: 'INVITED' },
      ]);
      expect((await actions(t.id)).slice(2)).toEqual([
        'platform.owner_invitation.revoked',
        'platform.owner_invitation.created',
      ]);
    });

    it('invites no Owner any more once the tenant is active; its Owners do that themselves', async () => {
      const t = await h.activeTenant(op);
      const body = { ownerEmail: uniqueEmail(), ownerName: 'Somebody' };
      const r = await op.b.post(`${PLATFORM}/tenants/${t.id}/owner-invitation`, body);
      expect(r.statusCode).toBe(409);
      expect(errorCode(r)).toBe('INVALID_STATUS_TRANSITION');
      const unknown = await op.b.post(`${PLATFORM}/tenants/${randomUUID()}/owner-invitation`, body);
      expect(errorCode(unknown)).toBe('NOT_FOUND');
      await h.box.work();
      expect(h.box.to(body.ownerEmail)).toEqual([]);
    });

    it('an Administrator who accepts does not activate a tenant; only an Owner does', async () => {
      const t = await h.provision(op);
      await h.p.asTenant(t.id, async (tx) => {
        const inv = await tx
          .insertInto('iam.invitations')
          .values({
            email: uniqueEmail('ta'),
            expires_at: new Date(Date.now() + DAY),
            invited_by: op.id,
          })
          .returning(['id', 'email'])
          .executeTakeFirstOrThrow();
        await tx
          .insertInto('iam.invitation_roles')
          .values({ invitation_id: inv.id, role_code: 'TA', scope_level: 'T' })
          .execute();
        const token = newOpaqueToken();
        await tx
          .updateTable('iam.invitations')
          .set({ token_digest: hashToken(token) })
          .where('id', '=', inv.id)
          .execute();
        tokens.set(t.id, token);
      });
      expect((await h.accept(tokens.get(t.id)!)).statusCode).toBe(200);
      expect(await h.statusOf(t.id)).toBe('PROVISIONED');
      const forced = await pgFailure(
        h.p.asTenant(t.id, (tx) =>
          tx.updateTable('tenancy.tenants').set({ status: 'ACTIVE' }).execute(),
        ),
      );
      expect(forced.message).toMatch(/row-level security policy/);
    });
    const tokens = new Map<string, string>();

    it('counts invitations against the approved limits: 50 per inviter and hour, 200 per tenant and day', async () => {
      const t = await h.provision(op);
      const again = (who: Operator) =>
        who.b.post(`${PLATFORM}/tenants/${t.id}/owner-invitation`, {
          ownerEmail: t.ownerInvitation!.email,
          ownerName: 'Rina',
        });
      const busy = await h.operator('Busy Operator');
      for (let i = 0; i < 48; i++) await h.limiter.take('inviteSender', 'platform', busy.id);
      expect((await again(busy)).statusCode).toBe(200);
      expect((await busy.b.post(`${PLATFORM}/tenants`, h.newTenant())).statusCode).toBe(201);
      expect((await again(busy)).statusCode).toBe(429);
      expect((await busy.b.post(`${PLATFORM}/tenants`, h.newTenant())).statusCode).toBe(429);

      for (let i = 0; i < 198; i++) await h.limiter.take('inviteTenant', t.id); // one was busy's
      expect((await again(op)).statusCode).toBe(200);
      expect((await again(op)).statusCode).toBe(429);
    });

    it('lists tenants by code with search, status and pages', async () => {
      const tag = uniqueCode();
      const made: string[] = [];
      for (const n of ['A', 'B', 'C']) {
        made.push((await h.provision(op, { code: `${tag}-${n}`, name: `Unit_% ${n}` })).id);
      }
      const page1 = await op.b.get(`${PLATFORM}/tenants?limit=2&search=${tag}`);
      const first = page1.json<{ items: TenantView[]; nextCursor: string }>();
      expect(first.items.map((i) => i.id)).toEqual(made.slice(0, 2));
      const rest = await op.b.get(
        `${PLATFORM}/tenants?limit=2&search=${tag}&cursor=${encodeURIComponent(first.nextCursor)}`,
      );
      expect(rest.json()).toMatchObject({ items: [{ id: made[2] }], nextCursor: null });
      expect((await list(`&search=${tag}&status=ACTIVE`)).items).toEqual([]);
      // Search text is text, not a pattern.
      expect((await list('&search=_%25%20')).items.map((i) => i.id)).toEqual(made);
      expect((await list('&search=%25_')).items).toEqual([]);
      expect((await op.b.get(`${PLATFORM}/tenants?status=GONE`)).statusCode).toBe(422);
      // Registry metadata only: the list says nothing about people or business (BR-TEN-07).
      expect(Object.keys(first.items[0]!).sort()).toEqual([
        'code',
        'createdAt',
        'defaultLanguage',
        'id',
        'name',
        'ownerInvitation',
        'status',
      ]);
    });
  });

  describe('suspension and reactivation (FR-ORG-04, W25)', () => {
    let t: OwnedTenant;
    beforeAll(async () => {
      t = await h.activeTenant(op);
    }, 30_000);

    it('needs a real reason and the typed tenant code, and only fits the right status', async () => {
      for (const [over, field, code] of [
        [{ reason: 'no  ' }, 'reason', 'too_small'],
        [{ reason: undefined }, 'reason', undefined],
        [{ confirmation: t.code.toLowerCase() }, 'confirmation', 'mismatch'],
        [{ confirmation: '' }, 'confirmation', 'mismatch'],
      ] as const) {
        const r = await h.change(op, t, 'suspend', over);
        expect(r.statusCode, r.body).toBe(422);
        expect(fields(r)[0]).toMatchObject({ field, ...(code ? { code } : {}) });
      }
      expect(errorCode(await h.change(op, t, 'reactivate'))).toBe('INVALID_STATUS_TRANSITION');
      expect(errorCode(await h.change(op, await h.provision(op), 'suspend'))).toBe(
        'INVALID_STATUS_TRANSITION',
      );
      expect(errorCode(await h.change(op, { ...t, id: randomUUID() }, 'suspend'))).toBe(
        'NOT_FOUND',
      );
      expect(await h.statusOf(t.id)).toBe('ACTIVE');
    });

    it('is recorded in both trails, told to every Owner, and leaves the data readable', async () => {
      const second = await h.p.member(t.id, [{ role: 'TO', scope: T }], 'id');
      const admin = await h.p.member(t.id, [{ role: 'TA', scope: T }]);
      const suspended = await h.change(op, t, 'suspend');
      expect(suspended.statusCode, suspended.body).toBe(200);
      expect(suspended.json()).toMatchObject({ id: t.id, status: 'SUSPENDED' });
      expect((await t.owner.get('/api/v1/auth/session')).json()).toMatchObject({
        activeTenant: { status: 'SUSPENDED' },
      });
      expect((await t.owner.get('/api/v1/tenant')).json()).toMatchObject({ status: 'SUSPENDED' });
      const blocked = await t.owner.post(
        '/api/v1/org/companies',
        { code: 'C-9', name: 'Blocked' },
        { 'idempotency-key': 'blocked' },
      );
      expect(blocked.statusCode).toBe(403);
      expect(errorCode(blocked)).toBe('TENANT_SUSPENDED');
      // People can still sign in and work with their own account.
      const { b, res } = await h.signIn(second.email);
      expect(res.statusCode).toBe(200);
      const key = await h.enroll(b);
      expect((await b.get('/api/v1/users')).statusCode).toBe(200);
      h.clock.offset += 30_000;
      const password = await b.post('/api/v1/auth/password', {
        currentPassword: TEST_PASSWORD,
        newPassword: 'Another long phrase for tests 3', // secret-scan:allow (test value)
        code: totpCodeAt(key, h.now().getTime()),
      });
      expect(password.statusCode, password.body).toBe(204);

      const event = (await h.events({ tenantId: t.id })).at(-1)!;
      expect(event).toMatchObject({
        action: 'platform.tenant.suspended',
        actor_id: op.id,
        changes: { status: { before: 'ACTIVE', after: 'SUSPENDED' } },
        metadata: { reason: REASON },
      });
      const own = await h.tenantTrail(t.id, 'tenancy.tenant.suspended');
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({ actor_id: op.id, correlation_id: event.correlation_id });
      expect(own[0]!.ip).toBeNull();
      expect(JSON.stringify(own[0])).not.toContain(REASON);

      await h.box.work();
      expect(subjects(t.ownerEmail)).toContain('PT Maju Bersama is suspended');
      expect(subjects(second.email)).toContain('PT Maju Bersama ditangguhkan');
      expect(subjects(admin.email)).toEqual([]);
      // Owners still learn about security changes of other Owners.
      expect(h.box.to(t.ownerEmail).filter((m) => m.text.includes(second.email))).toHaveLength(1);
      for (const m of [...h.box.to(t.ownerEmail), ...h.box.to(second.email)]) {
        expect(m.text).not.toContain(REASON);
      }

      expect(errorCode(await h.change(op, t, 'suspend'))).toBe('INVALID_STATUS_TRANSITION');
      const back = await h.change(op, t, 'reactivate');
      expect(back.json()).toMatchObject({ status: 'ACTIVE' });
      const again = await t.owner.post(
        '/api/v1/org/companies',
        { code: 'C-9', name: 'Works again' },
        { 'idempotency-key': 'blocked' },
      );
      expect(again.statusCode, again.body).toBe(201);
      await h.box.work();
      expect(subjects(t.ownerEmail)).toContain('PT Maju Bersama is active again');
      expect(await h.tenantTrail(t.id, 'tenancy.tenant.reactivated')).toHaveLength(1);
    });

    it('waits for a write in progress, and every later write is refused', async () => {
      const company = await t.owner.post(
        '/api/v1/org/companies',
        { code: 'RACE', name: 'Race' },
        { 'idempotency-key': 'race' },
      );
      const id = company.json<{ id: string }>().id;
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let started!: () => void;
      const running = new Promise<void>((r) => (started = r));
      const write = h.p.asTenant(t.id, async (tx) => {
        await assertTenantWritable(tx);
        started();
        await gate;
        await tx
          .updateTable('tenancy.companies')
          .set({ name: 'Written before the suspension' })
          .where('id', '=', id)
          .execute();
      });
      await running;
      let done = false;
      const suspension = h.change(op, t, 'suspend').then((r) => {
        done = true;
        return r;
      });
      await waitForLock(h);
      expect(done).toBe(false);
      // A write that starts now waits for the suspension, not the other way round.
      const late = t.owner.patch(`/api/v1/org/companies/${id}`, { version: 1, name: 'Too late' });
      release();
      await write;
      expect((await suspension).statusCode).toBe(200);
      expect(errorCode(await late)).toBe('TENANT_SUSPENDED');
      expect((await t.owner.get(`/api/v1/org/companies/${id}`)).json()).toMatchObject({
        name: 'Written before the suspension',
      });
      expect((await h.change(op, t, 'reactivate')).statusCode).toBe(200);
    });

    it('two operators at the same moment: one change, one record', async () => {
      const u = await h.activeTenant(op);
      const other = await h.operator('Second Operator');
      for (const verb of ['suspend', 'reactivate', 'suspend', 'reactivate'] as const) {
        const answers = await Promise.all([h.change(op, u, verb), h.change(other, u, verb)]);
        expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      }
      expect((await actions(u.id)).filter((a) => /suspended|reactivated/.test(a))).toHaveLength(4);
    });

    it('stops ordinary background jobs, but not notices (05 SY-05)', async () => {
      const queue = () =>
        h.p.asTenant(t.id, (tx) =>
          enqueueTenantJob(tx, ordinaryJob, {}, { correlationId: `job-${randomUUID()}` }),
        );
      await queue();
      await h.box.work();
      expect(ordinaryRuns).toEqual([t.id]);
      await h.change(op, t, 'suspend');
      await queue();
      await h.box.work();
      expect(ordinaryRuns).toEqual([t.id]);
      const left = await sql<{ last_error: string }>`
        select last_error from graphile_worker.jobs where task_identifier = 'test.ordinary'`.execute(
        h.admin,
      );
      expect(left.rows).toHaveLength(1);
      expect(left.rows[0]!.last_error).toMatch(/TENANT_SUSPENDED/);
      expect((await h.change(op, t, 'reactivate')).statusCode).toBe(200);
    });

    it('the database refuses every other status change, whoever asks', async () => {
      const fresh = await h.provision(op);
      const set = (
        db: typeof h.platform,
        id: string,
        status: 'PROVISIONED' | 'ACTIVE' | 'SUSPENDED',
      ) => db.updateTable('tenancy.tenants').set({ status }).where('id', '=', id).execute();
      expect((await pgFailure(set(h.platform, fresh.id, 'SUSPENDED'))).code).toBe(
        SQLSTATE.checkViolation,
      );
      expect((await pgFailure(set(h.platform, t.id, 'PROVISIONED'))).code).toBe(
        SQLSTATE.checkViolation,
      );
      const born = await pgFailure(
        h.platform
          .insertInto('tenancy.tenants')
          .values({ code: uniqueCode(), name: 'Born active', status: 'ACTIVE' })
          .execute(),
      );
      expect(born.code).toBe(SQLSTATE.checkViolation);
      // The runtime role can neither suspend nor bring a suspended tenant back.
      const asRuntime = (status: 'ACTIVE' | 'SUSPENDED') =>
        pgFailure(
          h.p.asTenant(t.id, (tx) => tx.updateTable('tenancy.tenants').set({ status }).execute()),
        );
      expect((await asRuntime('SUSPENDED')).code).toBe(SQLSTATE.checkViolation);
      await h.change(op, t, 'suspend');
      expect((await asRuntime('ACTIVE')).code).toBe(SQLSTATE.checkViolation);
      await h.change(op, t, 'reactivate');
      expect(await h.statusOf(t.id)).toBe('ACTIVE');
    });

    it('a tenant can activate only itself, and only with an active Owner', async () => {
      const fresh = await h.provision(op);
      const seat = await h.p.member(fresh.id, [{ role: 'TO', scope: T }]);
      const owner = (status: 'ACTIVE' | 'DISABLED') =>
        h.admin
          .updateTable('iam.memberships')
          .set({ status })
          .where('id', '=', seat.membershipId)
          .execute();
      // No WHERE: the policies alone must limit the statement to the tenant's own row.
      const activate = (tenantId: string) =>
        h.p.asTenant(tenantId, (tx) =>
          tx.updateTable('tenancy.tenants').set({ status: 'ACTIVE' }).execute(),
        );
      await owner('DISABLED');
      expect((await pgFailure(activate(fresh.id))).message).toMatch(/row-level security policy/);
      await activate(t.id);
      expect(await h.statusOf(fresh.id)).toBe('PROVISIONED');
      await owner('ACTIVE');
      await activate(fresh.id);
      expect(await h.statusOf(fresh.id)).toBe('ACTIVE');
    });
  });

  describe('changing a sign-in address (Q-12, FR-MFA-08)', () => {
    const send = (o: Operator, body: Record<string, unknown>) =>
      o.b.post(`${PLATFORM}/identities/email-change`, body);
    const request = (currentEmail: string, newEmail: string, over: object = {}) => ({
      currentEmail,
      newEmail,
      confirmation: newEmail,
      reason: 'Lost access to the old mailbox; checked by phone',
      ...over,
    });

    it('moves the account, signs it out, and tells both addresses and all Owners', async () => {
      const a = await h.activeTenant(op, { name: 'PT Alfa' });
      const c = await h.activeTenant(op, { name: 'PT Cakra' });
      const person = await h.p.member(a.id, [{ role: 'TA', scope: T }]);
      await h.p.join(c.id, person.identityId, []);
      const { b } = await h.signIn(person.email);
      const fresh = uniqueEmail('new');
      // A reset link to the old address must die with the change.
      await h.browser().post('/api/v1/auth/password-reset/request', { email: person.email });
      await h.box.work();
      const oldLink = h.box.token(h.box.to(person.email).at(-1), 'password-reset');
      const stale = (await findReset(h.runtime, oldLink, new Date()))!;
      h.box.to(person.email); // the reset email itself

      const r = await send(
        op,
        request(person.email, ` ${fresh.toUpperCase()}`, { code: op.code() }),
      );
      expect(r.statusCode, r.body).toBe(204);
      expect((await b.get('/api/v1/auth/session')).statusCode).toBe(401);
      const event = (await h.events({ targetId: person.identityId })).at(-1)!;
      expect(event).toMatchObject({
        action: 'platform.identity.email_changed',
        actor_id: op.id,
        context_tenant_id: null,
        metadata: {
          reason: 'Lost access to the old mailbox; checked by phone',
          sessions_revoked: 1,
        },
      });
      expect(JSON.stringify(event)).not.toContain(person.email);
      expect(JSON.stringify(event)).not.toContain(fresh);

      await h.box.work();
      const toOld = h.box.to(person.email).at(-1)!;
      const toNew = h.box.to(fresh);
      expect(toNew).toHaveLength(1);
      expect(toOld.subject).toBe('The email address of your account was changed');
      expect(toOld.text).toContain('can no longer be used to sign in');
      expect(toOld.text).not.toContain(fresh);
      expect(toNew[0]!.text).toContain('This is the new address');
      for (const m of [toOld, toNew[0]!]) expect(m.text + m.html).not.toMatch(/https?:|href/);
      for (const o of [a, c]) {
        const notice = h.box.to(o.ownerEmail).at(-1)!;
        expect(notice.text).toContain(`to ${fresh}`);
        expect(notice.text).not.toContain(o === a ? 'PT Cakra' : 'PT Alfa');
      }

      expect((await h.signIn(person.email)).res.statusCode).toBe(401);
      expect((await h.signIn(fresh)).res.statusCode).toBe(200);
      const reset = await h.browser().post('/api/v1/auth/password-reset/complete', {
        token: oldLink,
        newPassword: 'A completely different phrase 7', // secret-scan:allow (test value)
      });
      expect(errorCode(reset)).toBe('LINK_INVALID');
      // Also when the link was checked just before the change and used just after it.
      const used = await h.runtime
        .transaction()
        .execute((tx) => consumeReset(tx, stale, oldLink, new Date()));
      expect(used).toBe(false);
    });

    it('copies later security notices to the previous address for 30 days', async () => {
      const t = await h.activeTenant(op);
      const person = await h.p.member(t.id);
      const fresh = uniqueEmail('new');
      expect((await send(op, request(person.email, fresh, { code: op.code() }))).statusCode).toBe(
        204,
      );
      await h.box.work();
      const count = () => h.box.to(person.email).length;
      const before = count();
      // The Owners learn about a new address of anybody, but not about every later change.
      const told = () => h.box.to(t.ownerEmail).filter((m) => m.text.includes(fresh)).length;
      expect(told()).toBe(1);
      const age = (days: number) =>
        h.admin
          .updateTable('iam.email_changes')
          .set({ changed_at: new Date(h.now().getTime() - days * DAY) })
          .where('identity_id', '=', person.identityId)
          .execute();
      const changePassword = async (from: string, to: string) => {
        const { b, res } = await h.signIn(fresh, from);
        expect(res.statusCode, res.body).toBe(200);
        const r = await b.post('/api/v1/auth/password', { currentPassword: from, newPassword: to });
        expect(r.statusCode, r.body).toBe(204);
        await h.box.work();
      };
      const second = 'Another long phrase for tests 2'; // secret-scan:allow (test value)
      await age(29.9);
      await changePassword(TEST_PASSWORD, second);
      expect(count()).toBe(before + 1);
      const copy = h.box.to(person.email).at(-1)!;
      expect(copy.subject).toBe('Your password was changed');
      expect(copy.text).toContain('belonged to the account until recently');
      expect(copy.text).not.toMatch(/https?:/);
      expect(told()).toBe(1);
      await age(30.1);
      await changePassword(second, TEST_PASSWORD);
      expect(count()).toBe(before + 1);

      // The address is somebody else's now: they learn nothing about the former owner.
      await age(1);
      await h.runtime
        .insertInto('iam.identities')
        .values({ email: person.email, display_name: 'Somebody else', password_hash: NO_PASSWORD })
        .execute();
      await changePassword(TEST_PASSWORD, second);
      expect(count()).toBe(before + 1);
      expect(h.box.to(fresh).at(-1)!.subject).toBe('Your password was changed');

      // A notice never goes to the former address of a different person.
      const change = await h.admin
        .selectFrom('iam.email_changes')
        .select('id')
        .where('identity_id', '=', person.identityId)
        .executeTakeFirstOrThrow();
      await h.admin
        .updateTable('iam.identities')
        .set({ email: uniqueEmail('gone') })
        .where('email', '=', person.email)
        .execute();
      const notice = { kind: 'security', notice: 'password_changed' } as const;
      const queueCopy = (identityId: string) =>
        h.runtime.transaction().execute((tx) =>
          enqueueSystemJob(
            tx,
            identityEmail,
            {
              ...notice,
              identityId,
              occurredAt: h.now().toISOString(),
              emailChangeId: change.id,
            },
            { correlationId: `job-${randomUUID()}` },
          ),
        );
      await queueCopy(op.id);
      await h.box.work();
      expect(count()).toBe(before + 1);
      await queueCopy(person.identityId);
      await h.box.work();
      expect(count()).toBe(before + 2);
    });

    it('tells each former address once, also after going back and forth', async () => {
      const t = await h.activeTenant(op);
      const person = await h.p.member(t.id);
      const [first, second, last] = [person.email, uniqueEmail('b'), uniqueEmail('c')];
      for (const [from, to] of [
        [first, second],
        [second, first],
        [first, last],
      ] as const) {
        expect((await send(op, request(from, to, { code: op.code() }))).statusCode).toBe(204);
        await h.box.work();
      }
      const before = [first, second, last].map((a) => h.box.to(a).length);
      const { b } = await h.signIn(last);
      const r = await b.post('/api/v1/auth/password', {
        currentPassword: TEST_PASSWORD,
        newPassword: 'Another long phrase for tests 4', // secret-scan:allow (test value)
      });
      expect(r.statusCode, r.body).toBe(204);
      await h.box.work();
      expect([first, second, last].map((a) => h.box.to(a).length)).toEqual(
        before.map((n) => n + 1),
      );
    });

    it('needs a fresh code of the operator each time; five wrong ones lock it', async () => {
      const t = await h.activeTenant(op);
      const person = await h.p.member(t.id);
      const o = await h.operator('Careful Operator');
      const code = o.code();
      const body = (c: unknown) => request(person.email, uniqueEmail('n'), { code: c });
      expect((await send(o, body(undefined))).statusCode).toBe(422);
      const wrong = await send(o, body(code === '000000' ? '111111' : '000000'));
      expect(wrong.statusCode).toBe(401);
      expect(errorCode(wrong)).toBe('MFA_CODE_INVALID');
      expect((await send(o, body(code))).statusCode).toBe(204);
      const moved = (
        await h.admin
          .selectFrom('iam.identities')
          .select('email')
          .where('id', '=', person.identityId)
          .executeTakeFirstOrThrow()
      ).email;
      const replay = await send(o, request(moved, uniqueEmail('n'), { code }));
      expect(errorCode(replay)).toBe('MFA_CODE_INVALID');
      // The right code cleared the count of wrong ones: five more are answered before the lock.
      for (let i = 0; i < 4; i++) {
        const again = await send(o, request(moved, uniqueEmail('n'), { code }));
        expect(again.statusCode).toBe(401);
      }
      const locked = await send(o, request(moved, uniqueEmail('n'), { code: o.code() }));
      expect(locked.statusCode).toBe(429);
      expect((await h.events({ targetId: person.identityId })).length).toBe(1);
      const steps = await h.admin
        .selectFrom('audit.security_events')
        .select('outcome')
        .where('action', '=', 'iam.mfa.step_up')
        .where('target_id', '=', o.id)
        .execute();
      expect(steps.filter((s) => s.outcome === 'success')).toHaveLength(1);
      expect(steps.filter((s) => s.outcome === 'failure').length).toBeGreaterThanOrEqual(5);
    });

    it('refuses wrong input and operator accounts, and records questions about unknown ones', async () => {
      const t = await h.activeTenant(op);
      const person = await h.p.member(t.id);
      const other = await h.p.member(t.id);
      const target = uniqueEmail('n');
      const cases: [object, string, string][] = [
        [{ confirmation: `x${target}` }, 'confirmation', 'mismatch'],
        [{ reason: 'four' }, 'reason', 'too_small'],
        [{ newEmail: person.email, confirmation: person.email }, 'newEmail', 'unchanged'],
        [{ newEmail: other.email, confirmation: other.email }, 'newEmail', 'duplicate'],
      ];
      for (const [over, field, code] of cases) {
        const r = await send(op, request(person.email, target, { code: op.code(), ...over }));
        expect(r.statusCode, r.body).toBe(422);
        expect(fields(r)[0]).toMatchObject({ field, code });
      }
      const nobody = uniqueEmail('nobody');
      const unknown = await send(op, request(nobody, target, { code: op.code() }));
      expect(fields(unknown)[0]).toMatchObject({ field: 'currentEmail', code: 'unknown_account' });
      const trace = await h.admin
        .selectFrom('audit.security_events')
        .select(['metadata', 'outcome'])
        .where('action', '=', 'platform.identity.email_change')
        .where('actor_id', '=', op.id)
        .execute();
      expect(trace).toHaveLength(1);
      expect(trace[0]).toMatchObject({
        outcome: 'failure',
        metadata: { reason: 'unknown_account' },
      });
      expect(JSON.stringify(trace)).not.toContain(nobody);

      const colleague = await h.grant();
      for (const email of [op.email, colleague.email]) {
        const r = await send(op, request(email, uniqueEmail('n'), { code: op.code() }));
        expect(r.statusCode, r.body).toBe(403);
      }
      expect(await h.events({ targetId: person.identityId })).toEqual([]);
      expect(
        await h.admin
          .selectFrom('iam.email_changes')
          .selectAll()
          .where('new_email', '=', target)
          .execute(),
      ).toEqual([]);
    });

    it('the history of addresses cannot be changed, and nobody changes their own', async () => {
      for (const statement of [
        sql`update iam.email_changes set changed_at = now()`,
        sql`delete from iam.email_changes`,
      ]) {
        for (const db of [h.runtime, h.platform]) {
          expect((await pgFailure(statement.execute(db))).code).toBe(
            SQLSTATE.insufficientPrivilege,
          );
        }
      }
      const own = await pgFailure(
        h.platform
          .insertInto('iam.email_changes')
          .values({
            identity_id: op.id,
            changed_by: op.id,
            previous_email: op.email,
            new_email: uniqueEmail('n'),
          })
          .execute(),
      );
      expect(own.code).toBe(SQLSTATE.checkViolation);
    });
  });

  describe('platform audit trail (PD-03, FR-AUD-01/02/08)', () => {
    const read = (query: string, b: Browser = op.b) => b.get(`${PLATFORM}/audit?${query}`);
    interface Page {
      items: {
        id: string;
        action: string;
        occurredAt: string;
        actor: { id: string; name: string | null };
        tenant: { id: string; code: string } | null;
      }[];
      nextCursor: string | null;
    }

    it('nobody can change or remove a record, and only the platform role reads it', async () => {
      const own = () => h.admin.selectFrom('audit.platform_events').select('id');
      const { id } = await own().limit(1).executeTakeFirstOrThrow();
      for (const db of [h.platform, h.runtime]) {
        for (const q of [
          sql`update audit.platform_events set action = 'platform.x.y' where id = ${id}`,
          sql`delete from audit.platform_events where id = ${id}`,
          sql`truncate audit.platform_events`,
        ]) {
          expect((await pgFailure(q.execute(db))).code).toBe(SQLSTATE.insufficientPrivilege);
        }
      }
      for (const db of [h.owner, h.admin]) {
        for (const q of [
          sql`update audit.platform_events set action = 'platform.x.y' where id = ${id}`,
          sql`delete from audit.platform_events where id = ${id}`,
          sql`truncate audit.platform_events`,
        ]) {
          expect((await pgFailure(q.execute(db))).message).toMatch(/append-only/);
        }
      }
      const peek = await pgFailure(
        h.runtime.selectFrom('audit.platform_events').select('id').execute(),
      );
      expect(peek.code).toBe(SQLSTATE.insufficientPrivilege);
    });

    it('a tenant transaction can write only the activation of its own tenant', async () => {
      const a = await h.provision(op);
      const b = await h.provision(op);
      const write = (action: `platform.${string}`, tenantId: string | null) =>
        h.p.asTenant(a.id, (tx) =>
          recordPlatformEvent(
            tx,
            tenantAuditPolicy,
            serviceActor(SERVICE_IDENTITIES.devSeed),
            { correlationId: 'test-forged' },
            { action, tenantId },
          ),
        );
      for (const [action, id] of [
        ['platform.tenant.activated', b.id],
        ['platform.tenant.activated', null],
        ['platform.tenant.suspended', a.id],
      ] as const) {
        expect((await pgFailure(write(action, id))).message).toMatch(/row-level security policy/);
      }
    });

    it('keeps allow-listed fields only, and an event that cannot be written stops the action', async () => {
      const t = await h.provision(op);
      const event = (tx: Parameters<typeof recordPlatformEvent>[0], correlationId: string) =>
        recordPlatformEvent(
          tx,
          tenantAuditPolicy,
          { type: 'user', id: op.id },
          { correlationId, userAgent: `agent ${newOpaqueToken()}` },
          {
            action: 'platform.tenant.test',
            tenantId: t.id,
            targetId: t.id,
            before: { name: 'Old', owner_password: 'hunter2' }, // secret-scan:allow (test value)
            after: { name: 'New', npwp: '0123456789012345' },
            metadata: { reason: 'Because', body: 'whole request' },
          },
        );
      const written = await h.platform.transaction().execute((tx) => event(tx, 'test-allow-list'));
      const row = (await h.events({ tenantId: t.id })).find((e) => e.id === written.id)!;
      expect(row.changes).toEqual({ name: { before: 'Old', after: 'New' } });
      expect(row.metadata).toEqual({ reason: 'Because' });
      expect(JSON.stringify(row)).not.toMatch(/hunter2|0123456789|whole request/);

      const failed = h.platform.transaction().execute(async (tx) => {
        await tx
          .updateTable('tenancy.tenants')
          .set({ name: 'Never' })
          .where('id', '=', t.id)
          .execute();
        await event(tx, 'bad id');
      });
      await expect(failed).rejects.toThrow('INVALID_CORRELATION_ID');
      expect((await list(`&search=${t.code}`)).items[0]!.name).toBe('PT Maju Bersama');
    });

    it('shows newest first with names, filters by tenant and action, and pages without gaps', async () => {
      const t = await h.activeTenant(op);
      await h.change(op, t, 'suspend');
      await h.change(op, t, 'reactivate');
      const all = (await read(`tenantId=${t.id.toUpperCase()}`)).json<Page>();
      expect(all.items.map((i) => i.action)).toEqual([
        'platform.tenant.reactivated',
        'platform.tenant.suspended',
        'platform.tenant.activated',
        'platform.owner_invitation.created',
        'platform.tenant.provisioned',
      ]);
      expect(all.items[0]).toMatchObject({
        actor: { type: 'user', id: op.id, name: op.name },
        target: { type: 'tenancy.tenant', id: t.id },
        tenant: { id: t.id, code: t.code, name: t.name },
        metadata: { reason: REASON },
      });
      expect(all.items[2]!.actor.name).toBe('Rina Pemilik');
      expect(JSON.stringify(all)).not.toContain(op.b.remoteAddress);
      const some = await read(`tenantId=${t.id}&action=platform.tenant.suspended`);
      expect(some.json<Page>().items).toHaveLength(1);

      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: Page = (
          await read(
            `tenantId=${t.id}&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
          )
        ).json();
        seen.push(...page.items.map((i) => i.id));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toEqual(all.items.map((i) => i.id));
    });

    it('pages through records that are only microseconds apart', async () => {
      const t = await h.provision(op);
      const ids = Array.from({ length: 5 }, () => randomUUID());
      for (const [i, id] of ids.entries()) {
        await sql`
          insert into audit.platform_events
            (id, occurred_at, actor_type, actor_id, action, target_type, context_tenant_id,
             correlation_id)
          values (${id}, timestamptz '2026-01-01 00:00:00.123451+00' + ${i} * interval '1 microsecond',
            'user', ${op.id}, 'platform.tenant.suspended', 'tenancy.tenant', ${t.id},
            'test-microseconds')`.execute(h.admin);
      }
      const query = `tenantId=${t.id}&action=platform.tenant.suspended&limit=2&from=2026-01-01T00:00:00Z&to=2026-01-02T00:00:00Z`;
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: Page = (
          await read(`${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
        ).json();
        seen.push(...page.items.map((i) => i.id));
        cursor = page.nextCursor;
      } while (cursor && seen.length < 20);
      expect(seen).toEqual(ids.toReversed());
    });

    it('answers at most 366 days and 200 events, and refuses nonsense', async () => {
      const base = Date.now();
      const at = (days: number) => encodeURIComponent(new Date(base + days * DAY).toISOString());
      expect((await read(`from=${at(-366)}&to=${at(0)}`)).statusCode).toBe(200);
      const long = await read(`from=${at(-366.01)}&to=${at(0)}`);
      expect(long.statusCode).toBe(422);
      expect(fields(long)[0]).toMatchObject({ field: 'from', code: 'range_too_long' });
      expect(fields(await read(`from=${at(0)}&to=${at(-1)}`))[0]).toMatchObject({ field: 'from' });
      expect((await read(`from=${at(-3)}&to=${at(-2)}`)).json()).toMatchObject({ items: [] });
      for (const q of [
        'limit=201',
        'from=yesterday',
        'action=tenancy.tenant.suspended',
        'tenantId=1',
      ]) {
        expect((await read(q)).statusCode, q).toBe(422);
      }
      for (const cursor of ['x', Buffer.from('["now","x"]').toString('base64url')]) {
        expect((await read(`cursor=${cursor}`)).statusCode, cursor).toBe(400);
      }
    });
  });
});

/** Waits until some statement of this database waits for a lock. */
async function waitForLock(h: PlatformHarness): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const r = await sql<{ n: number }>`
      select count(*)::int as n from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'`.execute(h.admin);
    if (r.rows[0]!.n > 0) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error('nothing waits for a lock');
}
