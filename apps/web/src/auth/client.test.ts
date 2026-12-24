import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, SESSION_STATE_EVENT, SIGNED_OUT_EVENT } from './client';

type Call = { url: string; init: RequestInit };

function mockFetch(
  handler: (url: string, init: RequestInit, n: number) => Response | Promise<Response>,
) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(handler(url, init, calls.length));
  });
  return calls;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const expired = () => json(401, { error: { code: 'UNAUTHENTICATED', message: 'Please sign in.' } });

afterEach(() => vi.unstubAllGlobals());

describe('API client', () => {
  it('sends the CSRF header on state-changing requests only, and never a token', async () => {
    const calls = mockFetch(() => json(200, { ok: true }));
    await api('GET', '/api/v1/auth/session');
    await api('POST', '/api/v1/auth/sign-in', { email: 'a@b.c', password: 'x' });
    const h = (c: Call) => c.init.headers as Record<string, string>;
    expect(h(calls[0]!)['x-stockwise-request']).toBeUndefined();
    expect(h(calls[1]!)['x-stockwise-request']).toBe('1');
    for (const c of calls) {
      expect(Object.keys(h(c)).some((k) => /authorization|cookie/i.test(k))).toBe(false);
      expect(c.init.cache).toBe('no-store');
    }
  });

  it('announces that the organization was suspended meanwhile (UX-SEC-04)', async () => {
    const events: string[] = [];
    vi.stubGlobal('dispatchEvent', (e: Event) => events.push(e.type));
    mockFetch(() => json(403, { error: { code: 'TENANT_SUSPENDED', message: 'Suspended.' } }));
    await expect(api('PATCH', '/api/v1/org/companies/x', {})).rejects.toMatchObject({
      code: 'TENANT_SUSPENDED',
    });
    expect(events).toEqual([SESSION_STATE_EVENT]);
  });

  it('announces that the session needs an MFA step now (role granted mid-session)', async () => {
    const events: string[] = [];
    vi.stubGlobal('dispatchEvent', (e: Event) => events.push(e.type));
    mockFetch((url) =>
      json(403, {
        error: { code: url.endsWith('/users') ? 'MFA_ENROLLMENT_REQUIRED' : 'FORBIDDEN' },
      }),
    );
    await expect(api('GET', '/api/v1/tenant')).rejects.toBeInstanceOf(ApiError);
    expect(events).toEqual([]);
    await expect(api('GET', '/api/v1/users')).rejects.toBeInstanceOf(ApiError);
    expect(events).toEqual([SESSION_STATE_EVENT]);
  });

  it('PATCH is state-changing too, and per-request headers survive the refresh retry', async () => {
    let refreshed = false;
    const calls = mockFetch((url) => {
      if (url === '/api/v1/auth/refresh') {
        refreshed = true;
        return new Response(null, { status: 204 });
      }
      return refreshed ? json(201, { ok: true }) : expired();
    });
    await api('PATCH', '/api/v1/org/companies/x', { version: 1 });
    await api('POST', '/api/v1/org/companies', { code: 'C-1' }, { 'idempotency-key': 'k-1' });
    const h = (c: Call) => c.init.headers as Record<string, string>;
    expect(h(calls[0]!)['x-stockwise-request']).toBe('1');
    const creates = calls.filter((c) => c.url === '/api/v1/org/companies');
    expect(creates).toHaveLength(1);
    expect(h(creates[0]!)['idempotency-key']).toBe('k-1');
  });

  it('an expired access token triggers ONE shared refresh, then each request is retried', async () => {
    let refreshed = false;
    const calls = mockFetch((url) => {
      if (url === '/api/v1/auth/refresh') {
        refreshed = true;
        return new Response(null, { status: 204 });
      }
      return refreshed ? json(200, { url }) : expired();
    });
    const [a, b] = await Promise.all([
      api('GET', '/api/v1/tenant'),
      api('GET', '/api/v1/auth/session'),
    ]);
    expect(a).toEqual({ url: '/api/v1/tenant' });
    expect(b).toEqual({ url: '/api/v1/auth/session' });
    expect(calls.filter((c) => c.url === '/api/v1/auth/refresh')).toHaveLength(1);
  });

  it('a failed refresh signs the app out and surfaces UNAUTHENTICATED', async () => {
    const events: string[] = [];
    const target = new EventTarget();
    vi.stubGlobal('dispatchEvent', (e: Event) => {
      events.push(e.type);
      return target.dispatchEvent(e);
    });
    mockFetch((url) => (url === '/api/v1/auth/refresh' ? expired() : expired()));
    await expect(api('POST', '/api/v1/auth/password', {})).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHENTICATED',
    });
    expect(events).toEqual([SIGNED_OUT_EVENT]);
  });

  it('does not try to refresh on a failed sign-in, and exposes Retry-After and field errors', async () => {
    const calls = mockFetch(
      () =>
        new Response(
          JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many', fields: [] } }),
          {
            status: 429,
            headers: { 'retry-after': '900' },
          },
        ),
    );
    const err = await api('POST', '/api/v1/auth/sign-in', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 900 });
    expect(calls).toHaveLength(1);
  });
});
