import { randomBytes, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import type { LightMyRequestResponse } from 'fastify';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createPgPool } from '../src/db.js';
import { withIdentityTransaction } from '../src/db/identity-context.js';
import { JOB_SCHEMA } from '../src/db/job-schema.js';
import type { Database } from '../src/db/schema.js';
import { hashToken, newOpaqueToken, parseKeyring } from '../src/iam/crypto.js';
import { identityEmail } from '../src/iam/identity-mail.js';
import { ownersSecurityNotice } from '../src/iam/notification-job.js';
import type { TenantRole } from '../src/iam/permissions.js';
import { createMemoryLimiter } from '../src/iam/rate-limit.js';
import type { ScopeRef } from '../src/iam/role-assignments.js';
import { AuthService } from '../src/iam/service.js';
import { totpCodeAt } from '../src/iam/totp.js';
import { enqueueForOwnTenant, enqueueSystemJob } from '../src/jobs/enqueue.js';
import { PRODUCTION_JOBS } from '../src/jobs/registry.js';
import { provisionTenant } from '../src/tenancy/tenant-registry.js';
import { Browser, errorCode, setCookies, TEST_ORIGIN } from './support/browser.js';
import { createTestDatabase } from './support/database.js';
import { integrationDb, pgFailure, SQLSTATE } from './support/integration.js';
import { mailbox, TEST_BASE_URL } from './support/mailbox.js';
import { people, type Person, TEST_PASSWORD } from './support/tenants.js';

/**
 * P0.5d password reset and security emails (d-1…d-6) against real PostgreSQL through HTTP and
 * the real worker, with an in-memory mail transport. The suite has its own database, because
 * its worker runs every production job and would otherwise take jobs of other suites.
 */

const it_db = integrationDb();
const T = { level: 'T' } as const;
type Seats = { role: TenantRole; scope: ScopeRef }[];
const owner: Seats = [{ role: 'TO', scope: T }];
const admin_: Seats = [{ role: 'TA', scope: T }];
const NEW_PASSWORD = `Another pass ${randomBytes(6).toString('hex')} phrase`; // secret-scan:allow (random per run)
const REQUEST = '/api/v1/auth/password-reset/request';
const COMPLETE = '/api/v1/auth/password-reset/complete';

describe.skipIf(!it_db)('password reset and security emails (real PostgreSQL and worker)', () => {
  let runtime: Kysely<Database>;
  let admin: Kysely<Database>;
  let platform: Kysely<Database>;
  let drop: () => Promise<void>;
  let app: ReturnType<typeof buildApp>;
  let p: ReturnType<typeof people>;
  let box: ReturnType<typeof mailbox>;
  let clockOffset = 0;
  const now = () => new Date(Date.now() + clockOffset);
  const statements: string[] = [];
  const limiter = createMemoryLimiter();
  const logs: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _e, cb) {
      logs.push(chunk.toString('utf8'));
      cb();
    },
  });

  interface Org {
    id: string;
    name: string;
    owner: Person;
  }
  async function newTenant(): Promise<Org> {
    const code = `PR-${randomBytes(3).toString('hex').toUpperCase()}`;
    const { id } = await provisionTenant(platform, { code, name: `Org ${code}` });
    return { id, name: `Org ${code}`, owner: await p.member(id, owner) };
  }
  let A: Org;
  let B: Org;

  let addresses = 0;
  /** A browser with its own address, so per-IP limits of one test never touch another. */
  const browser = () => {
    addresses += 1;
    return new Browser(app, `10.99.${Math.floor(addresses / 250)}.${1 + (addresses % 250)}`);
  };
  const ask = (email: string, b = browser()) => b.post(REQUEST, { email });
  const complete = (token: string, newPassword = NEW_PASSWORD, b = browser()) =>
    b.post(COMPLETE, { token, newPassword });
  /** Requests a reset, delivers it, and returns the token of the newest link. */
  async function link(email: string): Promise<string> {
    expect((await ask(email)).statusCode).toBe(204);
    await box.work();
    return box.token(box.to(email).at(-1), 'password-reset');
  }
  const signIn = (email: string, password: string, b = browser()) =>
    b.post('/api/v1/auth/sign-in', { email, password });
  const subjects = (email: string) => box.to(email).map((m) => m.subject);
  const events = (subjectId: string, action: string) =>
    admin
      .selectFrom('audit.security_events')
      .select(['outcome', 'actor_type', 'actor_id', 'metadata'])
      .where('target_id', '=', subjectId)
      .where('action', '=', action)
      .orderBy('occurred_at')
      .execute();
  const rows = (email: string) =>
    admin
      .selectFrom('iam.password_reset_tokens')
      .select(['id', 'identity_id', 'token_digest', 'used_at'])
      .where('email', '=', email)
      .execute();
  const code = (key: Buffer, offsetMs = 0) => totpCodeAt(key, now().getTime() + offsetMs);

  beforeAll(async () => {
    const created = await createTestDatabase(process.env.TEST_DATABASE_URL!, it_db!.passwords);
    drop = created.drop;
    const connect = (url: string, max: number, log?: string[]) =>
      new Kysely<Database>({
        dialect: new PostgresDialect({ pool: createPgPool(url, { maxConnections: max }) }),
        ...(log ? { log: (e) => void log.push(e.query.sql) } : {}),
      });
    runtime = connect(created.db.runtimeUrl, 6, statements);
    admin = connect(created.db.adminUrl, 3);
    platform = connect(created.db.platformUrl, 1);
    p = people(runtime, () => app);
    box = mailbox({
      runtimeUrl: created.db.runtimeUrl,
      runtime,
      admin,
      stream,
      jobs: PRODUCTION_JOBS,
    });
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
          now,
        }),
        db: runtime,
        now,
      },
    });
    await app.ready();
    A = await newTenant();
    B = await newTenant();
  });

  beforeEach(() => {
    clockOffset = 0;
    box.down = false;
  });

  afterAll(async () => {
    await app?.close();
    for (const db of [runtime, admin, platform]) await db?.destroy();
    await drop?.();
  });

  // ---- Request ---------------------------------------------------------------------------------

  describe('asking for a link (d-1, US-IAM-06 AC3)', () => {
    it('answers and works the same for a known, an unknown and a disabled account', async () => {
      const known = await p.member(A.id);
      const disabled = await p.member(A.id);
      await admin
        .updateTable('iam.identities')
        .set({ status: 'DISABLED' })
        .where('id', '=', disabled.identityId)
        .execute();
      const unknown = `nobody-${randomBytes(4).toString('hex')}@example.test`;
      const seen: { status: number; body: string; headers: string[]; sql: string[] }[] = [];
      for (const email of [known.email, unknown, disabled.email]) {
        statements.length = 0;
        const r = await ask(` ${email.toUpperCase()} `);
        seen.push({
          status: r.statusCode,
          body: r.body,
          headers: Object.keys(r.headers).sort(),
          sql: [...statements],
        });
      }
      expect(seen[0]).toMatchObject({ status: 204, body: '' });
      // The same statements in the same order: no work that only happens for real accounts.
      expect(seen[0]!.sql.length).toBeGreaterThan(3);
      expect(seen[0]!.sql.join()).not.toContain('identities');
      expect(seen[1]).toEqual(seen[0]);
      expect(seen[2]).toEqual(seen[0]);

      await box.work();
      expect(subjects(known.email)).toEqual(['Reset your STOCKWISE password']);
      expect(box.to(unknown)).toEqual([]);
      expect(box.to(disabled.email)).toEqual([]);
      // Requests without a usable account leave nothing behind.
      const left = await admin.selectFrom('iam.password_reset_tokens').select('email').execute();
      expect(left).toEqual([{ email: known.email }]);
      // The request records only the masked address. What came of it is recorded by the worker
      // under the same correlation id.
      const trail = await sql<{ request: unknown; result: string; reason: string | null }>`
        select json_build_object('outcome', q.outcome, 'target', q.target_id, 'meta', q.metadata)
                 as request,
               r.action as result, r.metadata ->> 'reason' as reason
        from audit.security_events q
        join audit.security_events r on r.correlation_id = q.correlation_id and r.id <> q.id
        where q.action = 'iam.password_reset.requested' order by q.occurred_at`.execute(admin);
      const request = {
        outcome: 'success',
        target: null,
        meta: { attempted_email: '••••test' },
      };
      expect(trail.rows).toEqual([
        { request, result: 'iam.notification.email_sent', reason: null },
        { request, result: 'iam.password_reset.not_sent', reason: 'unknown_account' },
        { request, result: 'iam.password_reset.not_sent', reason: 'unknown_account' },
      ]);
    });

    it("the email is in the person's language and says how long the link works (d-6)", async () => {
      const person = await p.member(A.id, [], 'id');
      const token = await link(person.email);
      const m = box.to(person.email)[0]!;
      expect(m.subject).toBe('Atur ulang kata sandi STOCKWISE Anda');
      expect(m.text).toContain(`${TEST_BASE_URL}/password-reset#${token}`);
      expect(m.text).toMatch(/kedaluwarsa pada .* WIB/);
      const row = await admin
        .selectFrom('iam.password_reset_tokens')
        .select(['created_at', 'expires_at'])
        .where('identity_id', '=', person.identityId)
        .executeTakeFirstOrThrow();
      const minutes = (row.expires_at.getTime() - row.created_at.getTime()) / 60_000;
      expect(minutes).toBeGreaterThan(29.9);
      expect(minutes).toBeLessThanOrEqual(30.1);
    });

    it('three requests per address and hour, the rest silently; unknown addresses the same (d-4)', async () => {
      const person = await p.member(A.id);
      const unknown = `nobody-${randomBytes(4).toString('hex')}@example.test`;
      for (const email of [person.email, unknown]) {
        for (let i = 0; i < 5; i++) {
          const r = await ask(email);
          expect([r.statusCode, r.body]).toEqual([204, '']);
        }
      }
      await box.work();
      // Requests that were replaced before their email went out send nothing.
      const sent = box.to(person.email).length;
      expect(sent).toBeGreaterThanOrEqual(1);
      expect(sent).toBeLessThanOrEqual(3);
      const limited = await sql<{ metadata: unknown }>`
        select metadata from audit.security_events
        where action = 'iam.password_reset.requested' and outcome = 'failure'
          and metadata ->> 'limiter' = 'passwordResetAccount'`.execute(admin);
      expect(limited.rows).toHaveLength(4); // two for each address
      expect(limited.rows[0]!.metadata).toEqual({
        reason: 'rate_limited',
        limiter: 'passwordResetAccount',
        attempted_email: '••••test',
      });
      expect((await ask(person.email)).statusCode).toBe(204);
      await box.work();
      expect(box.to(person.email)).toHaveLength(sent);
      // The silent limit names no waiting time, so its window is read from the limiter.
      const { retryAfterMs } = await limiter.check('passwordResetAccount', person.email);
      expect(retryAfterMs).toBeGreaterThan(55 * 60_000);
      expect(retryAfterMs).toBeLessThanOrEqual(60 * 60_000);
    });

    it('twenty requests per IP and hour, then 429, without using up the address limit (d-4)', async () => {
      const b = browser();
      for (let i = 0; i < 20; i++) {
        expect(
          (await ask(`x${i}-${randomBytes(3).toString('hex')}@example.test`, b)).statusCode,
        ).toBe(204);
      }
      const person = await p.member(A.id);
      for (let i = 0; i < 4; i++) {
        const r = await ask(person.email, b);
        expect(r.statusCode).toBe(429);
        expect(errorCode(r)).toBe('RATE_LIMITED');
        expect(Number(r.headers['retry-after'])).toBeGreaterThan(3000);
        expect(Number(r.headers['retry-after'])).toBeLessThanOrEqual(3600);
      }
      expect(await link(person.email)).toHaveLength(43);
    });
  });

  // ---- Completion ------------------------------------------------------------------------------

  describe('setting a new password (d-2, d-3)', () => {
    it('ends every session, opens none, and the next sign-in still needs TOTP (US-IAM-06 AC1, AC4)', async () => {
      const person = await p.member(A.id, admin_);
      await p.join(B.id, person.identityId, []);
      const one = browser();
      await signIn(person.email, TEST_PASSWORD, one);
      const key = await p.enroll(one);
      expect((await one.post('/api/v1/auth/tenant', { tenantId: B.id })).statusCode).toBe(204);
      clockOffset = 60_000;
      const two = browser();
      await signIn(person.email, TEST_PASSWORD, two);
      expect((await two.post('/api/v1/auth/mfa/verify', { code: code(key) })).statusCode).toBe(200);
      const pending = browser();
      await signIn(person.email, TEST_PASSWORD, pending);

      const token = await link(person.email);
      const r = await complete(token, NEW_PASSWORD, one);
      expect([r.statusCode, r.body]).toEqual([204, '']);
      // Cookies are removed, not replaced.
      expect(setCookies(r).map((c) => c.value)).toEqual(['', '']);

      const live = await admin
        .selectFrom('iam.sessions')
        .select('id')
        .where('identity_id', '=', person.identityId)
        .where('revoked_at', 'is', null)
        .execute();
      expect(live).toEqual([]);
      expect((await two.get('/api/v1/tenant')).statusCode).toBe(401);
      expect((await two.post('/api/v1/auth/refresh')).statusCode).toBe(401);
      expect(
        (await pending.post('/api/v1/auth/mfa/verify', { code: code(key, 30_000) })).statusCode,
      ).toBe(401);

      expect(errorCode(await signIn(person.email, TEST_PASSWORD))).toBe('AUTH_INVALID_CREDENTIALS');
      const again = browser();
      const back = await signIn(person.email, NEW_PASSWORD, again);
      expect(back.json()).toEqual({ state: 'MFA_PENDING' });
      expect(errorCode(await again.get('/api/v1/users'))).toBe('MFA_REQUIRED');
      clockOffset = 120_000;
      const verified = await again.post('/api/v1/auth/mfa/verify', { code: code(key) });
      expect(verified.json()).toEqual({ state: 'AUTHENTICATED' });

      expect(await events(person.identityId, 'iam.identity.password_reset')).toEqual([
        {
          outcome: 'success',
          actor_type: 'user',
          actor_id: person.identityId,
          metadata: { sessions_revoked: 3 },
        },
      ]);
    });

    it('a used, replaced, expired, unknown or malformed link gets one generic answer (AC2)', async () => {
      const person = await p.member(A.id);
      const first = await link(person.email);
      const second = await link(person.email);
      const answers: LightMyRequestResponse[] = [await complete(first)]; // replaced by the second
      expect((await complete(second)).statusCode).toBe(204);
      answers.push(await complete(second)); // used
      const expired = await link(person.email);
      clockOffset = 30 * 60_000 + 1000;
      answers.push(await complete(expired));
      answers.push(await complete(expired, 'short')); // not 422: the link is looked at first
      clockOffset = 0;
      answers.push(await complete(newOpaqueToken()), await complete('short'));
      for (const r of answers) {
        expect(r.statusCode, r.body).toBe(410);
        expect(r.json()).toMatchObject({
          error: { code: 'LINK_INVALID', message: 'This link is no longer valid.' },
        });
      }
      // The link that had only expired for the shifted clock still works: nothing consumed it.
      expect((await complete(expired, `${NEW_PASSWORD} two`)).statusCode).toBe(204);
      const kept = await rows(person.email);
      expect(kept).toHaveLength(1);
      expect(kept[0]).toMatchObject({ token_digest: null });
      expect(kept[0]!.used_at).not.toBeNull();
    });

    it('every dead link, invitation or reset, gets exactly the same answer: LINK_INVALID', async () => {
      const boss = await p.signIn(A.owner);
      const invite = async () => {
        const email = `new-${randomBytes(5).toString('hex')}@example.test`;
        const res = await boss.post(
          '/api/v1/invitations',
          { email, roles: [{ role: 'AUD', scope: { level: 'T' } }] },
          { 'idempotency-key': randomBytes(8).toString('hex') },
        );
        expect(res.statusCode, res.body).toBe(201);
        await box.work();
        const token = box.token(box.to(email).at(-1), 'invitation');
        return { id: res.json<{ id: string }>().id, token };
      };
      const account = { displayName: 'New Person', password: NEW_PASSWORD, language: 'en' };
      const post = (path: string, body: object, b = browser()) =>
        b.post(`/api/v1/auth/invitations/${path}`, body);

      const usedInvitation = await invite();
      const accepted = await post('accept', { token: usedInvitation.token, account });
      expect(accepted.statusCode, accepted.body).toBe(200);
      const revoked = await invite();
      const revoke = await boss.post(`/api/v1/invitations/${revoked.id}/revoke`, { version: 1 });
      expect(revoke.statusCode, revoke.body).toBe(200);
      const expired = await invite();
      await sql`update iam.invitations set expires_at = now() - interval '1 second' where id = ${expired.id}`.execute(
        admin,
      );
      const person = await p.member(A.id);
      const replacedReset = await link(person.email);
      const usedReset = await link(person.email);
      expect((await complete(usedReset)).statusCode).toBe(204);
      const bystander = await p.signIn(await p.member(A.id));

      const answers: LightMyRequestResponse[] = [];
      for (const token of [
        usedInvitation.token,
        revoked.token,
        expired.token,
        replacedReset,
        usedReset,
        newOpaqueToken(),
        'malformed',
      ]) {
        answers.push(
          await post('preview', { token }),
          await post('accept', { token, account }),
          // Neither a missing account nor somebody's session changes the answer.
          await post('accept', { token }),
          await post('accept', { token }, bystander),
          await complete(token),
        );
      }
      const comparable = (r: LightMyRequestResponse) => {
        const { correlationId, ...error } = r.json<{ error: Record<string, unknown> }>().error;
        expect(correlationId).toBe(r.headers['x-correlation-id']);
        return {
          status: r.statusCode,
          error,
          headers: Object.keys(r.headers).sort(),
          length: r.headers['content-length'],
        };
      };
      expect(comparable(answers[0]!)).toMatchObject({
        status: 410,
        error: { code: 'LINK_INVALID', message: 'This link is no longer valid.' },
      });
      for (const r of answers) expect(comparable(r)).toEqual(comparable(answers[0]!));
    });

    it('a refused password does not use up the link', async () => {
      const person = await p.member(A.id);
      const token = await link(person.email);
      for (const [password, issue] of [
        ['short', 'password_too_short'],
        [`my ${person.email.split('@')[0]} password`, 'password_contains_email'],
      ] as const) {
        const r = await complete(token, password);
        expect(r.statusCode).toBe(422);
        expect(r.json()).toMatchObject({
          error: { fields: [{ field: 'newPassword', code: issue }] },
        });
      }
      expect((await complete(token)).statusCode).toBe(204);
    });

    it('one link used twice at once works once', async () => {
      const person = await p.member(A.id);
      const token = await link(person.email);
      const both = await Promise.all([
        complete(token, `${NEW_PASSWORD} one`),
        complete(token, `${NEW_PASSWORD} two`),
      ]);
      expect(both.map((r) => r.statusCode).sort()).toEqual([204, 410]);
      const won = both[0].statusCode === 204 ? 'one' : 'two';
      expect((await signIn(person.email, `${NEW_PASSWORD} ${won}`)).statusCode).toBe(200);
      expect(await events(person.identityId, 'iam.identity.password_reset')).toHaveLength(1);
    });

    it('a completed reset cancels requests that are still waiting for their email', async () => {
      const person = await p.member(A.id);
      const token = await link(person.email);
      await ask(person.email);
      expect((await complete(token)).statusCode).toBe(204);
      await box.work();
      expect(subjects(person.email)).toEqual([
        'Reset your STOCKWISE password',
        'Your password was reset',
      ]);
    });

    it('of several waiting requests only the newest is sent; a repeated job for a used link sends nothing', async () => {
      const person = await p.member(A.id);
      await ask(person.email);
      const [older] = await rows(person.email);
      await ask(person.email);
      await box.work();
      expect(box.to(person.email)).toHaveLength(1);
      const [sent, ...others] = await rows(person.email);
      expect(others).toEqual([]);
      expect(sent!.id).not.toBe(older!.id);

      // As when the worker stopped after sending and the link was used before the retry.
      const token = box.token(box.to(person.email)[0], 'password-reset');
      expect((await complete(token)).statusCode).toBe(204);
      const { jobId } = await runtime
        .transaction()
        .execute((tx) =>
          enqueueSystemJob(
            tx,
            identityEmail,
            { kind: 'password_reset', requestId: sent!.id },
            { correlationId: randomUUID() },
          ),
        );
      await box.work();
      expect(subjects(person.email)).toEqual([
        'Reset your STOCKWISE password',
        'Your password was reset',
      ]);
      const left = await sql`
        select id from ${sql.id(JOB_SCHEMA)}.jobs where id = ${jobId}`.execute(admin);
      expect(left.rows).toEqual([]); // finished, not waiting for another attempt
    });

    it('a sign-in that checked the old password during the reset leaves no session', async () => {
      const person = await p.member(A.id);
      let attempt: Promise<LightMyRequestResponse> | undefined;
      await admin.transaction().execute(async (tx) => {
        await tx
          .updateTable('iam.identities')
          .set({ password_changed_at: new Date() })
          .where('id', '=', person.identityId)
          .execute();
        attempt = signIn(person.email, TEST_PASSWORD);
        // The sign-in now waits for this transaction, with the old password already accepted.
        await expect
          .poll(
            async () =>
              (
                await sql<{ n: number }>`select count(*)::int as n from pg_stat_activity
                  where datname = current_database() and wait_event_type = 'Lock'`.execute(admin)
              ).rows[0]!.n,
            { timeout: 5000 },
          )
          .toBe(1);
      });
      const r = await attempt!;
      expect(r.statusCode).toBe(401);
      expect(errorCode(r)).toBe('AUTH_INVALID_CREDENTIALS');
      expect((await signIn(person.email, TEST_PASSWORD)).statusCode).toBe(200);
    });

    it('a reset and a password change both move the time that an overlapping sign-in compares', async () => {
      const person = await p.member(A.id);
      const changedAt = async () =>
        (
          await admin
            .selectFrom('iam.identities')
            .select('password_changed_at')
            .where('id', '=', person.identityId)
            .executeTakeFirstOrThrow()
        ).password_changed_at.getTime();
      const start = await changedAt();
      expect((await complete(await link(person.email))).statusCode).toBe(204);
      const afterReset = await changedAt();
      expect(afterReset).toBeGreaterThan(start);

      const b = browser();
      expect((await signIn(person.email, NEW_PASSWORD, b)).statusCode).toBe(200);
      const r = await b.post('/api/v1/auth/password', {
        currentPassword: NEW_PASSWORD,
        newPassword: `${NEW_PASSWORD} two`,
      });
      expect(r.statusCode, r.body).toBeLessThan(300);
      expect(await changedAt()).toBeGreaterThan(afterReset);
    });

    it('a link dies when the address of the account changes', async () => {
      const person = await p.member(A.id);
      const token = await link(person.email);
      await admin
        .updateTable('iam.identities')
        .set({ email: `moved-${person.email}` })
        .where('id', '=', person.identityId)
        .execute();
      expect((await complete(token)).statusCode).toBe(410);
    });

    it('a disabled account cannot use a link it already has', async () => {
      const person = await p.member(A.id);
      const token = await link(person.email);
      await admin
        .updateTable('iam.identities')
        .set({ status: 'DISABLED' })
        .where('id', '=', person.identityId)
        .execute();
      expect((await complete(token)).statusCode).toBe(410);
      expect((await complete(token, 'short')).statusCode).toBe(410);
    });

    it('signs out another account in the same browser', async () => {
      const [person, other] = [await p.member(A.id), await p.member(A.id)];
      const b = browser();
      expect((await signIn(other.email, TEST_PASSWORD, b)).statusCode).toBe(200);
      const copied = browser();
      b.cloneTo(copied);
      const token = await link(person.email);
      expect((await copied.get('/api/v1/tenant')).statusCode).toBe(200);
      expect((await complete(token, NEW_PASSWORD, b)).statusCode).toBe(204);
      expect((await b.get('/api/v1/auth/session')).json()).toEqual({ state: 'SIGNED_OUT' });
      expect((await copied.get('/api/v1/tenant')).statusCode).toBe(401); // ended on the server too
    });

    it('clears the failed sign-ins of the account, per IP and in total', async () => {
      const person = await p.member(A.id);
      const wrong = `${TEST_PASSWORD}x`;
      const b = browser();
      for (let i = 0; i < 20; i++) {
        const r = await signIn(person.email, wrong, i < 5 ? b : browser());
        expect(r.statusCode).toBe(401);
      }
      const elsewhere = browser();
      expect((await signIn(person.email, wrong, b)).statusCode).toBe(429);
      expect((await signIn(person.email, wrong, elsewhere)).statusCode).toBe(429);
      expect((await complete(await link(person.email), NEW_PASSWORD, b)).statusCode).toBe(204);
      expect((await signIn(person.email, NEW_PASSWORD, b)).statusCode).toBe(200);
      expect((await signIn(person.email, NEW_PASSWORD, elsewhere)).statusCode).toBe(200);
    });

    it('ten attempts per IP in 15 minutes, right or wrong (d-4)', async () => {
      const person = await p.member(A.id);
      const token = await link(person.email);
      const b = browser();
      for (let i = 0; i < 9; i++) {
        expect((await complete(newOpaqueToken(), NEW_PASSWORD, b)).statusCode).toBe(410);
      }
      expect((await complete(token, 'short', b)).statusCode).toBe(422);
      const r = await complete(token, NEW_PASSWORD, b);
      expect(r.statusCode).toBe(429);
      expect(Number(r.headers['retry-after'])).toBeGreaterThan(600);
      expect(Number(r.headers['retry-after'])).toBeLessThanOrEqual(900);
      expect((await complete(token)).statusCode).toBe(204);
    });
  });

  // ---- Delivery and secrecy --------------------------------------------------------------------

  describe('delivery (d-5)', () => {
    it('the token is only in the email: not in the database, jobs, audit, answers or logs', async () => {
      const person = await p.member(A.id);
      const asked = await ask(person.email);
      const [row] = await rows(person.email);
      expect(row).toMatchObject({ identity_id: null, token_digest: null });
      const queued = await sql<{ payload: unknown }>`
        select j.payload from ${sql.id(JOB_SCHEMA)}._private_jobs j
        where j.payload::text like ${`%${row!.id}%`}`.execute(admin);
      expect(queued.rows.map((r) => r.payload)).toEqual([
        {
          v: 1,
          correlationId: expect.any(String) as string,
          data: { kind: 'password_reset', requestId: row!.id },
        },
      ]);
      // No transaction is open while sending: the digest is already committed (PC-08).
      let committed = false;
      box.onSend = async (m) => {
        if (m.to !== person.email) return;
        const digest = hashToken(box.token(m, 'password-reset'));
        const r = await admin
          .selectFrom('iam.password_reset_tokens')
          .select('id')
          .where('token_digest', '=', digest)
          .executeTakeFirst();
        committed = r?.id === row!.id;
      };
      await box.work();
      box.onSend = undefined;
      expect(committed).toBe(true);
      const token = box.token(box.to(person.email)[0], 'password-reset');
      const scan = async (secrets: string[]) => {
        const tables = await sql<{ t: string }>`
          select format('%I.%I', n.nspname, c.relname) as t
          from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema')`.execute(
          admin,
        );
        expect(tables.rows.length).toBeGreaterThan(20);
        for (const { t } of tables.rows) {
          for (const s of secrets) {
            const hit = await sql<{ n: number }>`select count(*)::int as n from ${sql.raw(t)} x
              where position(${s} in x::text) > 0`.execute(admin);
            expect(hit.rows[0]!.n, t).toBe(0);
          }
        }
      };
      await scan([token]);
      const done = await complete(token);
      // After use not even the digest is left.
      await scan([token, NEW_PASSWORD, hashToken(token).toString('hex')]);
      for (const r of [asked, done]) expect(r.body).toBe('');
      const text = logs.join('');
      expect(text).toContain('identity.email');
      for (const s of [token, NEW_PASSWORD, person.email]) expect(text).not.toContain(s);
      expect(await events(person.identityId, 'iam.notification.email_sent')).toEqual([
        {
          outcome: 'success',
          actor_type: 'service',
          actor_id: 'system:job-runtime',
          metadata: { kind: 'password_reset' },
        },
      ]);
    });

    it('a failed delivery is retried; a request older than 30 minutes sends nothing any more', async () => {
      await box.work(); // emails of earlier tests
      const [person, late] = [await p.member(A.id), await p.member(A.id)];
      box.down = true;
      await ask(person.email);
      await ask(late.email);
      await box.work();
      expect(box.to(person.email)).toEqual([]);
      const failed = await sql<{ attempts: number; last_error: string }>`
        select attempts, last_error from ${sql.id(JOB_SCHEMA)}._private_jobs
        where last_error is not null`.execute(admin);
      expect(failed.rows).toHaveLength(2);
      for (const f of failed.rows) {
        expect(f).toMatchObject({ attempts: 1 });
        expect(f.last_error).toContain('ECONNECTION');
        expect(f.last_error).not.toContain('#');
      }
      await sql`update iam.password_reset_tokens set expires_at = now() - interval '1 second'
        where email = ${late.email}`.execute(admin);
      await sql`update ${sql.id(JOB_SCHEMA)}._private_jobs set run_at = now()`.execute(admin);
      box.down = false;
      await box.work();
      expect(subjects(person.email)).toHaveLength(1);
      expect(
        (await complete(box.token(box.to(person.email)[0], 'password-reset'))).statusCode,
      ).toBe(204);
      expect(box.to(late.email)).toEqual([]);
    });
  });

  // ---- Security emails -------------------------------------------------------------------------

  describe('security emails (FR-NOTIF-06, MFA-08, MFA-09)', () => {
    /** Enrolls through the API and returns the recovery codes with the authenticator key. */
    async function withFactor(who: Person) {
      const b = browser();
      expect((await signIn(who.email, TEST_PASSWORD, b)).statusCode).toBe(200);
      const key = await p.enroll(b);
      clockOffset += 60_000;
      const renewed = await b.post('/api/v1/auth/mfa/recovery-codes', { code: code(key) });
      expect(renewed.statusCode, renewed.body).toBe(200);
      return { b, key, codes: renewed.json<{ recoveryCodes: string[] }>().recoveryCodes };
    }

    it('tells the person about password, authenticator and recovery-code changes, in their language', async () => {
      const person = await p.member(A.id, [], 'id');
      const { b, key, codes } = await withFactor(person);
      clockOffset += 60_000;
      const changed = await b.post('/api/v1/auth/password', {
        currentPassword: TEST_PASSWORD,
        newPassword: NEW_PASSWORD,
        code: code(key),
      });
      expect(changed.statusCode, changed.body).toBe(204);
      const lost = browser();
      await signIn(person.email, NEW_PASSWORD, lost);
      expect((await lost.post('/api/v1/auth/mfa/recovery', { code: codes[0] })).statusCode).toBe(
        200,
      );
      clockOffset = 0;
      await p.enroll(lost);
      await complete(await link(person.email), `${NEW_PASSWORD} reset`);
      await box.work();
      expect(subjects(person.email).sort()).toEqual(
        [
          'Verifikasi dua langkah aktif',
          'Kode pemulihan baru dibuat',
          'Kata sandi Anda diubah',
          'Kode pemulihan digunakan',
          'Aplikasi autentikator Anda diganti',
          'Atur ulang kata sandi STOCKWISE Anda',
          'Kata sandi Anda diatur ulang',
        ].sort(),
      );
      for (const m of box.to(person.email)) {
        expect(m.text + m.subject).not.toMatch(/\{\{|mail\.[a-z]/);
        expect(m.text).toContain('WIB');
        if (m.subject !== 'Atur ulang kata sandi STOCKWISE Anda')
          expect(m.html).not.toContain('href');
        for (const c of codes) expect(m.text).not.toContain(c);
      }
      const told = await events(person.identityId, 'iam.notification.email_sent');
      expect(told.map((e) => (e.metadata as { kind: string }).kind).sort()).toEqual([
        'factor_enrolled',
        'factor_replaced',
        'password_changed',
        'password_reset',
        'password_reset',
        'recovery_renewed',
        'recovery_used',
      ]);
      // One tenant and no administrator role: the Owner is not told.
      expect(box.to(A.owner.email).some((m) => m.text.includes(person.email))).toBe(false);
    });

    it('Owners are told about a privileged person, but not about first enrollment', async () => {
      const o = await newTenant();
      const second = await p.member(o.id, owner, 'id');
      const ta = await p.member(o.id, admin_);
      const [otherAdmin, former] = [await p.member(o.id, admin_), await p.member(o.id, owner)];
      await admin
        .updateTable('iam.memberships')
        .set({ status: 'DISABLED' })
        .where('id', '=', former.membershipId)
        .execute();
      const { codes } = await withFactor(ta);
      await box.work();
      expect(box.to(o.owner.email)).toEqual([]);
      const b = browser();
      await signIn(ta.email, TEST_PASSWORD, b);
      expect((await b.post('/api/v1/auth/mfa/recovery', { code: codes[0] })).statusCode).toBe(200);
      await box.work();
      expect(box.to(o.owner.email)).toMatchObject([
        {
          subject: `Security notice about a user of ${o.name}`,
          text: expect.stringMatching(
            new RegExp(`\\(${ta.email}\\) signed in with a recovery code on .* WIB`),
          ) as string,
        },
      ]);
      expect(subjects(second.email)).toEqual([`Pemberitahuan keamanan tentang pengguna ${o.name}`]);
      // Not told: other Administrators and Owners who no longer belong to the tenant.
      expect(subjects(otherAdmin.email)).toEqual([]);
      expect(subjects(former.email)).toEqual([]);
      const audited = await p.asTenant(o.id, (tx) =>
        tx
          .selectFrom('audit.audit_events')
          .select(['metadata', 'target_id'])
          .where('action', '=', 'iam.notification.email_sent')
          .execute(),
      );
      expect(audited).toHaveLength(2);
      expect(audited[0]).toMatchObject({
        target_id: ta.membershipId,
        metadata: { kind: 'recovery_used' },
      });

      // An Owner hears about their own account once, as themselves; the other Owner is told.
      await complete(await link(o.owner.email));
      await box.work();
      expect(subjects(o.owner.email).slice(1)).toEqual([
        'Reset your STOCKWISE password',
        'Your password was reset',
      ]);
      expect(box.to(second.email)).toHaveLength(2);
      expect(box.to(second.email)[1]!.text).toContain(`(${o.owner.email}) diatur ulang`);
    });

    it('Owners of every tenant of the person are told, each about their own tenant only', async () => {
      const [x, y, z] = [await newTenant(), await newTenant(), await newTenant()];
      const person = await p.member(x.id);
      await p.join(y.id, person.identityId, []);
      const gone = await p.join(z.id, person.identityId, []);
      await p.asTenant(z.id, (tx) =>
        tx
          .updateTable('iam.memberships')
          .set({ status: 'DISABLED' })
          .where('id', '=', gone)
          .execute(),
      );
      await complete(await link(person.email));
      await box.work();
      for (const [mine, theirs] of [
        [x, y],
        [y, x],
      ] as const) {
        const [m, ...more] = box.to(mine.owner.email);
        expect(more).toEqual([]);
        expect(m!.text).toContain(`Owner of ${mine.name}`);
        expect(m!.text + m!.html).not.toContain(theirs.name);
      }
      expect(box.to(z.owner.email)).toEqual([]);
    });

    it('too many wrong recovery codes alert the person and the Owners once (FR-MFA-09)', async () => {
      const o = await newTenant();
      const person = await p.member(o.id);
      await withFactor(person);
      const b = browser();
      await signIn(person.email, TEST_PASSWORD, b);
      const wrong = () => b.post('/api/v1/auth/mfa/recovery', { code: 'AAAAA-AAAAA' });
      for (let i = 0; i < 4; i++) expect(errorCode(await wrong())).toBe('MFA_CODE_INVALID');
      expect((await wrong()).statusCode).toBe(423);
      expect((await wrong()).statusCode).toBe(423);
      await box.work();
      expect(
        subjects(person.email).filter((s) => s === 'Too many wrong recovery codes'),
      ).toHaveLength(1);
      expect(box.to(o.owner.email)).toHaveLength(1);
      expect(box.to(o.owner.email)[0]!.text).toContain(person.email);
    });
  });

  // ---- Isolation -------------------------------------------------------------------------------

  describe('isolation and privileges', () => {
    it('a notice reaches only tenants of the person in context', async () => {
      const person = await p.member(A.id);
      const enqueue = (tenantId: string) =>
        withIdentityTransaction(runtime, person.identityId, (tx) =>
          enqueueForOwnTenant(
            tx,
            ownersSecurityNotice,
            tenantId,
            {
              subjectMembershipId: person.membershipId,
              notice: 'password_reset',
              occurredAt: new Date().toISOString(),
            },
            { correlationId: 'isolation-test' },
          ),
        );
      await expect(enqueue(B.id)).rejects.toMatchObject({ code: 'NOT_A_MEMBER' });
      await expect(enqueue('nonsense')).rejects.toMatchObject({ code: 'INVALID_INPUT' });
      expect((await enqueue(A.id)).jobId).toMatch(/^\d+$/);
    });

    it('the runtime role cannot extend a link or move it to another address; the platform role sees nothing', async () => {
      for (const column of ['expires_at = now()', "email = ''", 'created_at = now()']) {
        const r = await pgFailure(
          sql`update iam.password_reset_tokens set ${sql.raw(column)}`.execute(runtime),
        );
        expect(r.code, column).toBe(SQLSTATE.insufficientPrivilege);
      }
      const read = await pgFailure(sql`select * from iam.password_reset_tokens`.execute(platform));
      expect(read.code).toBe(SQLSTATE.insufficientPrivilege);
    });

    it('the table refuses a link without an account, a digest on a used link and malformed values', async () => {
      const { identityId } = await p.member(A.id);
      const insert = (v: {
        email?: string;
        identity?: string | null;
        digest?: number;
        used?: boolean;
      }) =>
        sql`insert into iam.password_reset_tokens (email, identity_id, token_digest, expires_at, used_at)
            values (${v.email ?? 'x@example.test'}, ${v.identity === undefined ? identityId : v.identity},
              ${randomBytes(v.digest ?? 32)}, now(), ${v.used ? new Date() : null})`.execute(admin);
      await insert({});
      for (const bad of [
        { identity: null },
        { used: true },
        { digest: 31 },
        { email: 'X@example.test' },
        { email: ' x@example.test' },
        { email: `${'x'.repeat(250)}@example.test` },
      ]) {
        expect((await pgFailure(insert(bad))).code, JSON.stringify(bad)).toBe(
          SQLSTATE.checkViolation,
        );
      }
    });
  });
});
