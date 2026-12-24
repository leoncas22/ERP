import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db/schema.js';
import { withTenantTransaction } from '../db/tenant-context.js';
import { AppError } from '../kernel/errors.js';
import { isUuid } from '../kernel/identity.js';
import { parseInput } from '../kernel/validation.js';
import type { Kysely } from 'kysely';
import { PASSWORD_MAX_LENGTH } from './password.js';
import type { AuthService, RequestMeta } from './service.js';
import { secondsUntil, type ActiveSession, type SessionTokens } from './sessions.js';

/**
 * Authentication HTTP adapter (P0.4). Cookies (ADR-006, strategy §2.4):
 *
 *   __Host-sw_session   access token   HttpOnly; Secure; SameSite=Strict; Path=/
 *                       (cookie kept for the idle window; the token inside is valid for the
 *                       short access lifetime only, enforced server-side)
 *   __Secure-sw_refresh refresh token  HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth/refresh
 *
 * Both are host-only (no Domain). `__Host-` additionally forbids Domain and requires Path=/.
 * Tokens never appear in response bodies, URLs or logs. Auth responses are `no-store`.
 */

export const ACCESS_COOKIE = '__Host-sw_session';
export const REFRESH_COOKIE = '__Secure-sw_refresh';
export const REFRESH_PATH = '/api/v1/auth/refresh';

declare module 'fastify' {
  interface FastifyRequest {
    authSession: ActiveSession | null;
  }
}

const base = { httpOnly: true, secure: true, sameSite: 'strict' as const };

function setTokens(reply: FastifyReply, tokens: SessionTokens, now: Date): void {
  // The cookie outlives the access token on purpose: an expired token then yields 401 (and the
  // SPA refreshes), while a browser with no cookie at all is plainly signed out.
  void reply.setCookie(ACCESS_COOKIE, tokens.accessToken, {
    ...base,
    path: '/',
    maxAge: secondsUntil(tokens.refreshExpiresAt, now),
  });
  void reply.setCookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...base,
    path: REFRESH_PATH,
    maxAge: secondsUntil(tokens.refreshExpiresAt, now),
  });
}

function clearTokens(reply: FastifyReply): void {
  void reply.clearCookie(ACCESS_COOKIE, { ...base, path: '/' });
  void reply.clearCookie(REFRESH_COOKIE, { ...base, path: REFRESH_PATH });
}

export function requestMeta(req: FastifyRequest): RequestMeta {
  const ua = req.headers['user-agent'];
  return {
    correlationId: req.id,
    ip: req.ip || null,
    userAgent: typeof ua === 'string' ? ua : null,
  };
}

/** The request's server-side session, or 401 (set by the auth onRequest hook). */
export function requireSession(req: FastifyRequest): ActiveSession {
  if (!req.authSession) throw new AppError('UNAUTHENTICATED');
  return req.authSession;
}

const Code = z.object({ code: z.string().min(1).max(64) }).strict();
const SignIn = z
  .object({
    email: z.string().min(3).max(254),
    password: z
      .string()
      .min(1)
      .max(PASSWORD_MAX_LENGTH * 4),
  })
  .strict();
const ChangePassword = z
  .object({
    currentPassword: z
      .string()
      .min(1)
      .max(PASSWORD_MAX_LENGTH * 4),
    newPassword: z
      .string()
      .min(1)
      .max(PASSWORD_MAX_LENGTH * 4),
    code: z.string().max(64).optional(),
  })
  .strict();
/** The token travels in the body only: never in a URL, where logs and history would keep it. */
const emailedToken = z.string().min(1).max(200);
const PreviewInvitation = z.object({ token: emailedToken }).strict();
const AcceptInvitation = z
  .object({
    token: emailedToken,
    account: z
      .object({
        displayName: z.string().trim().min(1).max(120),
        password: z
          .string()
          .min(1)
          .max(PASSWORD_MAX_LENGTH * 4),
        language: z.enum(['en', 'id']),
      })
      .strict()
      .optional(),
  })
  .strict();
const RequestPasswordReset = z.object({ email: z.string().min(3).max(254) }).strict();
const CompletePasswordReset = z
  .object({
    token: emailedToken,
    newPassword: z
      .string()
      .min(1)
      .max(PASSWORD_MAX_LENGTH * 4),
  })
  .strict();
const Preferences = z.object({ language: z.enum(['en', 'id']) }).strict();
const SelectTenant = z.object({ tenantId: z.string().refine(isUuid, 'invalid_format') }).strict();

export interface AuthRouteOptions {
  auth: AuthService;
  db: Kysely<Database>;
  now?: (() => Date) | undefined;
}

export function authRoutes(app: FastifyInstance, opts: AuthRouteOptions): void {
  const { auth } = opts;
  const now = opts.now ?? (() => new Date());

  app.decorateRequest('authSession', null);
  app.addHook('onRequest', async (req, reply) => {
    void reply.header('cache-control', 'no-store');
    req.authSession = await auth.authenticate(req.cookies[ACCESS_COOKIE]);
  });

  app.post('/auth/sign-in', async (req, reply) => {
    const body = parseInput(SignIn, req.body);
    // A new sign-in replaces any session this browser still holds.
    if (req.authSession) await auth.signOut(req.authSession, requestMeta(req));
    const result = await auth.signIn(body.email, body.password, requestMeta(req));
    setTokens(reply, result.tokens, now());
    return { state: result.state };
  });

  app.post('/auth/sign-out', async (req, reply) => {
    if (req.authSession) await auth.signOut(req.authSession, requestMeta(req));
    clearTokens(reply);
    return reply.code(204).send();
  });

  app.post('/auth/refresh', async (req, reply) => {
    const result = await auth.refresh(req.cookies[REFRESH_COOKIE], requestMeta(req));
    if (result === 'superseded') return reply.code(204).send();
    if (!result) {
      clearTokens(reply);
      throw new AppError('UNAUTHENTICATED');
    }
    setTokens(reply, result, now());
    return reply.code(204).send();
  });

  // No session cookie at all is the normal signed-out state, not an error.
  app.get('/auth/session', async (req) => {
    if (!req.authSession && !req.cookies[ACCESS_COOKIE]) return { state: 'SIGNED_OUT' };
    return auth.sessionInfo(requireSession(req));
  });

  app.post('/auth/mfa/verify', async (req, reply) => {
    const { code } = parseInput(Code, req.body);
    const result = await auth.verifyTotp(requireSession(req), code, requestMeta(req));
    setTokens(reply, result.tokens, now());
    return { state: result.state };
  });

  app.post('/auth/mfa/recovery', async (req, reply) => {
    const { code } = parseInput(Code, req.body);
    const result = await auth.useRecoveryCode(requireSession(req), code, requestMeta(req));
    setTokens(reply, result.tokens, now());
    return { state: result.state };
  });

  app.post('/auth/mfa/enrollment', async (req) => {
    const session = requireSession(req);
    const info = await auth.sessionInfo(session);
    return auth.startEnrollment(session, info.identity.email, requestMeta(req));
  });

  app.post('/auth/mfa/enrollment/confirm', async (req, reply) => {
    const { code } = parseInput(Code, req.body);
    const result = await auth.confirmEnrollment(requireSession(req), code, requestMeta(req));
    setTokens(reply, result.tokens, now());
    return { state: result.state, recoveryCodes: result.recoveryCodes };
  });

  app.post('/auth/mfa/recovery-codes', async (req) => {
    const { code } = parseInput(Code, req.body);
    return {
      recoveryCodes: await auth.regenerateRecoveryCodes(
        requireSession(req),
        code,
        requestMeta(req),
      ),
    };
  });

  app.post('/auth/password', async (req, reply) => {
    const body = parseInput(ChangePassword, req.body);
    const tokens = await auth.changePassword(requireSession(req), body, requestMeta(req));
    setTokens(reply, tokens, now());
    return reply.code(204).send();
  });

  app.post('/auth/tenant', async (req, reply) => {
    const { tenantId } = parseInput(SelectTenant, req.body);
    const tokens = await auth.selectTenant(
      requireSession(req),
      tenantId.toLowerCase(),
      requestMeta(req),
    );
    setTokens(reply, tokens, now());
    return reply.code(204).send();
  });

  // Public: possession of the emailed token is the authorization (10 §5).
  app.post('/auth/invitations/preview', async (req) => {
    const { token } = parseInput(PreviewInvitation, req.body);
    return auth.previewInvitation(token, requestMeta(req));
  });

  app.post('/auth/invitations/accept', async (req, reply) => {
    const body = parseInput(AcceptInvitation, req.body);
    const previous = req.authSession;
    const result = await auth.acceptInvitation(
      previous,
      body.token,
      body.account,
      requestMeta(req),
    );
    // A new account replaces whatever session this browser held.
    if (previous && result.newIdentity) await auth.signOut(previous, requestMeta(req));
    setTokens(reply, result.tokens, now());
    return { state: result.state };
  });

  // Public. Always the same answer, whether the account exists or not (FR-IAM-09).
  app.post('/auth/password-reset/request', async (req, reply) => {
    const { email } = parseInput(RequestPasswordReset, req.body);
    await auth.requestPasswordReset(email, requestMeta(req));
    return reply.code(204).send();
  });

  // Public: possession of the emailed link. No session is opened: the person signs in again.
  app.post('/auth/password-reset/complete', async (req, reply) => {
    const { token, newPassword } = parseInput(CompletePasswordReset, req.body);
    const { identityId } = await auth.completePasswordReset(token, newPassword, requestMeta(req));
    // The person's own sessions are gone; another account signed in here is signed out.
    if (req.authSession && req.authSession.identityId !== identityId) {
      await auth.signOut(req.authSession, requestMeta(req));
    }
    clearTokens(reply);
    return reply.code(204).send();
  });

  app.post('/auth/preferences', async (req, reply) => {
    const { language } = parseInput(Preferences, req.body);
    await auth.setLanguage(requireSession(req), language);
    return reply.code(204).send();
  });

  // First tenant-scoped read: the tenant context comes from the server-side session and a
  // re-verified ACTIVE membership, never from the request (BR-TEN-02, 08 §5.3 L2–L3).
  app.get('/tenant', async (req) => {
    const ctx = await auth.tenantContextFor(requireSession(req));
    return withTenantTransaction(opts.db, ctx, (tx) =>
      tx
        .selectFrom('tenancy.tenants')
        .select(['id', 'code', 'name', 'status', 'default_language as defaultLanguage'])
        .executeTakeFirstOrThrow(),
    );
  });
}
