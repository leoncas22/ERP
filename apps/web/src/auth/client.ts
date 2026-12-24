/**
 * Same-origin API client for authenticated calls (P0.4).
 *
 *   - Cookies only: session tokens live in HttpOnly cookies the SPA cannot read; nothing is
 *     stored in localStorage or JavaScript memory.
 *   - CSRF: every state-changing request sends `X-Stockwise-Request: 1` (the API also checks
 *     Origin and Sec-Fetch-Site).
 *   - Expired access token: one refresh, shared by every request that needs it in this tab,
 *     then the original request is retried once.
 */

export type SessionState =
  'MFA_PENDING' | 'MFA_ENROLLMENT_REQUIRED' | 'MFA_REENROLLMENT_REQUIRED' | 'AUTHENTICATED';

export interface Membership {
  tenantId: string;
  code: string;
  name: string;
  status: string;
}

export interface SessionInfo {
  state: SessionState;
  identity: { id: string; email: string; displayName: string; language: 'en' | 'id' };
  mfa: { enrolled: boolean; required: boolean; recoveryCodesRemaining: number | null };
  memberships: Membership[];
  activeTenant: Membership | null;
  /** Set for platform operators, who work in the platform console and in no tenant. */
  platformRole: 'PSA' | null;
  expiresAt: string;
}

export interface FieldError {
  field: string;
  code: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: FieldError[] = [],
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let language = 'en';
export function setApiLanguage(lang: string): void {
  language = lang;
}

/** Dispatched on `window` when the session could not be renewed (expired or revoked). */
export const SIGNED_OUT_EVENT = 'stockwise:signed-out';

/**
 * Dispatched when an answer shows that the session changed: it now needs an MFA step, e.g.
 * after the user became an Administrator, or the organization was suspended. The gate reloads
 * the session and shows what applies.
 */
export const SESSION_STATE_EVENT = 'stockwise:session-state';
const STATE_CODES = new Set(['MFA_REQUIRED', 'MFA_ENROLLMENT_REQUIRED', 'TENANT_SUSPENDED']);

let refreshing: Promise<boolean> | null = null;

async function refreshOnce(): Promise<boolean> {
  refreshing ??= fetch('/api/v1/auth/refresh', {
    method: 'POST',
    headers: { 'x-stockwise-request': '1' },
    cache: 'no-store',
  })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

async function send(
  method: string,
  path: string,
  body: unknown,
  extra: Record<string, string>,
): Promise<Response> {
  return fetch(path, {
    method,
    cache: 'no-store',
    headers: {
      accept: 'application/json',
      'accept-language': language,
      ...(method === 'GET' ? {} : { 'x-stockwise-request': '1' }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...extra,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function toError(res: Response): Promise<ApiError> {
  let code = 'REQUEST_ERROR';
  let message = res.statusText;
  let fields: FieldError[] = [];
  try {
    const b = (await res.json()) as {
      error?: { code?: string; message?: string; fields?: FieldError[] };
    };
    code = b.error?.code ?? code;
    message = b.error?.message ?? message;
    fields = b.error?.fields ?? [];
  } catch {
    // Non-JSON error (proxy or network layer): keep the status text.
  }
  const ra = Number(res.headers.get('retry-after'));
  return new ApiError(
    res.status,
    code,
    message,
    fields,
    Number.isFinite(ra) && ra > 0 ? ra : undefined,
  );
}

/**
 * Calls the API; throws ApiError on any non-2xx. Network failures become status 0. `headers`
 * carries per-request headers such as `Idempotency-Key` (API-03).
 */
export async function api<T = unknown>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  let res: Response;
  try {
    res = await send(method, path, body, headers);
    if (res.status === 401 && !path.startsWith('/api/v1/auth/sign-in')) {
      const code = (await res
        .clone()
        .json()
        .catch(() => ({}))) as { error?: { code?: string } };
      if (code.error?.code === 'UNAUTHENTICATED') {
        if (await refreshOnce()) res = await send(method, path, body, headers);
        else if (path !== '/api/v1/auth/session')
          globalThis.dispatchEvent?.(new Event(SIGNED_OUT_EVENT));
      }
    }
  } catch {
    throw new ApiError(0, 'NETWORK', 'Network error');
  }
  if (!res.ok) {
    const error = await toError(res);
    if (STATE_CODES.has(error.code)) globalThis.dispatchEvent?.(new Event(SESSION_STATE_EVENT));
    throw error;
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** The current session, or null when signed out. */
export async function loadSession(): Promise<SessionInfo | null> {
  try {
    const s = await api<SessionInfo | { state: 'SIGNED_OUT' }>('GET', '/api/v1/auth/session');
    return s.state === 'SIGNED_OUT' ? null : s;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}
