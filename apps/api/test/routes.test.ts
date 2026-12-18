import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { establishTenantContext, TenantContextError } from '../src/db/tenant-context.js';

/**
 * P0.2 exposes no route that creates or selects a tenant context (PO instruction; BR-TEN-02).
 * Tenant context is established only by trusted server code.
 */
describe('HTTP surface in P0.2', () => {
  it('registers only the health and readiness routes', async () => {
    const app = buildApp({
      config: { logLevel: 'silent', version: 'test' },
      logger: false,
      probe: { check: () => Promise.resolve({ status: 'up', latencyMs: 0 }) },
    });
    await app.ready();
    const routes = app.printRoutes({ commonPrefix: false });
    await app.close();
    const paths = [...routes.matchAll(/(\/[\w/.-]*)\s\(/g)].map((m) => m[1]);
    expect(new Set(paths)).toEqual(new Set(['/api/v1/health', '/api/v1/ready']));
  });

  it('a client-supplied tenant header or body does not reach any tenant data path', async () => {
    const app = buildApp({
      config: { logLevel: 'silent', version: 'test' },
      logger: false,
      probe: { check: () => Promise.resolve({ status: 'up', latencyMs: 0 }) },
    });
    for (const url of ['/api/v1/tenants', '/api/v1/tenant-context', '/api/v1/dev/tenant']) {
      const res = await app.inject({
        method: 'POST',
        url,
        headers: { 'x-tenant-id': '00000000-0000-4000-8000-000000000000' },
        payload: { tenantId: '00000000-0000-4000-8000-000000000000' },
      });
      expect(res.statusCode, url).toBe(404);
    }
    await app.close();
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
