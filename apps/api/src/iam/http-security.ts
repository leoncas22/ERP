import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../kernel/errors.js';

/**
 * Browser-facing request security (ADR-006, 08 §12.2; strategy §2.4 cookies / CSRF / CORS).
 *
 * CSRF: every state-changing request (POST, PUT, PATCH, DELETE) must
 *   1. come from an allowed origin: `Origin`, or when absent the origin of `Referer`, must be in
 *      APP_ORIGINS; a request with neither is rejected;
 *   2. not be marked cross-site by the browser (`Sec-Fetch-Site`, when sent);
 *   3. carry the custom header `X-Stockwise-Request: 1`. A cross-origin page cannot add it
 *      without a CORS preflight, and the API never grants one.
 * This sits on top of SameSite=Strict cookies.
 *
 * CORS: the SPA and the API share one origin. The API never emits Access-Control-Allow-*
 * headers, so browsers refuse cross-origin reads and preflights.
 */

export const CSRF_HEADER = 'x-stockwise-request';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const u = new URL(value);
    return u.origin === 'null' ? null : u.origin;
  } catch {
    return null;
  }
}

export function csrfVerdict(
  req: Pick<FastifyRequest, 'method' | 'headers'>,
  allowedOrigins: ReadonlySet<string>,
): 'ok' | 'origin' | 'fetch_site' | 'header' {
  if (!UNSAFE.has(req.method)) return 'ok';
  const origin =
    originOf(req.headers.origin) ?? (req.headers.origin ? null : originOf(req.headers.referer));
  if (!origin || !allowedOrigins.has(origin)) return 'origin';
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin') return 'fetch_site';
  if (req.headers[CSRF_HEADER] !== '1') return 'header';
  return 'ok';
}

export function registerRequestSecurity(
  app: FastifyInstance,
  allowedOrigins: readonly string[],
): void {
  const allowed = new Set(allowedOrigins.map((o) => new URL(o).origin));
  app.addHook('onRequest', (req: FastifyRequest, _reply: FastifyReply, done) => {
    const verdict = csrfVerdict(req, allowed);
    if (verdict === 'ok') return done();
    req.log.warn({ check: verdict, method: req.method }, 'csrf: request rejected');
    done(new AppError('CSRF_REJECTED'));
  });
}
