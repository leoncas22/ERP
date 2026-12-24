import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { type Kysely } from 'kysely';
import { Secret } from 'otpauth';
import { expect } from 'vitest';
import type { Database, TenantStatus } from '../../src/db/schema.js';
import { establishTenantContext, withTenantTransaction } from '../../src/db/tenant-context.js';
import { hashPassword } from '../../src/iam/password.js';
import type { TenantRole } from '../../src/iam/permissions.js';
import { assignRole, type ScopeRef } from '../../src/iam/role-assignments.js';
import { totpCodeAt } from '../../src/iam/totp.js';
import { SERVICE_IDENTITIES, serviceActor } from '../../src/kernel/identity.js';
import { Browser } from './browser.js';

/** People and sign-in for integration tests: random users with roles, signed in over HTTP. */

export const TEST_PASSWORD = `Synthetic pass ${randomBytes(6).toString('hex')} phrase`; // secret-scan:allow (random per run)

/** Walks a tenant through statuses directly in the registry (no commands, no audit). */
export async function setTenantStatus(
  platform: Kysely<Database>,
  tenantId: string,
  ...statuses: TenantStatus[]
): Promise<void> {
  for (const status of statuses) {
    await platform
      .updateTable('tenancy.tenants')
      .set({ status })
      .where('id', '=', tenantId)
      .execute();
  }
}

export interface Person {
  identityId: string;
  membershipId: string;
  email: string;
}

export function people(runtime: Kysely<Database>, app: () => FastifyInstance) {
  const seed = serviceActor(SERVICE_IDENTITIES.devSeed);
  const ctx = { correlationId: 'test-people' };
  let hash: Promise<string> | undefined;

  const asTenant = <T>(tenant: string, fn: Parameters<typeof withTenantTransaction<T>>[2]) =>
    withTenantTransaction(runtime, establishTenantContext(tenant, 'internal-harness'), fn);

  async function join(
    tenant: string,
    identityId: string,
    seats: { role: TenantRole; scope: ScopeRef }[],
  ): Promise<string> {
    return asTenant(tenant, async (tx) => {
      const m = await tx
        .insertInto('iam.memberships')
        .values({ identity_id: identityId })
        .returning('id')
        .executeTakeFirstOrThrow();
      for (const s of seats)
        await assignRole(tx, seed, ctx, { membershipId: m.id, ...s, createdBy: null });
      return m.id;
    });
  }

  async function member(
    tenant: string,
    seats: { role: TenantRole; scope: ScopeRef }[] = [],
    language: 'en' | 'id' = 'en',
  ): Promise<Person> {
    hash ??= hashPassword(TEST_PASSWORD);
    const email = `u-${randomBytes(5).toString('hex')}@example.test`;
    const identity = await runtime
      .insertInto('iam.identities')
      .values({
        email,
        display_name: `User ${email.slice(2, 6)}`,
        password_hash: await hash,
        preferred_language: language,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return {
      identityId: identity.id,
      email,
      membershipId: await join(tenant, identity.id, seats),
    };
  }

  /** Completes enrollment on a browser that must enroll; returns the authenticator secret. */
  async function enroll(b: Browser): Promise<Buffer> {
    const { secret } = (await b.post('/api/v1/auth/mfa/enrollment')).json<{ secret: string }>();
    const key = Buffer.from(Secret.fromBase32(secret).buffer);
    const code = totpCodeAt(key, Date.now());
    const done = await b.post('/api/v1/auth/mfa/enrollment/confirm', { code });
    expect(done.statusCode, done.body).toBe(200);
    return key;
  }

  async function signIn(u: { email: string }): Promise<Browser> {
    const b = new Browser(app());
    const res = await b.post('/api/v1/auth/sign-in', { email: u.email, password: TEST_PASSWORD });
    expect(res.statusCode, res.body).toBe(200);
    if (res.json<{ state: string }>().state === 'MFA_ENROLLMENT_REQUIRED') await enroll(b);
    return b;
  }

  return { asTenant, join, member, enroll, signIn };
}
