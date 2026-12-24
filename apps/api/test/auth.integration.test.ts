import { createHash, randomBytes } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Secret } from 'otpauth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createPgPool } from '../src/db.js';
import { withIdentityTransaction } from '../src/db/identity-context.js';
import type { Database } from '../src/db/schema.js';
import { establishTenantContext, withTenantTransaction } from '../src/db/tenant-context.js';
import { parseKeyring } from '../src/iam/crypto.js';
import { hashPassword } from '../src/iam/password.js';
import { RATE_LIMITS, SESSION_POLICY } from '../src/iam/policy.js';
import { createPostgresLimiter } from '../src/iam/rate-limit.js';
import { assignRole } from '../src/iam/role-assignments.js';
import { ACCESS_COOKIE, REFRESH_COOKIE, REFRESH_PATH } from '../src/iam/routes.js';
import { AuthService } from '../src/iam/service.js';
import { REFRESH_REUSE_GRACE_MS } from '../src/iam/sessions.js';
import { totpCodeAt } from '../src/iam/totp.js';
import { SERVICE_IDENTITIES, serviceActor } from '../src/kernel/identity.js';
import { provisionTenant } from '../src/tenancy/tenant-registry.js';
import { Browser, errorCode, SAME_ORIGIN, setCookies, TEST_ORIGIN } from './support/browser.js';
import { integrationDb, pgFailure } from './support/integration.js';

/**
 * P0.4 authentication, sessions and MFA against real PostgreSQL, through the HTTP layer
 * (cookies, CSRF headers) with the production AuthService, the PostgreSQL rate limiter and
 * the app_runtime role. Synthetic passwords and codes are random per run; the suite checks
 * that none of them reaches the database in readable form.
 */

const it_db = integrationDb();
const PASSWORD = `Synthetic pass ${randomBytes(6).toString('hex')} phrase`; // secret-scan:allow (random per run)
const PROXY = '10.20.30.2';

describe.skipIf(!it_db)('authentication, sessions and MFA (real PostgreSQL)', () => {
  let runtime: Kysely<Database>;
  let owner: Kysely<Database>;
  let platform: Kysely<Database>;
  let pool: ReturnType<typeof createPgPool>;
  let clockOffset = 0;
  const now = () => new Date(Date.now() + clockOffset);
  let app: ReturnType<typeof buildApp>;
  let tenantA: string;
  let tenantB: string;
  const seen: string[] = []; // every secret value handed out, for the leak scan

  const keyring = parseKeyring(`k1:${randomBytes(32).toString('base64')}`, 'k1');

  async function identity(opts: { memberOf?: string[]; privileged?: boolean } = {}) {
    const email = `u-${randomBytes(5).toString('hex')}@example.test`;
    const row = await runtime
      .insertInto('iam.identities')
      .values({ email, display_name: 'Test User', password_hash: await hashPassword(PASSWORD) })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const t of opts.memberOf ?? [tenantA]) {
      // "privileged" = a Tenant Owner assignment (P0.5a; the interim flag is no longer read).
      await withTenantTransaction(
        runtime,
        establishTenantContext(t, 'internal-harness'),
        async (tx) => {
          const m = await tx
            .insertInto('iam.memberships')
            .values({ identity_id: row.id })
            .returning('id')
            .executeTakeFirstOrThrow();
          if (opts.privileged) {
            await assignRole(
              tx,
              serviceActor(SERVICE_IDENTITIES.devSeed),
              { correlationId: 'test-harness-01' },
              {
                membershipId: m.id,
                role: 'TO',
                scope: { level: 'T' },
                createdBy: null,
              },
            );
          }
        },
      );
    }
    return { id: row.id, email };
  }

  async function signIn(email: string, b = new Browser(app), password = PASSWORD) {
    const res = await b.post('/api/v1/auth/sign-in', { email, password });
    return { b, res };
  }

  /** Enrolls TOTP for a signed-in browser; returns the base32 secret and recovery codes. */
  async function enroll(b: Browser) {
    const start = await b.post('/api/v1/auth/mfa/enrollment');
    expect(start.statusCode).toBe(200);
    const { secret, uri } = start.json<{ secret: string; uri: string }>();
    seen.push(secret);
    expect(uri).toContain('otpauth://totp/');
    const confirm = await b.post('/api/v1/auth/mfa/enrollment/confirm', { code: code(secret) });
    expect(confirm.statusCode).toBe(200);
    const body = confirm.json<{ state: string; recoveryCodes: string[] }>();
    seen.push(...body.recoveryCodes);
    return { secret, codes: body.recoveryCodes, body };
  }

  const code = (secret: string, offsetMs = 0) =>
    totpCodeAt(Buffer.from(Secret.fromBase32(secret).buffer), now().getTime() + offsetMs);

  async function events(subjectId: string) {
    return owner
      .selectFrom('audit.security_events')
      .selectAll()
      .where('target_id', '=', subjectId)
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
    tenantA = (
      await provisionTenant(platform, {
        code: `AU-${randomBytes(3).toString('hex').toUpperCase()}`,
        name: 'Auth Tenant A',
      })
    ).id;
    tenantB = (
      await provisionTenant(platform, {
        code: `AU-${randomBytes(3).toString('hex').toUpperCase()}`,
        name: 'Auth Tenant B',
      })
    ).id;
    const auth = new AuthService({
      db: runtime,
      limiter: createPostgresLimiter(pool),
      keyring,
      now,
    });
    app = buildApp({
      config: { logLevel: 'silent', version: 'test' },
      logger: false,
      probe: { check: () => Promise.resolve({ status: 'up', latencyMs: 0 }) },
      allowedOrigins: [TEST_ORIGIN],
      trustedProxies: [PROXY],
      auth: { service: auth, db: runtime, now },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await runtime?.destroy();
    await owner?.destroy();
    await platform?.destroy();
  });

  // ---------------------------------------------------------------------------------------
  describe('sign-in and safe errors', () => {
    it('unknown account and wrong password give the same generic 401 and set no session', async () => {
      const u = await identity();
      const unknown = await signIn(`nobody-${randomBytes(4).toString('hex')}@example.test`);
      const wrong = await signIn(u.email, new Browser(app), `${PASSWORD}x`);
      for (const r of [unknown.res, wrong.res]) {
        expect(r.statusCode).toBe(401);
        expect(errorCode(r)).toBe('AUTH_INVALID_CREDENTIALS');
        expect(r.json<{ error: { message: string } }>().error.message).toBe(
          'The email or password is incorrect.',
        );
        expect(setCookies(r)).toEqual([]);
      }
      const ev = await events(u.id);
      expect(ev).toMatchObject([
        { action: 'iam.session.sign_in', outcome: 'failure', actor_type: 'anonymous' },
      ]);
      expect(ev[0]!.metadata).toEqual({ reason: 'invalid_password' });
    });

    it('a disabled identity gets the same generic error even with the right password', async () => {
      const u = await identity();
      await owner
        .updateTable('iam.identities')
        .set({ status: 'DISABLED' })
        .where('id', '=', u.id)
        .execute();
      const { res } = await signIn(u.email);
      expect(res.statusCode).toBe(401);
      expect(errorCode(res)).toBe('AUTH_INVALID_CREDENTIALS');
      expect((await events(u.id))[0]!.metadata).toEqual({ reason: 'identity_disabled' });
    });

    it('success sets HttpOnly, Secure, SameSite=Strict host-only cookies; tokens never in the body', async () => {
      const u = await identity();
      const { res } = await signIn(u.email);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ state: 'AUTHENTICATED' });
      expect(res.headers['cache-control']).toBe('no-store');
      const cookies = setCookies(res);
      const access = cookies.find((c) => c.name === ACCESS_COOKIE)!;
      const refresh = cookies.find((c) => c.name === REFRESH_COOKIE)!;
      for (const c of [access, refresh]) {
        expect(c.attrs.httponly).toBe(true);
        expect(c.attrs.secure).toBe(true);
        expect(c.attrs.samesite).toBe('Strict');
        expect(c.attrs.domain).toBeUndefined();
        expect(c.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(res.body).not.toContain(c.value);
      }
      expect(access.attrs.path).toBe('/');
      expect(refresh.attrs.path).toBe(REFRESH_PATH);
      // Both cookies live for the idle window (floor of the remaining seconds); the access token
      // inside is valid only for the access lifetime, enforced server-side (session tests).
      for (const c of [access, refresh]) {
        expect(Number(c.attrs['max-age'])).toBeLessThanOrEqual(SESSION_POLICY.idleTimeoutMs / 1000);
        expect(Number(c.attrs['max-age'])).toBeGreaterThanOrEqual(
          SESSION_POLICY.idleTimeoutMs / 1000 - 2,
        );
      }
    });

    it('stores only SHA-256 digests of session tokens', async () => {
      const u = await identity();
      const { b } = await signIn(u.email);
      const token = b.cookie(ACCESS_COOKIE)!;
      const rows = await owner
        .selectFrom('iam.sessions')
        .selectAll()
        .where('identity_id', '=', u.id)
        .execute();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.access_token_hash.equals(createHash('sha256').update(token).digest())).toBe(
        true,
      );
      const dump = await sql<{
        t: string;
      }>`select row_to_json(s)::text as t from iam.sessions s where identity_id = ${u.id}`.execute(
        owner,
      );
      expect(dump.rows[0]!.t).not.toContain(token);
      expect(dump.rows[0]!.t).not.toContain(b.cookie(REFRESH_COOKIE)!);
    });

    it('hashes passwords with argon2id at the configured parameters', async () => {
      const u = await identity();
      const row = await owner
        .selectFrom('iam.identities')
        .select('password_hash')
        .where('id', '=', u.id)
        .executeTakeFirstOrThrow();
      expect(row.password_hash).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=4\$/);
      expect(row.password_hash).not.toContain(PASSWORD);
    });
  });

  // ---------------------------------------------------------------------------------------
  describe('CSRF and CORS', () => {
    it('rejects state-changing requests without an allowed origin, the custom header, or from cross-site', async () => {
      const u = await identity();
      const attempts: Record<string, string>[] = [
        {},
        { 'x-stockwise-request': '1' },
        { origin: 'https://evil.example', 'x-stockwise-request': '1' },
        { origin: TEST_ORIGIN },
        { ...SAME_ORIGIN, 'sec-fetch-site': 'cross-site' },
        { origin: 'null', referer: `${TEST_ORIGIN}/`, 'x-stockwise-request': '1' },
      ];
      for (const headers of attempts) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/auth/sign-in',
          headers,
          payload: { email: u.email, password: PASSWORD },
        });
        expect(res.statusCode, JSON.stringify(headers)).toBe(403);
        expect(errorCode(res)).toBe('CSRF_REJECTED');
        expect(setCookies(res)).toEqual([]);
      }
      // Referer is accepted only when Origin is absent.
      const viaReferer = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/sign-in',
        headers: {
          referer: `${TEST_ORIGIN}/sign-in`,
          'x-stockwise-request': '1',
          'sec-fetch-site': 'same-origin',
        },
        payload: { email: u.email, password: PASSWORD },
      });
      expect(viaReferer.statusCode).toBe(200);
    });

    it('never grants CORS: no Access-Control-Allow-* headers, preflights are not answered', async () => {
      const pre = await app.inject({
        method: 'OPTIONS',
        url: '/api/v1/auth/sign-in',
        headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
      });
      const get = await app.inject({
        url: '/api/v1/auth/session',
        headers: { origin: 'https://evil.example' },
      });
      for (const r of [pre, get]) {
        expect(Object.keys(r.headers).filter((h) => h.startsWith('access-control-'))).toEqual([]);
      }
      expect(pre.statusCode).toBeGreaterThanOrEqual(400);
    });
  });

  // ---------------------------------------------------------------------------------------
  describe('tenant context comes from the session, never from the client', () => {
    it('a single membership is selected automatically; the tenant read uses it', async () => {
      const u = await identity();
      const { b } = await signIn(u.email);
      const t = await b.get('/api/v1/tenant', { 'x-tenant-id': tenantB });
      expect(t.statusCode).toBe(200);
      expect(t.json<{ id: string }>().id).toBe(tenantA);
    });

    it('multi-tenant users must choose; only their own ACTIVE memberships can be selected', async () => {
      const u = await identity({ memberOf: [tenantA, tenantB] });
      const { b } = await signIn(u.email);
      expect(errorCode(await b.get('/api/v1/tenant'))).toBe('TENANT_SELECTION_REQUIRED');
      const info = await b.get('/api/v1/auth/session');
      expect(
        info
          .json<{ memberships: { tenantId: string }[] }>()
          .memberships.map((m) => m.tenantId)
          .sort(),
      ).toEqual([tenantA, tenantB].sort());

      const other = await identity({ memberOf: [tenantB] });
      const foreign = await signIn(other.email);
      const res = await foreign.b.post('/api/v1/auth/tenant', { tenantId: tenantA });
      expect(res.statusCode).toBe(404); // not a member: indistinguishable from "does not exist"

      expect((await b.post('/api/v1/auth/tenant', { tenantId: tenantB })).statusCode).toBe(204);
      expect((await b.get('/api/v1/tenant')).json<{ id: string }>().id).toBe(tenantB);
      expect((await b.post('/api/v1/auth/tenant', { tenantId: tenantA })).statusCode).toBe(204);
      expect((await b.get('/api/v1/tenant')).json<{ id: string }>().id).toBe(tenantA);
      const ev = (await events(u.id)).filter((e) => e.action === 'iam.session.tenant_selected');
      expect(ev.map((e) => e.context_tenant_id)).toEqual([tenantB, tenantA]);
    });

    it('disabling the membership takes effect on the next request (IAM-05)', async () => {
      const u = await identity();
      const { b } = await signIn(u.email);
      expect((await b.get('/api/v1/tenant')).statusCode).toBe(200);
      await withTenantTransaction(
        runtime,
        establishTenantContext(tenantA, 'internal-harness'),
        (tx) =>
          tx
            .updateTable('iam.memberships')
            .set({ status: 'DISABLED' })
            .where('identity_id', '=', u.id)
            .execute(),
      );
      expect(errorCode(await b.get('/api/v1/tenant'))).toBe('TENANT_SELECTION_REQUIRED');
    });

    it('disabling the identity invalidates its sessions immediately', async () => {
      const u = await identity();
      const { b } = await signIn(u.email);
      await owner
        .updateTable('iam.identities')
        .set({ status: 'DISABLED' })
        .where('id', '=', u.id)
        .execute();
      expect(errorCode(await b.get('/api/v1/auth/session'))).toBe('UNAUTHENTICATED');
    });

    it('membership RLS: no context fails closed; identity context sees only own rows; tenant context only the tenant', async () => {
      const u1 = await identity({ memberOf: [tenantA, tenantB] });
      await identity({ memberOf: [tenantA] });
      const f = await pgFailure(runtime.selectFrom('iam.memberships').selectAll().execute());
      expect(f.message).toContain('identity context is not set');
      const own = await withIdentityTransaction(runtime, u1.id, (tx) =>
        tx.selectFrom('iam.memberships').select(['identity_id', 'tenant_id']).execute(),
      );
      expect(own.every((m) => m.identity_id === u1.id)).toBe(true);
      expect(own).toHaveLength(2);
      const inB = await withTenantTransaction(
        runtime,
        establishTenantContext(tenantB, 'internal-harness'),
        (tx) => tx.selectFrom('iam.memberships').select('tenant_id').execute(),
      );
      expect(inB.every((m) => m.tenant_id === tenantB)).toBe(true);
      // Inserting a membership into another tenant is rejected by WITH CHECK.
      const forged = await pgFailure(
        withTenantTransaction(runtime, establishTenantContext(tenantA, 'internal-harness'), (tx) =>
          tx
            .insertInto('iam.memberships')
            .values({ tenant_id: tenantB, identity_id: u1.id })
            .execute(),
        ),
      );
      expect(forged.message).toMatch(/row-level security/);
    });
  });

  // ---------------------------------------------------------------------------------------
  describe('MFA enrollment, verification and enforcement', () => {
    it('a privileged user without MFA must enroll before any tenant data access (IAM-06)', async () => {
      const u = await identity({ privileged: true });
      const { b, res } = await signIn(u.email);
      expect(res.json()).toEqual({ state: 'MFA_ENROLLMENT_REQUIRED' });
      expect(errorCode(await b.get('/api/v1/tenant'))).toBe('MFA_ENROLLMENT_REQUIRED');
      expect(errorCode(await b.post('/api/v1/auth/tenant', { tenantId: tenantA }))).toBe(
        'MFA_ENROLLMENT_REQUIRED',
      );
      const info = (await b.get('/api/v1/auth/session')).json<{
        state: string;
        mfa: { required: boolean };
        memberships: unknown[];
      }>();
      expect(info).toMatchObject({
        state: 'MFA_ENROLLMENT_REQUIRED',
        mfa: { required: true },
        memberships: [],
      });

      const accessBefore = b.cookie(ACCESS_COOKIE);
      const start = await b.post('/api/v1/auth/mfa/enrollment');
      const { secret } = start.json<{ secret: string }>();
      seen.push(secret);
      const bad = await b.post('/api/v1/auth/mfa/enrollment/confirm', {
        code: '000000' === code(secret) ? '111111' : '000000',
      });
      expect(errorCode(bad)).toBe('MFA_CODE_INVALID');
      const ok = await b.post('/api/v1/auth/mfa/enrollment/confirm', { code: code(secret) });
      const body = ok.json<{ state: string; recoveryCodes: string[] }>();
      seen.push(...body.recoveryCodes);
      expect(body.state).toBe('AUTHENTICATED');
      expect(body.recoveryCodes).toHaveLength(10);
      expect(new Set(body.recoveryCodes).size).toBe(10);
      for (const c of body.recoveryCodes)
        expect(c).toMatch(/^[0-9a-hjkmnp-tv-z]{4}(-[0-9a-hjkmnp-tv-z]{4}){3}$/);
      expect(b.cookie(ACCESS_COOKIE)).not.toBe(accessBefore); // new tokens after the upgrade
      expect((await b.get('/api/v1/tenant')).statusCode).toBe(200);

      // Stored only encrypted / hashed.
      const factor = await owner
        .selectFrom('iam.totp_factors')
        .selectAll()
        .where('identity_id', '=', u.id)
        .execute();
      expect(factor).toHaveLength(1);
      expect(factor[0]).toMatchObject({ status: 'ACTIVE', key_id: 'k1' });
      const raw = Buffer.from(Secret.fromBase32(secret).buffer);
      expect(factor[0]!.secret_encrypted.includes(raw)).toBe(false);
      const codes = await owner
        .selectFrom('iam.recovery_codes')
        .selectAll()
        .where('identity_id', '=', u.id)
        .execute();
      expect(codes).toHaveLength(10);
      const ev = await events(u.id);
      expect(ev.map((e) => `${e.action}:${e.outcome}`)).toEqual([
        'iam.session.sign_in:success',
        'iam.mfa.enrollment_started:success',
        'iam.mfa.enrolled:failure',
        'iam.mfa.enrolled:success',
      ]);
      expect(ev[3]!.metadata).toEqual({ codes_issued: 10, sessions_revoked: 0 });
    });

    it('an enrolled user is challenged; the code is checked, rate limited and cannot be replayed', async () => {
      const u = await identity();
      const first = await signIn(u.email);
      const { secret } = await enroll(first.b);

      const { b, res } = await signIn(u.email);
      expect(res.json()).toEqual({ state: 'MFA_PENDING' });
      expect(errorCode(await b.get('/api/v1/tenant'))).toBe('MFA_REQUIRED');
      expect(errorCode(await b.post('/api/v1/auth/mfa/verify', { code: '12345' }))).toBe(
        'MFA_CODE_INVALID',
      );
      // A code that is valid 5 minutes from now is outside the ±1 step window.
      expect(
        errorCode(await b.post('/api/v1/auth/mfa/verify', { code: code(secret, 5 * 60_000) })),
      ).toBe('MFA_CODE_INVALID');
      // The enrollment code was just used for this step; wait for the next step, then verify.
      clockOffset += 30_000;
      try {
        const good = code(secret);
        const ok = await b.post('/api/v1/auth/mfa/verify', { code: good });
        expect(ok.json()).toEqual({ state: 'AUTHENTICATED' });
        expect((await b.get('/api/v1/tenant')).statusCode).toBe(200);

        const again = await signIn(u.email);
        const replay = await again.b.post('/api/v1/auth/mfa/verify', { code: good });
        expect(errorCode(replay)).toBe('MFA_CODE_INVALID');
      } finally {
        clockOffset -= 30_000;
      }
    });

    it('locks TOTP verification after repeated failures', async () => {
      const u = await identity();
      const first = await signIn(u.email);
      const { secret } = await enroll(first.b);
      const { b } = await signIn(u.email);
      const wrong = code(secret) === '000000' ? '111111' : '000000';
      for (let i = 0; i < RATE_LIMITS.totp.points; i++) {
        expect(errorCode(await b.post('/api/v1/auth/mfa/verify', { code: wrong }))).toBe(
          'MFA_CODE_INVALID',
        );
      }
      const blocked = await b.post('/api/v1/auth/mfa/verify', { code: code(secret, 30_000) });
      expect(blocked.statusCode).toBe(429);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    });
  });

  // ---------------------------------------------------------------------------------------
  describe('recovery codes (MFA-01, MFA-02, MFA-09)', () => {
    it('a recovery code replaces TOTP once, forces re-enrollment, and cannot be reused', async () => {
      const u = await identity({ privileged: true });
      const first = await signIn(u.email);
      const { codes } = await enroll(first.b);

      const { b } = await signIn(u.email);
      const used = await b.post('/api/v1/auth/mfa/recovery', { code: codes[0]!.toUpperCase() });
      expect(used.json()).toEqual({ state: 'MFA_REENROLLMENT_REQUIRED' });
      expect(errorCode(await b.get('/api/v1/tenant'))).toBe('MFA_ENROLLMENT_REQUIRED');

      const again = await signIn(u.email);
      expect(errorCode(await again.b.post('/api/v1/auth/mfa/recovery', { code: codes[0]! }))).toBe(
        'MFA_CODE_INVALID',
      );

      // Re-enrollment replaces the factor and the whole code set.
      const re = await enroll(b);
      expect(re.body.state).toBe('AUTHENTICATED');
      const third = await signIn(u.email);
      expect(errorCode(await third.b.post('/api/v1/auth/mfa/recovery', { code: codes[1]! }))).toBe(
        'MFA_CODE_INVALID',
      );
      expect(
        (await third.b.post('/api/v1/auth/mfa/recovery', { code: re.codes[1]! })).statusCode,
      ).toBe(200);

      const ev = (await events(u.id)).filter(
        (e) => e.action === 'iam.mfa.recovery_code_used' && e.outcome === 'success',
      );
      expect(ev[0]!.metadata).toEqual({ method: 'recovery_code', codes_remaining: 9 });
    });

    it('repeated wrong recovery codes lock the factor (423 MFA_FACTOR_LOCKED), even for a valid code', async () => {
      const u = await identity();
      const first = await signIn(u.email);
      const { codes } = await enroll(first.b);
      const { b } = await signIn(u.email);
      const attempts = [];
      for (let i = 0; i < RATE_LIMITS.recovery.points; i++) {
        attempts.push(await b.post('/api/v1/auth/mfa/recovery', { code: 'aaaa-bbbb-cccc-dddd' }));
      }
      const last = attempts[attempts.length - 1]!;
      expect(last.statusCode).toBe(423);
      expect(errorCode(last)).toBe('MFA_FACTOR_LOCKED');
      const valid = await b.post('/api/v1/auth/mfa/recovery', { code: codes[2]! });
      expect(valid.statusCode).toBe(423);
      expect(Number(valid.headers['retry-after'])).toBeGreaterThan(0);
      expect((await events(u.id)).some((e) => e.action === 'iam.mfa.factor_locked')).toBe(true);
    });

    it('regenerating codes needs a current TOTP code and invalidates the previous set', async () => {
      const u = await identity();
      const { b } = await signIn(u.email);
      const { secret, codes } = await enroll(b);
      expect(errorCode(await b.post('/api/v1/auth/mfa/recovery-codes', { code: '000000' }))).toBe(
        'MFA_CODE_INVALID',
      );
      clockOffset += 30_000;
      let fresh: string[];
      try {
        const res = await b.post('/api/v1/auth/mfa/recovery-codes', { code: code(secret) });
        fresh = res.json<{ recoveryCodes: string[] }>().recoveryCodes;
        seen.push(...fresh);
      } finally {
        clockOffset -= 30_000;
      }
      expect(fresh).toHaveLength(10);
      const s = await signIn(u.email);
      expect(errorCode(await s.b.post('/api/v1/auth/mfa/recovery', { code: codes[0]! }))).toBe(
        'MFA_CODE_INVALID',
      );
    });
  });

  // ---------------------------------------------------------------------------------------
  describe('login abuse protection', () => {
    it('blocks an account+IP after repeated failures (429 with Retry-After) while other IPs still work', async () => {
      const u = await identity();
      const attacker = new Browser(app, '203.0.113.50');
      for (let i = 0; i < RATE_LIMITS.loginAccountIp.points; i++) {
        expect((await signIn(u.email, attacker, 'wrong password attempt')).res.statusCode).toBe(
          401,
        );
      }
      const blocked = await signIn(u.email, attacker);
      expect(blocked.res.statusCode).toBe(429);
      expect(errorCode(blocked.res)).toBe('RATE_LIMITED');
      expect(Number(blocked.res.headers['retry-after'])).toBeGreaterThan(0);
      expect(setCookies(blocked.res)).toEqual([]);
      const owner_ = await signIn(u.email, new Browser(app, '203.0.113.51'));
      expect(owner_.res.statusCode).toBe(200);
      const limited = (await events(u.id)).filter(
        (e) => (e.metadata as { reason?: string }).reason === 'rate_limited',
      );
      expect(limited).toHaveLength(0); // the refusal is recorded without a subject (account not revealed)
    });

    it('the rate-limit table stores digests, never emails or IPs', async () => {
      const rows = (await owner
        .selectFrom('iam.rate_limits' as never)
        .selectAll()
        .execute()) as { key: string }[];
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) {
        expect(r.key).toMatch(/^rl_[a-zA-Z]+:[0-9a-f]{64}$/);
      }
    });
  });

  // ---------------------------------------------------------------------------------------
  describe('session lifecycle', () => {
    it('sign-out revokes the session server-side; the old cookie no longer works', async () => {
      const u = await identity();
      const { b } = await signIn(u.email);
      const thief = new Browser(app);
      b.cloneTo(thief);
      expect((await b.post('/api/v1/auth/sign-out')).statusCode).toBe(204);
      expect(b.cookie(ACCESS_COOKIE)).toBeUndefined();
      expect((await b.get('/api/v1/auth/session')).json()).toEqual({ state: 'SIGNED_OUT' });
      expect(errorCode(await thief.get('/api/v1/auth/session'))).toBe('UNAUTHENTICATED');
      expect(errorCode(await thief.post('/api/v1/auth/refresh'))).toBe('UNAUTHENTICATED');
    });

    it('access tokens expire; refresh rotates both tokens', async () => {
      const u = await identity();
      const { b } = await signIn(u.email);
      const oldAccess = b.cookie(ACCESS_COOKIE);
      const oldRefresh = b.cookie(REFRESH_COOKIE);
      clockOffset += SESSION_POLICY.accessTtlMs + 1000;
      try {
        expect(errorCode(await b.get('/api/v1/auth/session'))).toBe('UNAUTHENTICATED');
        expect((await b.post('/api/v1/auth/refresh')).statusCode).toBe(204);
        expect(b.cookie(ACCESS_COOKIE)).not.toBe(oldAccess);
        expect(b.cookie(REFRESH_COOKIE)).not.toBe(oldRefresh);
        expect((await b.get('/api/v1/auth/session')).statusCode).toBe(200);
      } finally {
        clockOffset -= SESSION_POLICY.accessTtlMs + 1000;
      }
    });

    it('reuse of a rotated refresh token revokes the session (after the two-tab grace window)', async () => {
      const u = await identity();
      const { b } = await signIn(u.email);
      const thief = new Browser(app);
      b.cloneTo(thief);
      expect((await b.post('/api/v1/auth/refresh')).statusCode).toBe(204);

      // Within the grace window: benign race, nothing issued, session intact.
      const race = await thief.post('/api/v1/auth/refresh');
      expect(race.statusCode).toBe(204);
      expect(setCookies(race)).toEqual([]);
      expect((await b.get('/api/v1/auth/session')).statusCode).toBe(200);

      clockOffset += REFRESH_REUSE_GRACE_MS + 1000;
      try {
        expect(errorCode(await thief.post('/api/v1/auth/refresh'))).toBe('UNAUTHENTICATED');
        expect(errorCode(await b.get('/api/v1/auth/session'))).toBe('UNAUTHENTICATED');
        expect(errorCode(await b.post('/api/v1/auth/refresh'))).toBe('UNAUTHENTICATED');
      } finally {
        clockOffset -= REFRESH_REUSE_GRACE_MS + 1000;
      }
      const ev = await events(u.id);
      expect(ev.some((e) => e.action === 'iam.session.refresh_reused')).toBe(true);
      const s = await owner
        .selectFrom('iam.sessions')
        .select('revoked_reason')
        .where('identity_id', '=', u.id)
        .executeTakeFirstOrThrow();
      expect(s.revoked_reason).toBe('refresh_reuse');
    });

    it('idle and absolute timeouts end the session', async () => {
      const u = await identity();
      const idle = await signIn(u.email);
      clockOffset += SESSION_POLICY.idleTimeoutMs + 1000;
      try {
        expect(errorCode(await idle.b.post('/api/v1/auth/refresh'))).toBe('UNAUTHENTICATED');
      } finally {
        clockOffset -= SESSION_POLICY.idleTimeoutMs + 1000;
      }

      const active = await signIn(u.email);
      // Keep refreshing within the idle window until the absolute limit is crossed.
      const step = SESSION_POLICY.idleTimeoutMs - 60_000;
      let refreshedOk = 0;
      const start = clockOffset;
      try {
        while (clockOffset - start < SESSION_POLICY.absoluteTimeoutMs + step) {
          clockOffset += step;
          const r = await active.b.post('/api/v1/auth/refresh');
          if (r.statusCode !== 204) break;
          refreshedOk++;
        }
      } finally {
        clockOffset = start;
      }
      expect(refreshedOk).toBe(Math.floor(SESSION_POLICY.absoluteTimeoutMs / step));
    });

    it('a pending (pre-MFA) session cannot be refreshed and expires after the sign-in window', async () => {
      const u = await identity({ privileged: true });
      const { b } = await signIn(u.email);
      expect(errorCode(await b.post('/api/v1/auth/refresh'))).toBe('UNAUTHENTICATED');
      const { b: b2 } = await signIn(u.email);
      clockOffset += SESSION_POLICY.pendingTimeoutMs + 1000;
      try {
        expect(errorCode(await b2.get('/api/v1/auth/session'))).toBe('UNAUTHENTICATED');
      } finally {
        clockOffset -= SESSION_POLICY.pendingTimeoutMs + 1000;
      }
    });

    it('a new sign-in in the same browser revokes the previous session', async () => {
      const u = await identity();
      const { b } = await signIn(u.email);
      const old = new Browser(app);
      b.cloneTo(old);
      await signIn(u.email, b);
      expect(errorCode(await old.get('/api/v1/auth/session'))).toBe('UNAUTHENTICATED');
      expect((await b.get('/api/v1/auth/session')).statusCode).toBe(200);
    });
  });

  // ---------------------------------------------------------------------------------------
  describe('password change', () => {
    it('checks the current password and the policy, then revokes every other session', async () => {
      const u = await identity();
      const { b } = await signIn(u.email);
      const other = await signIn(u.email);
      expect(
        errorCode(
          await b.post('/api/v1/auth/password', { currentPassword: 'nope', newPassword: 'x' }),
        ),
      ).toBe('AUTH_INVALID_CREDENTIALS');
      const weak = await b.post('/api/v1/auth/password', {
        currentPassword: PASSWORD,
        newPassword: 'short one',
      });
      expect(weak.statusCode).toBe(422);
      expect(weak.json<{ error: { fields: { code: string }[] } }>().error.fields[0]!.code).toBe(
        'password_too_short',
      );
      const common = await b.post('/api/v1/auth/password', {
        currentPassword: PASSWORD,
        newPassword: 'passwordpassword',
      });
      expect(common.json<{ error: { fields: { code: string }[] } }>().error.fields[0]!.code).toBe(
        'password_compromised',
      );

      const next = `Another synthetic ${randomBytes(6).toString('hex')} phrase`; // secret-scan:allow (random per run)
      seen.push(next);
      expect(
        (await b.post('/api/v1/auth/password', { currentPassword: PASSWORD, newPassword: next }))
          .statusCode,
      ).toBe(204);
      expect((await b.get('/api/v1/auth/session')).statusCode).toBe(200);
      expect(errorCode(await other.b.get('/api/v1/auth/session'))).toBe('UNAUTHENTICATED');
      expect((await signIn(u.email)).res.statusCode).toBe(401);
      expect((await signIn(u.email, new Browser(app), next)).res.statusCode).toBe(200);
      const ev = (await events(u.id)).filter(
        (e) => e.action === 'iam.identity.password_changed' && e.outcome === 'success',
      );
      expect(ev[0]!.metadata).toEqual({ sessions_revoked: 1 });
    });

    it('requires a TOTP code when MFA is enrolled', async () => {
      const u = await identity();
      const { b } = await signIn(u.email);
      const { secret } = await enroll(b);
      const next = `Third synthetic ${randomBytes(6).toString('hex')} phrase`; // secret-scan:allow (random per run)
      expect(
        errorCode(
          await b.post('/api/v1/auth/password', { currentPassword: PASSWORD, newPassword: next }),
        ),
      ).toBe('MFA_CODE_INVALID');
      clockOffset += 30_000;
      try {
        const res = await b.post('/api/v1/auth/password', {
          currentPassword: PASSWORD,
          newPassword: next,
          code: code(secret),
        });
        expect(res.statusCode).toBe(204);
      } finally {
        clockOffset -= 30_000;
      }
    });
  });

  describe('language preference (FR-IAM-10)', () => {
    it('is stored on the identity and returned with the session', async () => {
      const u = await identity();
      const { b } = await signIn(u.email);
      expect((await b.post('/api/v1/auth/preferences', { language: 'id' })).statusCode).toBe(204);
      expect(
        (await b.get('/api/v1/auth/session')).json<{ identity: { language: string } }>().identity
          .language,
      ).toBe('id');
      expect((await b.post('/api/v1/auth/preferences', { language: 'fr' })).statusCode).toBe(422);
      expect(
        errorCode(await new Browser(app).post('/api/v1/auth/preferences', { language: 'en' })),
      ).toBe('UNAUTHENTICATED');
    });
  });

  // ---------------------------------------------------------------------------------------
  describe('trusted proxy client IP (PD-04)', () => {
    async function lastIp(remoteAddress: string, xff?: string) {
      const u = await identity();
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/sign-in',
        remoteAddress,
        headers: { ...SAME_ORIGIN, ...(xff ? { 'x-forwarded-for': xff } : {}) },
        payload: { email: u.email, password: PASSWORD },
      });
      const ev = await events(u.id);
      return ev[0]!.ip;
    }

    it('uses X-Forwarded-For only from the configured proxy', async () => {
      expect(await lastIp(PROXY, '203.0.113.9')).toBe('203.0.113.9');
      // Spoofed chain through the trusted proxy: the proxy-appended (rightmost) address wins.
      expect(await lastIp(PROXY, '1.2.3.4, 203.0.113.77')).toBe('203.0.113.77');
      // A direct client cannot inject an address.
      expect(await lastIp('198.51.100.7', '203.0.113.9')).toBe('198.51.100.7');
    });

    it('with no trusted proxy configured, forwarded headers are ignored entirely', async () => {
      const plain = buildApp({
        config: { logLevel: 'silent', version: 'test' },
        logger: false,
        probe: { check: () => Promise.resolve({ status: 'up', latencyMs: 0 }) },
        allowedOrigins: [TEST_ORIGIN],
        auth: {
          service: new AuthService({
            db: runtime,
            limiter: createPostgresLimiter(pool),
            keyring,
            now,
          }),
          db: runtime,
          now,
        },
      });
      const u = await identity();
      await plain.inject({
        method: 'POST',
        url: '/api/v1/auth/sign-in',
        remoteAddress: PROXY,
        headers: { ...SAME_ORIGIN, 'x-forwarded-for': '203.0.113.9', forwarded: 'for=203.0.113.9' },
        payload: { email: u.email, password: PASSWORD },
      });
      await plain.close();
      expect((await events(u.id))[0]!.ip).toBe(PROXY);
    });
  });

  // ---------------------------------------------------------------------------------------
  describe('security audit trail', () => {
    it('is append-only: the runtime role can only insert; nobody can update, delete or truncate', async () => {
      const read = await pgFailure(
        runtime.selectFrom('audit.security_events').selectAll().execute(),
      );
      expect(read.code).toBe('42501');
      const upd = await pgFailure(
        sql`update audit.security_events set outcome = 'success'`.execute(runtime),
      );
      expect(upd.code).toBe('42501');
      const del = await pgFailure(sql`delete from audit.security_events`.execute(runtime));
      expect(del.code).toBe('42501');
      const ownerUpd = await pgFailure(
        sql`update audit.security_events set outcome = 'success'`.execute(owner),
      );
      expect(ownerUpd.message).toContain('append-only');
      const ownerTrunc = await pgFailure(sql`truncate audit.security_events`.execute(owner));
      expect(ownerTrunc.message).toContain('append-only');
    });

    it('never contains a password, TOTP secret, recovery code or session token issued in this run', async () => {
      const dump = await sql<{ t: string }>`
        select coalesce(string_agg(row_to_json(e)::text, E'\n'), '') as t from audit.security_events e`.execute(
        owner,
      );
      const text = dump.rows[0]!.t;
      expect(text.length).toBeGreaterThan(1000);
      const secrets = [PASSWORD, ...seen, ...seen.map((s) => s.replace(/-/g, ''))];
      for (const s of secrets) expect(text).not.toContain(s);
      expect(text).not.toMatch(/\$argon2id\$/);
      // Recorded metadata keys are only the allow-listed ones.
      const keys = await sql<{ k: string }>`
        select distinct jsonb_object_keys(metadata) as k from audit.security_events`.execute(owner);
      const allowed = [
        'reason',
        'method',
        'state',
        'sessions_revoked',
        'codes_remaining',
        'codes_issued',
        'rehashed',
        'limiter',
        'attempted_email',
        'permission', // refused commands (05 footnote 3)
        'kind', // which security email was sent
      ];
      for (const { k } of keys.rows) expect(allowed).toContain(k);
    });

    it('records actor, action, target, time, correlation id, IP and user agent', async () => {
      const u = await identity();
      const { res, b } = await signIn(u.email);
      const ev = (await events(u.id))[0]!;
      expect(ev).toMatchObject({
        actor_type: 'user',
        actor_id: u.id,
        action: 'iam.session.sign_in',
        outcome: 'success',
        target_type: 'iam.identity',
        target_id: u.id,
        context_tenant_id: tenantA,
        correlation_id: res.headers['x-correlation-id'],
        ip: b.remoteAddress,
        user_agent: 'vitest-browser/1.0',
      });
      expect(ev.occurred_at).toBeInstanceOf(Date);
    });

    it('masks the email of attempts on unknown accounts', async () => {
      const email = `ghost-${randomBytes(4).toString('hex')}@example.test`;
      const before = new Date(Date.now() - 1000);
      await signIn(email);
      const rows = await owner
        .selectFrom('audit.security_events')
        .select('metadata')
        .where('target_id', 'is', null)
        .where('occurred_at', '>=', before)
        .execute();
      const text = JSON.stringify(rows);
      expect(text).not.toContain(email);
      expect(text).toContain('unknown_account');
      expect(text).toContain('••••');
    });
  });
});
