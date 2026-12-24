import { describe, expect, it } from 'vitest';
import { canonicalJson, fingerprint } from '../src/kernel/idempotency.js';
import { runtimeRoleViolations } from '../src/db/runtime-role.js';
import { urlForRole } from '../src/db/bootstrap.js';

describe('idempotency fingerprint', () => {
  it('is independent of object key order and sensitive to values', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
    expect(fingerprint({ a: 1, b: 2 })).toBe(fingerprint({ b: 2, a: 1 }));
    expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }));
    expect(fingerprint({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('runtime role violations', () => {
  const safe = {
    role: 'app_runtime',
    superuser: false,
    bypassRls: false,
    ownedSchemas: 0,
    ownedRelations: 0,
    privilegedMemberships: [],
  };
  it('accepts a safe role', () => expect(runtimeRoleViolations(safe)).toEqual([]));
  it('names every violation', () => {
    expect(
      runtimeRoleViolations({
        ...safe,
        superuser: true,
        bypassRls: true,
        ownedSchemas: 1,
        ownedRelations: 2,
        privilegedMemberships: ['app_owner'],
      }),
    ).toHaveLength(5);
  });
  it('each connection accepts its own role only (P0.5e)', () => {
    const platform = { ...safe, role: 'app_platform' };
    expect(runtimeRoleViolations(platform, 'platform')).toEqual([]);
    expect(runtimeRoleViolations(platform)).toHaveLength(1);
    expect(runtimeRoleViolations(safe, 'platform')).toHaveLength(1);
    expect(runtimeRoleViolations({ ...platform, bypassRls: true }, 'platform')).toHaveLength(1);
  });
});

describe('urlForRole', () => {
  it('replaces credentials and URL-encodes them', () => {
    // secret-scan:allow on the next line: placeholder credentials in a unit test.
    const url = urlForRole('postgres://admin:x@db:5432/stockwise', 'app_owner', 'p@ss:w/rd'); // secret-scan:allow
    const u = new URL(url);
    expect(u.username).toBe('app_owner');
    expect(decodeURIComponent(u.password)).toBe('p@ss:w/rd');
    expect(u.pathname).toBe('/stockwise');
  });
});
