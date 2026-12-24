import type { FastifyInstance, LightMyRequestResponse } from 'fastify';

/**
 * A minimal browser for `app.inject`: keeps cookies like a real browser would (path scoping,
 * Max-Age=0 deletion) and sends the same-origin CSRF headers the SPA sends.
 */

export const TEST_ORIGIN = 'http://app.test';
export const SAME_ORIGIN = { origin: TEST_ORIGIN, 'x-stockwise-request': '1' } as const;

export interface ParsedCookie {
  name: string;
  value: string;
  attrs: Record<string, string | true>;
}

export function parseSetCookie(header: string): ParsedCookie {
  const [pair, ...rest] = header.split(';').map((p) => p.trim());
  const eq = pair!.indexOf('=');
  const attrs: Record<string, string | true> = {};
  for (const a of rest) {
    const i = a.indexOf('=');
    if (i < 0) attrs[a.toLowerCase()] = true;
    else attrs[a.slice(0, i).toLowerCase()] = a.slice(i + 1);
  }
  return { name: pair!.slice(0, eq), value: pair!.slice(eq + 1), attrs };
}

export function setCookies(res: LightMyRequestResponse): ParsedCookie[] {
  const raw = res.headers['set-cookie'];
  const list = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  return list.map(parseSetCookie);
}

export class Browser {
  private readonly jar = new Map<string, { value: string; path: string }>();

  /** Each browser gets its own documentation-range address unless one is given. */
  constructor(
    private readonly app: FastifyInstance,
    readonly remoteAddress = `198.51.100.${1 + Math.floor(Math.random() * 250)}`,
  ) {}

  cookie(name: string): string | undefined {
    return this.jar.get(name)?.value;
  }

  /** Copies this browser's cookies (an attacker who stole them). */
  cloneTo(other: Browser): void {
    for (const [k, v] of this.jar) other.jar.set(k, { ...v });
  }

  private cookieHeader(url: string): string | undefined {
    const path = url.split('?')[0]!;
    const pairs = [...this.jar]
      .filter(
        ([, c]) =>
          path === c.path ||
          path.startsWith(c.path.endsWith('/') ? c.path : `${c.path}/`) ||
          c.path === '/',
      )
      .map(([k, c]) => `${k}=${c.value}`);
    return pairs.length ? pairs.join('; ') : undefined;
  }

  async request(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT',
    url: string,
    payload?: unknown,
    headers: Record<string, string> = {},
  ): Promise<LightMyRequestResponse> {
    const cookie = this.cookieHeader(url);
    const res = await this.app.inject({
      method,
      url,
      remoteAddress: this.remoteAddress,
      headers: {
        ...(method === 'GET' ? {} : SAME_ORIGIN),
        'user-agent': 'vitest-browser/1.0',
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });
    for (const c of setCookies(res)) {
      const path = typeof c.attrs.path === 'string' ? c.attrs.path : '/';
      if (c.attrs['max-age'] === '0' || c.value === '') this.jar.delete(c.name);
      else this.jar.set(c.name, { value: c.value, path });
    }
    return res;
  }

  get(url: string, headers?: Record<string, string>) {
    return this.request('GET', url, undefined, headers);
  }

  post(url: string, payload?: unknown, headers?: Record<string, string>) {
    return this.request('POST', url, payload ?? {}, headers);
  }

  put(url: string, payload: unknown, headers?: Record<string, string>) {
    return this.request('PUT', url, payload, headers);
  }

  patch(url: string, payload: unknown, headers?: Record<string, string>) {
    return this.request('PATCH', url, payload, headers);
  }
}

export function errorCode(res: LightMyRequestResponse): string | undefined {
  try {
    return res.json<{ error?: { code?: string } }>().error?.code;
  } catch {
    return undefined;
  }
}
