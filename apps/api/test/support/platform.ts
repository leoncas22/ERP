import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { Kysely, PostgresDialect } from 'kysely';
import { Secret } from 'otpauth';
import { expect } from 'vitest';
import { buildApp } from '../../src/app.js';
import { createPgPool } from '../../src/db.js';
import type { Database } from '../../src/db/schema.js';
import { parseKeyring } from '../../src/iam/crypto.js';
import { hashPassword } from '../../src/iam/password.js';
import { grantOperator } from '../../src/iam/platform-operators.js';
import { createMemoryLimiter } from '../../src/iam/rate-limit.js';
import { AuthService } from '../../src/iam/service.js';
import { totpCodeAt } from '../../src/iam/totp.js';
import type { JobDefinition } from '../../src/jobs/define.js';
import { PRODUCTION_JOBS } from '../../src/jobs/registry.js';
import { SERVICE_IDENTITIES, serviceActor } from '../../src/kernel/identity.js';
import { Browser, TEST_ORIGIN } from './browser.js';
import { createTestDatabase } from './database.js';
import type { IntegrationDb } from './global-setup.js';
import { mailbox } from './mailbox.js';
import { people, TEST_PASSWORD } from './tenants.js';

/**
 * A complete application for the platform suites (P0.5e): API with both database roles, the
 * real worker with an in-memory mailbox, and a database of its own (P0.5 plan R-7).
 */

export const PLATFORM = '/api/v1/platform';
export const REASON = 'Unpaid invoices since October';

export interface TenantView {
  id: string;
  code: string;
  name: string;
  status: string;
  defaultLanguage: string;
  createdAt: string;
  ownerInvitation: {
    email: string;
    name: string | null;
    status: string;
    expiresAt: string;
    lastSentAt: string | null;
  } | null;
}

export interface Operator {
  id: string;
  email: string;
  name: string;
  b: Browser;
  /** An authenticator code that has not been used yet: moves the clock one step on. */
  code(): string;
}

export interface OwnedTenant extends TenantView {
  ownerEmail: string;
  /** Signed in as the first Owner. */
  owner: Browser;
}

export const uniqueCode = () => `T-${randomBytes(4).toString('hex').toUpperCase()}`;
export const uniqueEmail = (who = 'p') => `${who}-${randomBytes(5).toString('hex')}@example.test`;

export async function platformHarness(
  it_db: IntegrationDb,
  extraJobs: readonly JobDefinition[] = [],
) {
  const created = await createTestDatabase(process.env.TEST_DATABASE_URL!, it_db.passwords);
  const connect = (url: string, max: number) =>
    new Kysely<Database>({
      dialect: new PostgresDialect({ pool: createPgPool(url, { maxConnections: max }) }),
    });
  const runtime = connect(created.db.runtimeUrl, 8);
  const admin = connect(created.db.adminUrl, 3);
  const platform = connect(created.db.platformUrl, 4);
  const owner = connect(created.db.ownerUrl, 2);

  const clock = { offset: 0 };
  const now = () => new Date(Date.now() + clock.offset);
  const logs: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _e, cb) {
      logs.push(chunk.toString('utf8'));
      cb();
    },
  });
  const limiter = createMemoryLimiter();
  const app = buildApp({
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
      platformDb: platform,
      now,
    },
  });
  const p = people(runtime, () => app);
  const box = mailbox({
    runtimeUrl: created.db.runtimeUrl,
    runtime,
    admin,
    stream,
    jobs: [...PRODUCTION_JOBS, ...extraJobs],
  });

  let addresses = 0;
  /** A browser with its own address, so per-IP limits of one test never touch another. */
  const browser = () => {
    addresses += 1;
    return new Browser(app, `10.98.${Math.floor(addresses / 250)}.${1 + (addresses % 250)}`);
  };
  let hash: Promise<string> | undefined;
  const signIn = async (email: string, password = TEST_PASSWORD, b = browser()) => {
    const res = await b.post('/api/v1/auth/sign-in', { email, password });
    return { b, res };
  };

  /** Completes enrollment on a browser that must enroll; codes come from the shared clock. */
  async function enroll(b: Browser): Promise<Buffer> {
    const { secret } = (await b.post('/api/v1/auth/mfa/enrollment')).json<{ secret: string }>();
    const key = Buffer.from(Secret.fromBase32(secret).buffer);
    const done = await b.post('/api/v1/auth/mfa/enrollment/confirm', {
      code: totpCodeAt(key, now().getTime()),
    });
    expect(done.statusCode, done.body).toBe(200);
    return key;
  }

  /** The account of an operator, not signed in. */
  async function grant(email = uniqueEmail('op'), name = 'Olga Operator') {
    hash ??= hashPassword(TEST_PASSWORD);
    const granted = await grantOperator(owner, serviceActor(SERVICE_IDENTITIES.devSeed), {
      email,
      displayName: name,
      passwordHash: await hash,
      correlationId: 'test-platform',
    });
    return { ...granted, email, name };
  }

  async function operator(name = 'Olga Operator'): Promise<Operator> {
    const g = await grant(uniqueEmail('op'), name);
    const { b, res } = await signIn(g.email);
    expect(res.json()).toEqual({ state: 'MFA_ENROLLMENT_REQUIRED' });
    const key = await enroll(b);
    return {
      id: g.identityId,
      email: g.email,
      name,
      b,
      code() {
        clock.offset += 30_000;
        return totpCodeAt(key, now().getTime());
      },
    };
  }

  const newTenant = (over: object = {}) => ({
    code: uniqueCode(),
    name: 'PT Maju Bersama',
    defaultLanguage: 'en',
    ownerEmail: uniqueEmail('owner'),
    ownerName: 'Rina Pemilik',
    ...over,
  });
  async function provision(op: Operator, over: object = {}): Promise<TenantView> {
    const res = await op.b.post(`${PLATFORM}/tenants`, newTenant(over));
    expect(res.statusCode, res.body).toBe(201);
    return res.json<TenantView>();
  }
  /** The token in the newest invitation email to an address, after running the worker. */
  async function invitationToken(email: string): Promise<string> {
    await box.work();
    return box.token(box.to(email).at(-1), 'invitation');
  }
  const accept = (token: string, b = browser(), over: object = {}) =>
    b.post('/api/v1/auth/invitations/accept', {
      token,
      account: { displayName: 'Rina Pemilik', password: TEST_PASSWORD, language: 'en', ...over },
    });

  /** A tenant whose first Owner has accepted, signed in with a second factor. */
  async function activeTenant(op: Operator, over: object = {}): Promise<OwnedTenant> {
    const t = await provision(op, over);
    const ownerEmail = t.ownerInvitation!.email;
    const b = browser();
    const res = await accept(await invitationToken(ownerEmail), b);
    expect(res.json(), res.body).toEqual({ state: 'MFA_ENROLLMENT_REQUIRED' });
    await enroll(b);
    return { ...t, status: 'ACTIVE', ownerInvitation: null, ownerEmail, owner: b };
  }

  const change = (op: Operator, t: TenantView, verb: 'suspend' | 'reactivate', over: object = {}) =>
    op.b.post(`${PLATFORM}/tenants/${t.id}/${verb}`, {
      reason: REASON,
      confirmation: t.code,
      ...over,
    });

  const statusOf = async (tenantId: string) =>
    (
      await admin
        .selectFrom('tenancy.tenants')
        .select('status')
        .where('id', '=', tenantId)
        .executeTakeFirstOrThrow()
    ).status;

  /** Platform events, oldest first, optionally about one tenant or one target. */
  const events = async (where: { tenantId?: string; targetId?: string } = {}) => {
    let q = admin.selectFrom('audit.platform_events').selectAll().orderBy('occurred_at');
    if (where.tenantId) q = q.where('context_tenant_id', '=', where.tenantId);
    if (where.targetId) q = q.where('target_id', '=', where.targetId);
    return q.execute();
  };
  const tenantTrail = (tenantId: string, action: string) =>
    admin
      .selectFrom('audit.audit_events')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .where('action', '=', action)
      .execute();

  async function close(): Promise<void> {
    await app.close();
    await Promise.all([runtime, admin, platform, owner].map((d) => d.destroy()));
    await created.drop();
  }

  return {
    urls: created.db,
    runtime,
    admin,
    platform,
    owner,
    app,
    p,
    box,
    logs,
    clock,
    now,
    limiter,
    browser,
    signIn,
    enroll,
    grant,
    operator,
    newTenant,
    provision,
    invitationToken,
    accept,
    activeTenant,
    change,
    statusOf,
    events,
    tenantTrail,
    close,
  };
}
export type PlatformHarness = Awaited<ReturnType<typeof platformHarness>>;
