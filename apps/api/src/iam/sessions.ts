import type { Kysely, Transaction } from 'kysely';
import type { Database, SessionAuthState } from '../db/schema.js';
import { hashToken, newOpaqueToken, OPAQUE_TOKEN } from './crypto.js';
import { SESSION_POLICY } from './policy.js';

/**
 * Session store (ADR-006, 08 §12.2). Server-side sessions with two opaque tokens; only their
 * SHA-256 digests are stored. Every request re-reads the session row (no cache), so a
 * revocation takes effect on the next request.
 */

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
}

export interface ActiveSession {
  id: string;
  identityId: string;
  state: SessionAuthState;
  mfaVerifiedAt: Date | null;
  activeTenantId: string | null;
  createdAt: Date;
  absoluteExpiresAt: Date;
}

type Db = Kysely<Database> | Transaction<Database>;

const min = (a: number, b: number) => new Date(Math.min(a, b));

/** Expiries for a token pair issued at `now`. Pending sign-in sessions get the short window. */
function expiries(now: Date, absolute: Date, state: SessionAuthState) {
  const t = now.getTime();
  const cap = absolute.getTime();
  if (state !== 'AUTHENTICATED') {
    const pending = min(t + SESSION_POLICY.pendingTimeoutMs, cap);
    return { accessExpiresAt: pending, refreshExpiresAt: pending };
  }
  return {
    accessExpiresAt: min(t + SESSION_POLICY.accessTtlMs, cap),
    refreshExpiresAt: min(t + SESSION_POLICY.idleTimeoutMs, cap),
  };
}

function newTokens(now: Date, absolute: Date, state: SessionAuthState): SessionTokens {
  return {
    accessToken: newOpaqueToken(),
    refreshToken: newOpaqueToken(),
    ...expiries(now, absolute, state),
  };
}

export async function createSession(
  db: Db,
  input: {
    identityId: string;
    state: SessionAuthState;
    now: Date;
    ip: string | null;
    userAgent: string | null;
    mfaVerifiedAt?: Date | null;
  },
): Promise<{ sessionId: string; tokens: SessionTokens }> {
  const absolute = new Date(input.now.getTime() + SESSION_POLICY.absoluteTimeoutMs);
  const tokens = newTokens(input.now, absolute, input.state);
  const row = await db
    .insertInto('iam.sessions')
    .values({
      identity_id: input.identityId,
      access_token_hash: hashToken(tokens.accessToken),
      access_expires_at: tokens.accessExpiresAt,
      refresh_token_hash: hashToken(tokens.refreshToken),
      refresh_expires_at: tokens.refreshExpiresAt,
      absolute_expires_at: absolute,
      auth_state: input.state,
      mfa_verified_at: input.mfaVerifiedAt ?? null,
      ip: input.ip,
      user_agent: input.userAgent?.slice(0, 512) ?? null,
      created_at: input.now,
      rotated_at: input.now,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { sessionId: row.id, tokens };
}

/**
 * Resolves an access token to a live session of an ACTIVE identity, or null. Expired,
 * revoked and unknown tokens are indistinguishable to the caller.
 */
export async function findSessionByAccessToken(
  db: Db,
  accessToken: string,
  now: Date,
): Promise<ActiveSession | null> {
  if (!OPAQUE_TOKEN.test(accessToken)) return null;
  const row = await db
    .selectFrom('iam.sessions as s')
    .innerJoin('iam.identities as i', 'i.id', 's.identity_id')
    .select([
      's.id',
      's.identity_id',
      's.auth_state',
      's.mfa_verified_at',
      's.active_tenant_id',
      's.created_at',
      's.absolute_expires_at',
    ])
    .where('s.access_token_hash', '=', hashToken(accessToken))
    .where('s.revoked_at', 'is', null)
    .where('s.access_expires_at', '>', now)
    .where('s.absolute_expires_at', '>', now)
    .where('i.status', '=', 'ACTIVE')
    .executeTakeFirst();
  return row ? toActive(row) : null;
}

function toActive(row: {
  id: string;
  identity_id: string;
  auth_state: SessionAuthState;
  mfa_verified_at: Date | null;
  active_tenant_id: string | null;
  created_at: Date;
  absolute_expires_at: Date;
}): ActiveSession {
  return {
    id: row.id,
    identityId: row.identity_id,
    state: row.auth_state,
    mfaVerifiedAt: row.mfa_verified_at,
    activeTenantId: row.active_tenant_id,
    createdAt: row.created_at,
    absoluteExpiresAt: row.absolute_expires_at,
  };
}

/**
 * Issues a fresh token pair for an existing session (used after every change of
 * authentication state, so a token captured before MFA never carries the upgraded session).
 */
export async function reissueTokens(
  tx: Transaction<Database>,
  session: ActiveSession,
  changes: {
    state?: SessionAuthState;
    mfaVerifiedAt?: Date | null;
    activeTenantId?: string | null;
  },
  now: Date,
): Promise<SessionTokens> {
  const state = changes.state ?? session.state;
  const tokens = newTokens(now, session.absoluteExpiresAt, state);
  await tx
    .updateTable('iam.sessions')
    .set({
      access_token_hash: hashToken(tokens.accessToken),
      access_expires_at: tokens.accessExpiresAt,
      refresh_token_hash: hashToken(tokens.refreshToken),
      refresh_expires_at: tokens.refreshExpiresAt,
      auth_state: state,
      rotated_at: now,
      ...(changes.mfaVerifiedAt !== undefined ? { mfa_verified_at: changes.mfaVerifiedAt } : {}),
      ...(changes.activeTenantId !== undefined ? { active_tenant_id: changes.activeTenantId } : {}),
    })
    .where('id', '=', session.id)
    .where('revoked_at', 'is', null)
    .execute();
  return tokens;
}

/** A rotated refresh token presented again within this window is a benign race (two tabs). */
export const REFRESH_REUSE_GRACE_MS = 20_000;

export type RefreshOutcome =
  | { kind: 'rotated'; session: ActiveSession; tokens: SessionTokens }
  | { kind: 'superseded' }
  | { kind: 'reuse_detected'; identityId: string }
  | { kind: 'invalid' };

/**
 * Refresh-token rotation (ADR-006). The presented token must be the session's current one;
 * it is retired and a new pair issued. A token that was already rotated means it was copied:
 * the session is revoked, unless the reuse falls inside a short grace window (two browser
 * tabs refreshing at once; the other tab's new cookies are already in the shared cookie jar,
 * so nothing is issued and the client just retries its request).
 */
export async function rotateRefreshToken(
  tx: Transaction<Database>,
  refreshToken: string,
  now: Date,
): Promise<RefreshOutcome> {
  if (!OPAQUE_TOKEN.test(refreshToken)) return { kind: 'invalid' };
  const digest = hashToken(refreshToken);
  const row = await tx
    .selectFrom('iam.sessions as s')
    .innerJoin('iam.identities as i', 'i.id', 's.identity_id')
    .select([
      's.id',
      's.identity_id',
      's.auth_state',
      's.mfa_verified_at',
      's.active_tenant_id',
      's.created_at',
      's.absolute_expires_at',
      's.refresh_expires_at',
      's.revoked_at',
      'i.status',
    ])
    .where('s.refresh_token_hash', '=', digest)
    .forUpdate('s')
    .executeTakeFirst();

  if (!row) {
    const old = await tx
      .selectFrom('iam.rotated_refresh_tokens as r')
      .innerJoin('iam.sessions as s', 's.id', 'r.session_id')
      .select(['r.session_id', 'r.rotated_at', 's.identity_id', 's.revoked_at'])
      .where('r.token_hash', '=', digest)
      .executeTakeFirst();
    if (!old) return { kind: 'invalid' };
    if (
      old.revoked_at === null &&
      now.getTime() - old.rotated_at.getTime() <= REFRESH_REUSE_GRACE_MS
    ) {
      return { kind: 'superseded' };
    }
    if (old.revoked_at === null) await revokeSession(tx, old.session_id, 'refresh_reuse', now);
    return { kind: 'reuse_detected', identityId: old.identity_id };
  }

  if (
    row.revoked_at !== null ||
    row.status !== 'ACTIVE' ||
    row.auth_state !== 'AUTHENTICATED' ||
    row.refresh_expires_at <= now ||
    row.absolute_expires_at <= now
  ) {
    return { kind: 'invalid' };
  }

  await tx
    .insertInto('iam.rotated_refresh_tokens')
    .values({ token_hash: digest, session_id: row.id, rotated_at: now })
    .execute();
  const session = toActive(row);
  const tokens = await reissueTokens(tx, session, {}, now);
  return { kind: 'rotated', session, tokens };
}

export async function revokeSession(
  db: Db,
  sessionId: string,
  reason: string,
  now: Date,
): Promise<void> {
  await db
    .updateTable('iam.sessions')
    .set({ revoked_at: now, revoked_reason: reason })
    .where('id', '=', sessionId)
    .where('revoked_at', 'is', null)
    .execute();
}

/**
 * Signs an identity out of one tenant (FR-IAM-05): every live session working in it ends.
 * Sessions in another tenant keep working; returns how many were revoked.
 */
export async function revokeTenantSessions(
  tx: Transaction<Database>,
  identityId: string,
  tenantId: string,
  reason: string,
  now: Date,
): Promise<number> {
  const r = await tx
    .updateTable('iam.sessions')
    .set({ revoked_at: now, revoked_reason: reason })
    .where('identity_id', '=', identityId)
    .where('active_tenant_id', '=', tenantId)
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  return Number(r.numUpdatedRows);
}

/**
 * IAM-06 for people who become Owner or Administrator while signed in without a second factor:
 * their live sessions go back to the enrollment step, so no request reaches data with the new
 * role before enrollment. No effect when a factor is already enrolled.
 */
export async function requireEnrollmentNow(
  tx: Transaction<Database>,
  identityId: string,
): Promise<void> {
  await tx
    .updateTable('iam.sessions')
    .set({ auth_state: 'MFA_ENROLLMENT_REQUIRED' })
    .where('identity_id', '=', identityId)
    .where('auth_state', '=', 'AUTHENTICATED')
    .where('revoked_at', 'is', null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('iam.totp_factors')
            .select('id')
            .where('identity_id', '=', identityId)
            .where('status', '=', 'ACTIVE'),
        ),
      ),
    )
    .execute();
}

/** Revokes every live session of an identity except `keepSessionId`; returns how many. */
export async function revokeIdentitySessions(
  db: Db,
  identityId: string,
  reason: string,
  now: Date,
  keepSessionId?: string,
): Promise<number> {
  let q = db
    .updateTable('iam.sessions')
    .set({ revoked_at: now, revoked_reason: reason })
    .where('identity_id', '=', identityId)
    .where('revoked_at', 'is', null);
  if (keepSessionId) q = q.where('id', '<>', keepSessionId);
  const res = await q.executeTakeFirst();
  return Number(res.numUpdatedRows);
}

/** Keeps the cookie lifetime honest: the session's own absolute expiry, in seconds. */
export function secondsUntil(date: Date, now: Date): number {
  return Math.max(0, Math.floor((date.getTime() - now.getTime()) / 1000));
}
