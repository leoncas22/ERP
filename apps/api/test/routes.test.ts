import type { Kysely } from 'kysely';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { Database } from '../src/db/schema.js';
import { establishTenantContext, TenantContextError } from '../src/db/tenant-context.js';
import { parseKeyring } from '../src/iam/crypto.js';
import { createMemoryLimiter } from '../src/iam/rate-limit.js';
import { AuthService } from '../src/iam/service.js';
import { ORG_RESOURCES } from '../src/tenancy/org-routes.js';

/**
 * HTTP surface (P0.2 → P0.5e). No route lets a client create or choose a tenant context: the
 * only tenant selector (`POST /auth/tenant`) needs an authenticated session and is checked
 * against that identity's memberships (BR-TEN-02). Requests without a session never reach a
 * database path (the fake database below throws if touched).
 */

const ORIGIN = 'http://app.test';
const SAME_ORIGIN = { origin: ORIGIN, 'x-stockwise-request': '1' } as const;

/** Full paths from Fastify's route tree (children print relative to their parent). */
function routePaths(tree: string): string[] {
  const stack: { indent: number; path: string }[] = [];
  const out: string[] = [];
  for (const line of tree.split('\n')) {
    const m = /^([\s│├└─]*)([\w/.:-]+)\s\(/.exec(line);
    if (!m) continue;
    const indent = m[1]!.length;
    while (stack.length && stack[stack.length - 1]!.indent >= indent) stack.pop();
    const path = (stack[stack.length - 1]?.path ?? '') + m[2]!;
    stack.push({ indent, path });
    out.push(path);
  }
  return out;
}

function app(withAuth = true) {
  const untouchable = new Proxy(
    {},
    {
      get() {
        throw new Error('database must not be reached without a session');
      },
    },
  ) as Kysely<Database>;
  const service = new AuthService({
    db: untouchable,
    limiter: createMemoryLimiter(),
    keyring: parseKeyring(`t1:${Buffer.alloc(32, 7).toString('base64')}`, 't1'),
  });
  return buildApp({
    config: { logLevel: 'silent', version: 'test' },
    logger: false,
    probe: { check: () => Promise.resolve({ status: 'up', latencyMs: 0 }) },
    allowedOrigins: [ORIGIN],
    ...(withAuth ? { auth: { service, db: untouchable, platformDb: untouchable } } : {}),
  });
}

describe('HTTP surface', () => {
  it('registers only health, readiness, authentication, tenant, RBAC, organization, user and platform routes', async () => {
    const a = app();
    await a.ready();
    const routes = a.printRoutes({ commonPrefix: false });
    await a.close();
    const paths = routePaths(routes);
    expect(new Set(paths)).toEqual(
      new Set([
        '/api/v1/health',
        '/api/v1/ready',
        '/api/v1/auth/sign-in',
        '/api/v1/auth/sign-out',
        '/api/v1/auth/refresh',
        '/api/v1/auth/session',
        '/api/v1/auth/mfa/verify',
        '/api/v1/auth/mfa/recovery',
        '/api/v1/auth/mfa/enrollment',
        '/api/v1/auth/mfa/enrollment/confirm',
        '/api/v1/auth/mfa/recovery-codes',
        '/api/v1/auth/password',
        '/api/v1/auth/tenant',
        '/api/v1/auth/preferences',
        '/api/v1/tenant',
        '/api/v1/me/permissions',
        '/api/v1/roles',
        '/api/v1/org/units',
        ...ORG_RESOURCES.flatMap(([r]) => [
          `/api/v1/org/${r}`,
          `/api/v1/org/${r}/:id`,
          `/api/v1/org/${r}/:id/deactivate`,
          `/api/v1/org/${r}/:id/reactivate`,
        ]),
        '/api/v1/org/companies/:id/settings',
        '/api/v1/org/companies/:id/numbering',
        '/api/v1/auth/invitations/preview',
        '/api/v1/auth/invitations/accept',
        '/api/v1/auth/password-reset/request',
        '/api/v1/auth/password-reset/complete',
        '/api/v1/users',
        '/api/v1/users/:id/roles',
        '/api/v1/users/:id/disable',
        '/api/v1/users/:id/enable',
        '/api/v1/invitations',
        '/api/v1/invitations/:id/resend',
        '/api/v1/invitations/:id/revoke',
        '/api/v1/tenant/security',
        '/api/v1/platform/tenants',
        '/api/v1/platform/tenants/:id/owner-invitation',
        '/api/v1/platform/tenants/:id/suspend',
        '/api/v1/platform/tenants/:id/reactivate',
        '/api/v1/platform/identities/email-change',
        '/api/v1/platform/audit',
      ]),
    );
  });

  it('every organization, user and platform route, read or write, requires a session before any database access', async () => {
    const a = app();
    const forged = '00000000-0000-4000-8000-000000000000';
    const calls: ['GET' | 'POST' | 'PATCH' | 'PUT', string][] = [
      ['GET', '/api/v1/users'],
      ['PUT', `/api/v1/users/${forged}/roles`],
      ['POST', `/api/v1/users/${forged}/disable`],
      ['POST', `/api/v1/users/${forged}/enable`],
      ['GET', '/api/v1/invitations'],
      ['POST', '/api/v1/invitations'],
      ['POST', `/api/v1/invitations/${forged}/resend`],
      ['POST', `/api/v1/invitations/${forged}/revoke`],
      ['GET', '/api/v1/tenant/security'],
      ['PATCH', '/api/v1/tenant/security'],
      ['GET', '/api/v1/platform/tenants'],
      ['POST', '/api/v1/platform/tenants'],
      ['POST', `/api/v1/platform/tenants/${forged}/owner-invitation`],
      ['POST', `/api/v1/platform/tenants/${forged}/suspend`],
      ['POST', `/api/v1/platform/tenants/${forged}/reactivate`],
      ['POST', '/api/v1/platform/identities/email-change'],
      ['GET', '/api/v1/platform/audit'],
      ['GET', '/api/v1/org/units'],
      ['PATCH', `/api/v1/org/companies/${forged}/settings`],
      ['GET', `/api/v1/org/companies/${forged}/settings`],
      ['PATCH', `/api/v1/org/companies/${forged}/numbering`],
      ['GET', `/api/v1/org/companies/${forged}/numbering`],
      ...ORG_RESOURCES.flatMap(([r]): ['GET' | 'POST' | 'PATCH', string][] => [
        ['GET', `/api/v1/org/${r}`],
        ['POST', `/api/v1/org/${r}`],
        ['GET', `/api/v1/org/${r}/${forged}`],
        ['PATCH', `/api/v1/org/${r}/${forged}`],
        ['POST', `/api/v1/org/${r}/${forged}/deactivate`],
        ['POST', `/api/v1/org/${r}/${forged}/reactivate`],
      ]),
    ];
    for (const [method, url] of calls) {
      const res = await a.inject({
        method,
        url,
        headers: { ...SAME_ORIGIN, 'x-tenant-id': forged, 'idempotency-key': 'k-1' },
        ...(method === 'GET' ? {} : { payload: { version: 1, tenantId: forged } }),
      });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
    await a.close();
  });

  it('organization writes are refused cross-origin before authentication (CSRF)', async () => {
    const a = app();
    const res = await a.inject({
      method: 'POST',
      url: '/api/v1/org/companies',
      headers: { origin: 'http://evil.test', 'x-stockwise-request': '1' },
      payload: { code: 'X-1', name: 'x' },
    });
    expect(res.statusCode).toBe(403);
    await a.close();
  });

  it('every P0.5a route is read-only and requires a session before any database access', async () => {
    const a = app();
    const forged = '00000000-0000-4000-8000-000000000000';
    for (const url of [
      '/api/v1/me/permissions',
      '/api/v1/roles',
      '/api/v1/org/units',
      `/api/v1/org/companies/${forged}`,
      `/api/v1/org/branches/${forged}`,
      `/api/v1/org/warehouses/${forged}`,
    ]) {
      const read = await a.inject({ url, headers: { 'x-tenant-id': forged } });
      expect(read.statusCode, url).toBe(401);
      const write = await a.inject({ method: 'POST', url, headers: SAME_ORIGIN, payload: {} });
      expect(write.statusCode, url).toBe(404);
    }
    await a.close();
  });

  it('without authentication wiring only health and readiness exist', async () => {
    const a = app(false);
    await a.ready();
    const routes = a.printRoutes({ commonPrefix: false });
    await a.close();
    const paths = routePaths(routes);
    expect(new Set(paths)).toEqual(new Set(['/api/v1/health', '/api/v1/ready']));
  });

  it('a client-supplied tenant header or body does not reach any tenant data path', async () => {
    const a = app();
    const forged = '00000000-0000-4000-8000-000000000000';
    for (const url of ['/api/v1/tenants', '/api/v1/tenant-context', '/api/v1/dev/tenant']) {
      const res = await a.inject({
        method: 'POST',
        url,
        headers: { ...SAME_ORIGIN, 'x-tenant-id': forged },
        payload: { tenantId: forged },
      });
      expect(res.statusCode, url).toBe(404);
    }
    // The real selector and the tenant read require a session; the forged id is ignored.
    const select = await a.inject({
      method: 'POST',
      url: '/api/v1/auth/tenant',
      headers: { ...SAME_ORIGIN, 'x-tenant-id': forged },
      payload: { tenantId: forged },
    });
    expect(select.statusCode).toBe(401);
    const read = await a.inject({ url: '/api/v1/tenant', headers: { 'x-tenant-id': forged } });
    expect(read.statusCode).toBe(401);
    expect(read.json<{ error: { code: string } }>().error.code).toBe('UNAUTHENTICATED');
    await a.close();
  });
});

describe('establishTenantContext input validation (no database)', () => {
  it.each(['', 'abc', '00000000-0000-0000-0000-00000000000', "1' or '1'='1", '../etc'])(
    'rejects %j',
    (value) => {
      expect(() => establishTenantContext(value, 'internal-harness')).toThrow(TenantContextError);
    },
  );

  it('normalizes a valid UUID to lower case and freezes the context', () => {
    const ctx = establishTenantContext('AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE', 'internal-harness');
    expect(ctx.tenantId).toBe('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    expect(Object.isFrozen(ctx)).toBe(true);
  });
});
