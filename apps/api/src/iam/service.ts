import type { Kysely, Transaction } from 'kysely';
import {
  recordSecurityEvent,
  type SecurityActor,
  type SecurityEvent,
} from '../audit/security-events.js';
import type { AuditRequestContext } from '../audit/writer.js';
import { withIdentityTransaction } from '../db/identity-context.js';
import type { Database, PlatformRoleCode, SessionAuthState, TenantStatus } from '../db/schema.js';
import { establishTenantContext, withTenantTransaction } from '../db/tenant-context.js';
import { enqueueSystemJob } from '../jobs/enqueue.js';
import { AppError } from '../kernel/errors.js';
import type { SecurityNotice } from '../notifications/messages.js';
import {
  decryptSecret,
  encryptSecret,
  equalDigests,
  hashRecoveryCode,
  newRecoveryCode,
  newSalt,
  normalizeRecoveryCode,
  RECOVERY_CODE_COUNT,
  type SecretKeyring,
} from './crypto.js';
import {
  checkPasswordPolicy,
  hashPassword,
  passwordNeedsRehash,
  verifyAgainstDummy,
  verifyPassword,
} from './password.js';
import { assertTenantWritable } from '../tenancy/management.js';
import { identityEmail, notifySecurity } from './identity-mail.js';
import { consumeInvitation, findInvitation, type FoundInvitation } from './invitations.js';
import { consumeReset, findReset, insertResetRequest } from './password-reset.js';
import { platformRoleOf } from './platform-operators.js';
import type { RateLimitName } from './policy.js';
import type { AttemptLimiter } from './rate-limit.js';
import { holdsPrivilegedRole } from './role-assignments.js';
import {
  type ActiveSession,
  createSession,
  findSessionByAccessToken,
  reissueTokens,
  revokeIdentitySessions,
  revokeSession,
  rotateRefreshToken,
  type SessionTokens,
} from './sessions.js';
import { newTotpSecret, totpSecretBase32, totpUri, verifyTotp } from './totp.js';

/**
 * Authentication service (IAM module; FR-IAM-06/07, FR-MFA-01/02, NFR-SEC-04/05/07; ADR-006).
 *
 * Sign-in is a small state machine kept on the server-side session:
 *
 *   password ok ──► MFA_PENDING ──(TOTP)──────────────► AUTHENTICATED
 *            │                 └─(recovery code)─► MFA_REENROLLMENT_REQUIRED ─(new TOTP)─┐
 *            ├──► MFA_ENROLLMENT_REQUIRED (TO/TA, not enrolled) ─(TOTP enrolled)────────┤
 *            └──► AUTHENTICATED (no factor, not required)                               ▼
 *                                                                               AUTHENTICATED
 *
 * Only AUTHENTICATED sessions reach tenant data. Every state change issues new tokens.
 * Errors never say whether an account exists; failures are rate limited and audited.
 */

export interface RequestMeta extends AuditRequestContext {
  ip: string | null;
  userAgent: string | null;
}

export interface AuthDeps {
  db: Kysely<Database>;
  limiter: AttemptLimiter;
  keyring: SecretKeyring;
  now?: () => Date;
}

export interface SignInResult {
  state: SessionAuthState;
  tokens: SessionTokens;
}

/** What the accept screen may know: only the holder of the token (the mailbox) gets here. */
export interface InvitationPreview {
  tenantName: string;
  email: string;
  expiresAt: string;
  /** Whether to sign in or to create an account. */
  accountExists: boolean;
  /** A suggestion for the new account's name, when the inviter gave one. */
  displayName: string | null;
}

export interface NewAccount {
  displayName: string;
  password: string;
  language: 'en' | 'id';
}

export interface Enrollment {
  secret: string;
  uri: string;
}

export interface MembershipView {
  tenantId: string;
  code: string;
  name: string;
  status: TenantStatus;
}

export interface SessionInfo {
  state: SessionAuthState;
  identity: { id: string; email: string; displayName: string; language: 'en' | 'id' };
  mfa: { enrolled: boolean; required: boolean; recoveryCodesRemaining: number | null };
  memberships: MembershipView[];
  activeTenant: MembershipView | null;
  /** Platform operators have a console of their own and no tenant (P0.5e). */
  platformRole: PlatformRoleCode | null;
  expiresAt: string;
}

const anonymous: SecurityActor = { type: 'anonymous' };
const user = (id: string): SecurityActor => ({ type: 'user', id });

function rateLimited(
  retryAfterMs: number,
  code: 'RATE_LIMITED' | 'MFA_FACTOR_LOCKED' = 'RATE_LIMITED',
): AppError {
  return new AppError(code, { retryAfterSeconds: Math.ceil(retryAfterMs / 1000) });
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export class AuthService {
  private readonly db: Kysely<Database>;
  private readonly limiter: AttemptLimiter;
  private readonly keyring: SecretKeyring;
  private readonly now: () => Date;

  constructor(deps: AuthDeps) {
    this.db = deps.db;
    this.limiter = deps.limiter;
    this.keyring = deps.keyring;
    this.now = deps.now ?? (() => new Date());
  }

  private audit(
    db: Kysely<Database> | Transaction<Database>,
    actor: SecurityActor,
    meta: RequestMeta,
    event: SecurityEvent,
  ) {
    return recordSecurityEvent(db, actor, meta, event);
  }

  private async guard(
    name: RateLimitName,
    parts: string[],
    meta: RequestMeta,
    subjectId: string | null,
    action: string,
    code: 'RATE_LIMITED' | 'MFA_FACTOR_LOCKED' = 'RATE_LIMITED',
  ): Promise<void> {
    const d = await this.limiter.check(name, ...parts);
    if (!d.blocked) return;
    await this.audit(this.db, subjectId ? user(subjectId) : anonymous, meta, {
      action,
      outcome: 'failure',
      subjectId,
      metadata: { reason: 'rate_limited', limiter: name },
    });
    throw rateLimited(d.retryAfterMs, code);
  }

  /** Counts an attempt whatever its result; over the limit it is audited and refused. */
  private async take(
    name: RateLimitName,
    parts: string[],
    meta: RequestMeta,
    action: string,
    who?: { subjectId: string; tenantId: string | null },
  ): Promise<void> {
    const d = await this.limiter.take(name, ...parts);
    if (!d.blocked) return;
    await this.audit(this.db, who ? user(who.subjectId) : anonymous, meta, {
      action,
      outcome: 'failure',
      ...who,
      metadata: { reason: 'rate_limited', limiter: name },
    });
    throw rateLimited(d.retryAfterMs);
  }

  // ---- sign-in ------------------------------------------------------------------------

  async signIn(emailInput: string, password: string, meta: RequestMeta): Promise<SignInResult> {
    const email = normalizeEmail(emailInput);
    const ip = meta.ip ?? 'unknown';
    const action = 'iam.session.sign_in';

    await this.guard('loginIp', [ip], meta, null, action);
    await this.guard('loginAccountIp', [email, ip], meta, null, action);
    await this.guard('loginAccount', [email], meta, null, action);
    await this.limiter.fail('loginIp', ip);

    const identity = await this.db
      .selectFrom('iam.identities')
      .select(['id', 'password_hash', 'password_changed_at', 'status'])
      .where('email', '=', email)
      .executeTakeFirst();

    const ok = identity
      ? await verifyPassword(identity.password_hash, password)
      : await verifyAgainstDummy(password);

    if (!identity || !ok || identity.status !== 'ACTIVE') {
      await this.limiter.fail('loginAccountIp', email, ip);
      await this.limiter.fail('loginAccount', email);
      await this.audit(this.db, anonymous, meta, {
        action,
        outcome: 'failure',
        subjectId: identity?.id ?? null,
        metadata: identity
          ? { reason: ok ? 'identity_disabled' : 'invalid_password' }
          : { reason: 'unknown_account', attempted_email: email }, // RESTRICTED: masked by the policy,
      });
      throw new AppError('AUTH_INVALID_CREDENTIALS');
    }

    await this.limiter.reset('loginAccountIp', email, ip);
    await this.limiter.reset('loginAccount', email);
    const now = this.now();

    return withIdentityTransaction(this.db, identity.id, async (tx) => {
      // Locked and read again: a password reset or change that commits while this sign-in was
      // checking the old password must not leave a session behind.
      const current = await tx
        .selectFrom('iam.identities')
        .select('password_changed_at')
        .where('id', '=', identity.id)
        .where('status', '=', 'ACTIVE')
        .forNoKeyUpdate()
        .executeTakeFirst();
      if (current?.password_changed_at.getTime() !== identity.password_changed_at.getTime()) {
        throw new AppError('AUTH_INVALID_CREDENTIALS');
      }
      let rehashed = false;
      if (passwordNeedsRehash(identity.password_hash)) {
        await tx
          .updateTable('iam.identities')
          .set({ password_hash: await hashPassword(password), updated_at: now })
          .where('id', '=', identity.id)
          .execute();
        rehashed = true;
      }
      return this.openSession(tx, identity.id, meta, now, { rehashed });
    });
  }

  /** Starts a session for an identity that has just proved itself (identity context). */
  private async openSession(
    tx: Transaction<Database>,
    identityId: string,
    meta: RequestMeta,
    now: Date,
    metadata: Record<string, unknown>,
  ): Promise<SignInResult> {
    const enrolled = await this.hasActiveFactor(tx, identityId);
    const required = await this.mfaRequired(tx, identityId);
    const state: SessionAuthState = enrolled
      ? 'MFA_PENDING'
      : required
        ? 'MFA_ENROLLMENT_REQUIRED'
        : 'AUTHENTICATED';
    const created = await createSession(tx, {
      identityId,
      state,
      now,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    let tokens = created.tokens;
    let tenantId: string | null = null;
    if (state === 'AUTHENTICATED') {
      tenantId = await this.soleTenant(tx);
      if (tenantId) {
        const s = await this.sessionById(tx, created.sessionId);
        tokens = await reissueTokens(tx, s, { activeTenantId: tenantId }, now);
      }
    }
    await this.audit(tx, user(identityId), meta, {
      action: 'iam.session.sign_in',
      outcome: 'success',
      subjectId: identityId,
      tenantId,
      metadata: { state: state.toLowerCase(), ...metadata },
    });
    return { state, tokens };
  }

  // ---- invitations (FR-IAM-01/02) -------------------------------------------------------

  /** Per inviter and per tenant (P0.5 plan §4). Call after the permission check. */
  async countInvitation(session: ActiveSession, tenantId: string, meta: RequestMeta) {
    const who = { subjectId: session.identityId, tenantId };
    const action = 'iam.invitation.send';
    await this.take('inviteSender', [tenantId, session.identityId], meta, action, who);
    await this.take('inviteTenant', [tenantId], meta, action, who);
  }

  /** The same limits for an operator who invites Owners; a new tenant has no count yet. */
  async countOwnerInvitation(session: ActiveSession, tenantId: string | null, meta: RequestMeta) {
    const who = { subjectId: session.identityId, tenantId };
    const action = 'iam.invitation.send';
    await this.take('inviteSender', ['platform', session.identityId], meta, action, who);
    if (tenantId) await this.take('inviteTenant', [tenantId], meta, action, who);
  }

  /** One answer for unknown, used, replaced and expired links (US-IAM-06 AC2). */
  private async invalidLink(action: string, reason: string, meta: RequestMeta): Promise<never> {
    await this.audit(this.db, anonymous, meta, {
      action,
      outcome: 'failure',
      metadata: { reason },
    });
    throw new AppError('LINK_INVALID');
  }

  private invalidInvitation(meta: RequestMeta): Promise<never> {
    return this.invalidLink('iam.invitation.accept', 'invalid_invitation', meta);
  }

  private identityByEmail(email: string) {
    return this.db
      .selectFrom('iam.identities')
      .select('id')
      .where('email', '=', email)
      .executeTakeFirst();
  }

  /** What the accept screen shows. A wrong token counts as an accept attempt. */
  async previewInvitation(token: string, meta: RequestMeta): Promise<InvitationPreview> {
    const ip = meta.ip ?? 'unknown';
    await this.guard('inviteAccept', [ip], meta, null, 'iam.invitation.accept');
    const inv = await findInvitation(this.db, token, this.now());
    if (!inv) {
      await this.limiter.fail('inviteAccept', ip);
      return this.invalidInvitation(meta);
    }
    const tenant = await withTenantTransaction(this.db, this.invitedTenant(inv), (tx) =>
      tx.selectFrom('tenancy.tenants').select('name').executeTakeFirstOrThrow(),
    );
    return {
      tenantName: tenant.name,
      email: inv.email,
      expiresAt: inv.expiresAt.toISOString(),
      accountExists: (await this.identityByEmail(inv.email)) !== undefined,
      displayName: inv.inviteeName,
    };
  }

  private invitedTenant(inv: FoundInvitation) {
    return establishTenantContext(inv.tenantId, 'invitation-token');
  }

  /**
   * Accepts an invitation. Someone without an account sets a name, a password and a language;
   * the token proves the address. Someone with an account must be signed in to it, so one
   * person keeps one login and one second factor across tenants (FR-IAM-02).
   */
  async acceptInvitation(
    session: ActiveSession | null,
    token: string,
    account: NewAccount | undefined,
    meta: RequestMeta,
  ): Promise<SignInResult & { newIdentity: boolean }> {
    await this.take('inviteAccept', [meta.ip ?? 'unknown'], meta, 'iam.invitation.accept');
    const now = this.now();
    const inv = await findInvitation(this.db, token, now);
    if (!inv) return this.invalidInvitation(meta);
    const existing = await this.identityByEmail(inv.email);

    let identity: () => Promise<string>;
    let newId: string | null = null;
    const accept = (tx: Transaction<Database>) =>
      consumeInvitation(tx, { invitationId: inv.id, token, now, ctx: meta, identity });
    const inTenant = (fn: (tx: Transaction<Database>) => Promise<void>) =>
      withTenantTransaction(this.db, this.invitedTenant(inv), async (tx) => {
        await assertTenantWritable(tx, { activating: true });
        await fn(tx);
      }).catch((error: unknown) => {
        const e = error as { code?: unknown; constraint?: unknown };
        // Two invitations accepted at once: the account now exists, so the person signs in.
        if (e.code === '23505' && e.constraint === 'identities_email_key')
          throw new AppError('CONCURRENT_UPDATE');
        if (e.code === '23505' && e.constraint === 'memberships_identity_key')
          throw new AppError('LINK_INVALID');
        // A platform operator never belongs to a tenant (09 §5.15).
        if (e.constraint === 'member_not_platform_operator') throw new AppError('FORBIDDEN');
        throw error;
      });

    if (existing) {
      if (!session) throw new AppError('UNAUTHENTICATED');
      this.requireAuthenticated(session);
      if (session.identityId !== existing.id) throw new AppError('FORBIDDEN');
      identity = () => Promise.resolve(existing.id);
      await inTenant(accept);
      return withIdentityTransaction(this.db, existing.id, async (tx) => {
        const enrolled = await this.hasActiveFactor(tx, existing.id);
        const state: SessionAuthState =
          !enrolled && (await this.mfaRequired(tx, existing.id))
            ? 'MFA_ENROLLMENT_REQUIRED'
            : 'AUTHENTICATED';
        const tokens = await reissueTokens(
          tx,
          session,
          { state, activeTenantId: inv.tenantId },
          now,
        );
        return { state, tokens, newIdentity: false };
      });
    }

    if (!account) {
      throw new AppError('VALIDATION_FAILED', {
        fields: [
          { field: 'displayName', code: 'required' },
          { field: 'password', code: 'required' },
        ],
      });
    }
    const issue = checkPasswordPolicy(account.password, inv.email);
    if (issue) {
      throw new AppError('VALIDATION_FAILED', {
        fields: [{ field: 'password', code: `password_${issue}` }],
      });
    }
    const passwordHash = await hashPassword(account.password); // outside the transaction: slow
    await inTenant(async (tx) => {
      identity = async () => {
        const row = await tx
          .insertInto('iam.identities')
          .values({
            email: inv.email,
            display_name: account.displayName,
            password_hash: passwordHash,
            preferred_language: account.language,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        newId = row.id;
        await this.audit(tx, user(row.id), meta, {
          action: 'iam.identity.created',
          outcome: 'success',
          subjectId: row.id,
          tenantId: inv.tenantId,
          metadata: { reason: 'invitation_accepted' },
        });
        return row.id;
      };
      await accept(tx);
    });
    const id = newId as string | null;
    if (!id) throw new Error('invitation accepted without an identity');
    const opened = await withIdentityTransaction(this.db, id, (tx) =>
      this.openSession(tx, id, meta, now, { reason: 'invitation_accepted' }),
    );
    return { ...opened, newIdentity: true };
  }

  // ---- password reset (FR-IAM-09) --------------------------------------------------------

  /**
   * Queues a reset link. The account is not looked up here, but by the worker that sends the
   * email: so the answer, the statements and the duration cannot depend on whether it exists
   * (d-1). Past the per-address limit the answer is the same as well, and nothing is sent.
   */
  async requestPasswordReset(emailInput: string, meta: RequestMeta): Promise<void> {
    const email = normalizeEmail(emailInput);
    const action = 'iam.password_reset.requested';
    await this.take('passwordResetIp', [meta.ip ?? 'unknown'], meta, action);
    const { blocked } = await this.limiter.take('passwordResetAccount', email);
    await this.db.transaction().execute(async (tx) => {
      if (!blocked) {
        const requestId = await insertResetRequest(tx, email, this.now());
        await enqueueSystemJob(
          tx,
          identityEmail,
          { kind: 'password_reset', requestId },
          { correlationId: meta.correlationId },
        );
      }
      await this.audit(tx, anonymous, meta, {
        action,
        outcome: blocked ? 'failure' : 'success',
        metadata: {
          attempted_email: email, // RESTRICTED: masked by the policy
          ...(blocked ? { reason: 'rate_limited', limiter: 'passwordResetAccount' } : {}),
        },
      });
    });
  }

  /**
   * Sets a new password with an emailed link (d-2, d-3). Every session of the person ends and
   * none is opened: they sign in again, with their second factor when they have one.
   */
  async completePasswordReset(
    token: string,
    newPassword: string,
    meta: RequestMeta,
  ): Promise<{ identityId: string }> {
    const action = 'iam.identity.password_reset';
    const ip = meta.ip ?? 'unknown';
    await this.take('passwordResetComplete', [ip], meta, action);
    const reset = await findReset(this.db, token, this.now());
    if (!reset) return this.invalidLink(action, 'invalid_link', meta);
    const issue = checkPasswordPolicy(newPassword, reset.email);
    if (issue) {
      throw new AppError('VALIDATION_FAILED', {
        fields: [{ field: 'newPassword', code: `password_${issue}` }],
      });
    }
    const hash = await hashPassword(newPassword); // outside the transaction: slow
    const { identityId } = reset;
    const done = await withIdentityTransaction(this.db, identityId, async (tx) => {
      const now = this.now();
      if (!(await consumeReset(tx, reset, token, now))) return false;
      await tx
        .updateTable('iam.identities')
        .set({ password_hash: hash, password_changed_at: now, updated_at: now })
        .where('id', '=', identityId)
        .execute();
      const revoked = await revokeIdentitySessions(tx, identityId, 'password_reset', now);
      await this.audit(tx, user(identityId), meta, {
        action,
        outcome: 'success',
        subjectId: identityId,
        metadata: { sessions_revoked: revoked },
      });
      await notifySecurity(tx, identityId, 'password_reset', {
        correlationId: meta.correlationId,
        at: now,
      });
      return true;
    });
    if (!done) return this.invalidLink(action, 'invalid_link', meta);
    // Failed guesses at the old password no longer matter; the second factor's limits stay.
    await this.limiter.reset('loginAccountIp', reset.email, ip);
    await this.limiter.reset('loginAccount', reset.email);
    return { identityId };
  }

  /** The session behind an access token, or null (expired, revoked, unknown, disabled). */
  async authenticate(accessToken: string | undefined): Promise<ActiveSession | null> {
    if (!accessToken) return null;
    return findSessionByAccessToken(this.db, accessToken, this.now());
  }

  async refresh(
    refreshToken: string | undefined,
    meta: RequestMeta,
  ): Promise<SessionTokens | 'superseded' | null> {
    if (!refreshToken) return null;
    const now = this.now();
    const outcome = await this.db
      .transaction()
      .execute((tx) => rotateRefreshToken(tx, refreshToken, now));
    if (outcome.kind === 'reuse_detected') {
      await this.audit(this.db, anonymous, meta, {
        action: 'iam.session.refresh_reused',
        outcome: 'failure',
        subjectId: outcome.identityId,
        metadata: { reason: 'rotated_token_reused', sessions_revoked: 1 },
      });
      return null;
    }
    if (outcome.kind === 'superseded') return 'superseded';
    if (outcome.kind === 'invalid') return null;
    return outcome.tokens;
  }

  async signOut(session: ActiveSession, meta: RequestMeta): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await revokeSession(tx, session.id, 'sign_out', this.now());
      await this.audit(tx, user(session.identityId), meta, {
        action: 'iam.session.signed_out',
        outcome: 'success',
        subjectId: session.identityId,
        tenantId: session.activeTenantId,
      });
    });
  }

  // ---- second factor --------------------------------------------------------------------

  async verifyTotp(session: ActiveSession, code: string, meta: RequestMeta): Promise<SignInResult> {
    if (session.state !== 'MFA_PENDING') throw new AppError('REQUEST_ERROR', { status: 409 });
    const action = 'iam.mfa.verified';
    await this.guard('totp', [session.identityId], meta, session.identityId, action);
    const now = this.now();
    const result = await withIdentityTransaction(this.db, session.identityId, async (tx) => {
      const step = await this.consumeTotp(tx, session.identityId, 'ACTIVE', code, now);
      if (step === null) return null;
      const tenantId = await this.soleTenant(tx);
      const tokens = await reissueTokens(
        tx,
        session,
        {
          state: 'AUTHENTICATED',
          mfaVerifiedAt: now,
          ...(tenantId ? { activeTenantId: tenantId } : {}),
        },
        now,
      );
      await this.audit(tx, user(session.identityId), meta, {
        action,
        outcome: 'success',
        subjectId: session.identityId,
        tenantId,
        metadata: { method: 'authenticator' },
      });
      return { state: 'AUTHENTICATED' as const, tokens };
    });
    if (!result) return this.codeFailure('totp', session, meta, action);
    await this.limiter.reset('totp', session.identityId);
    return result;
  }

  async useRecoveryCode(
    session: ActiveSession,
    code: string,
    meta: RequestMeta,
  ): Promise<SignInResult> {
    if (session.state !== 'MFA_PENDING') throw new AppError('REQUEST_ERROR', { status: 409 });
    const action = 'iam.mfa.recovery_code_used';
    await this.guard(
      'recovery',
      [session.identityId],
      meta,
      session.identityId,
      action,
      'MFA_FACTOR_LOCKED',
    );
    const now = this.now();
    const normalized = normalizeRecoveryCode(code);
    const result = normalized
      ? await withIdentityTransaction(this.db, session.identityId, async (tx) => {
          const codes = await tx
            .selectFrom('iam.recovery_codes')
            .select(['id', 'salt', 'code_hash'])
            .where('identity_id', '=', session.identityId)
            .where('used_at', 'is', null)
            .forUpdate()
            .execute();
          // Compare against every unused code (constant work per attempt).
          let match: string | null = null;
          for (const c of codes) {
            if (equalDigests(hashRecoveryCode(normalized, c.salt), c.code_hash)) match = c.id;
          }
          if (!match) return null;
          await tx
            .updateTable('iam.recovery_codes')
            .set({ used_at: now })
            .where('id', '=', match)
            .execute();
          const tokens = await reissueTokens(
            tx,
            session,
            { state: 'MFA_REENROLLMENT_REQUIRED', mfaVerifiedAt: now },
            now,
          );
          await this.audit(tx, user(session.identityId), meta, {
            action,
            outcome: 'success',
            subjectId: session.identityId,
            metadata: { method: 'recovery_code', codes_remaining: codes.length - 1 },
          });
          await this.notify(tx, session, 'recovery_used', meta, now);
          return { state: 'MFA_REENROLLMENT_REQUIRED' as const, tokens };
        })
      : null;
    if (!result) return this.codeFailure('recovery', session, meta, action);
    await this.limiter.reset('recovery', session.identityId);
    return result;
  }

  private async codeFailure(
    name: 'totp' | 'recovery',
    session: ActiveSession,
    meta: RequestMeta,
    action: string,
  ): Promise<never> {
    await this.limiter.fail(name, session.identityId);
    await this.audit(this.db, user(session.identityId), meta, {
      action,
      outcome: 'failure',
      subjectId: session.identityId,
      metadata: { reason: 'invalid_code' },
    });
    if (name === 'recovery') {
      const d = await this.limiter.check('recovery', session.identityId);
      if (d.blocked) {
        await withIdentityTransaction(this.db, session.identityId, async (tx) => {
          await this.audit(tx, user(session.identityId), meta, {
            action: 'iam.mfa.factor_locked',
            outcome: 'failure',
            subjectId: session.identityId,
            metadata: { reason: 'too_many_recovery_attempts' },
          });
          await this.notify(tx, session, 'recovery_locked', meta, this.now());
        });
        throw rateLimited(d.retryAfterMs, 'MFA_FACTOR_LOCKED');
      }
    }
    throw new AppError('MFA_CODE_INVALID');
  }

  /**
   * Verifies a TOTP code against the identity's factor of `status` and records its time step
   * atomically, so the same code can never be accepted twice (replay protection).
   */
  private async consumeTotp(
    tx: Transaction<Database>,
    identityId: string,
    status: 'ACTIVE' | 'PENDING',
    code: string,
    now: Date,
  ): Promise<number | null> {
    const factor = await tx
      .selectFrom('iam.totp_factors')
      .select(['id', 'key_id', 'secret_encrypted', 'last_used_step'])
      .where('identity_id', '=', identityId)
      .where('status', '=', status)
      .forUpdate()
      .executeTakeFirst();
    if (!factor) return null;
    const secret = decryptSecret(this.keyring, factor.key_id, factor.secret_encrypted, identityId);
    const last = factor.last_used_step === null ? null : Number(factor.last_used_step);
    const step = verifyTotp(secret, code, now.getTime(), last);
    secret.fill(0);
    if (step === null) return null;
    await tx
      .updateTable('iam.totp_factors')
      .set({ last_used_step: step })
      .where('id', '=', factor.id)
      .execute();
    return step;
  }

  // ---- enrollment and recovery codes ----------------------------------------------------

  async startEnrollment(
    session: ActiveSession,
    accountLabel: string,
    meta: RequestMeta,
  ): Promise<Enrollment> {
    const now = this.now();
    return this.db.transaction().execute(async (tx) => {
      if (session.state === 'MFA_PENDING') throw new AppError('MFA_REQUIRED');
      if (
        session.state === 'AUTHENTICATED' &&
        (await this.hasActiveFactor(tx, session.identityId))
      ) {
        throw new AppError('MFA_ALREADY_ENROLLED');
      }
      await tx
        .deleteFrom('iam.totp_factors')
        .where('identity_id', '=', session.identityId)
        .where('status', '=', 'PENDING')
        .execute();
      const secret = newTotpSecret();
      const sealed = encryptSecret(this.keyring, secret, session.identityId);
      await tx
        .insertInto('iam.totp_factors')
        .values({
          identity_id: session.identityId,
          status: 'PENDING',
          key_id: sealed.keyId,
          secret_encrypted: sealed.data,
          created_at: now,
        })
        .execute();
      await this.audit(tx, user(session.identityId), meta, {
        action: 'iam.mfa.enrollment_started',
        outcome: 'success',
        subjectId: session.identityId,
      });
      const out = { secret: totpSecretBase32(secret), uri: totpUri(secret, accountLabel) };
      secret.fill(0);
      return out;
    });
  }

  /**
   * Confirms the pending factor with a code from the authenticator. Replaces any previous
   * factor, issues a new set of 10 recovery codes (shown once), signs out every other session
   * of the identity and upgrades this one to AUTHENTICATED.
   */
  async confirmEnrollment(
    session: ActiveSession,
    code: string,
    meta: RequestMeta,
  ): Promise<SignInResult & { recoveryCodes: string[] }> {
    if (session.state === 'MFA_PENDING') throw new AppError('MFA_REQUIRED');
    const action = 'iam.mfa.enrolled';
    await this.guard('totp', [session.identityId], meta, session.identityId, action);
    const now = this.now();
    const result = await withIdentityTransaction(this.db, session.identityId, async (tx) => {
      const step = await this.consumeTotp(tx, session.identityId, 'PENDING', code, now);
      if (step === null) return null;
      await tx
        .deleteFrom('iam.totp_factors')
        .where('identity_id', '=', session.identityId)
        .where('status', '=', 'ACTIVE')
        .execute();
      await tx
        .updateTable('iam.totp_factors')
        .set({ status: 'ACTIVE', confirmed_at: now })
        .where('identity_id', '=', session.identityId)
        .where('status', '=', 'PENDING')
        .execute();
      const recoveryCodes = await this.replaceRecoveryCodes(tx, session.identityId, now);
      const revoked = await revokeIdentitySessions(
        tx,
        session.identityId,
        'mfa_enrolled',
        now,
        session.id,
      );
      const tenantId = session.activeTenantId ?? (await this.soleTenant(tx));
      const tokens = await reissueTokens(
        tx,
        session,
        {
          state: 'AUTHENTICATED',
          mfaVerifiedAt: now,
          ...(tenantId ? { activeTenantId: tenantId } : {}),
        },
        now,
      );
      await this.audit(tx, user(session.identityId), meta, {
        action,
        outcome: 'success',
        subjectId: session.identityId,
        tenantId,
        metadata: { codes_issued: RECOVERY_CODE_COUNT, sessions_revoked: revoked },
      });
      const replaced = session.state === 'MFA_REENROLLMENT_REQUIRED';
      await this.notify(tx, session, replaced ? 'factor_replaced' : 'factor_enrolled', meta, now);
      return { state: 'AUTHENTICATED' as const, tokens, recoveryCodes };
    });
    if (!result) return this.codeFailure('totp', session, meta, action);
    await this.limiter.reset('totp', session.identityId);
    return result;
  }

  /** Step-up with a current TOTP code; the previous set stops working immediately. */
  async regenerateRecoveryCodes(
    session: ActiveSession,
    code: string,
    meta: RequestMeta,
  ): Promise<string[]> {
    this.requireAuthenticated(session);
    const action = 'iam.mfa.recovery_codes_regenerated';
    await this.guard('totp', [session.identityId], meta, session.identityId, action);
    const now = this.now();
    const codes = await withIdentityTransaction(this.db, session.identityId, async (tx) => {
      const step = await this.consumeTotp(tx, session.identityId, 'ACTIVE', code, now);
      if (step === null) return null;
      const fresh = await this.replaceRecoveryCodes(tx, session.identityId, now);
      await this.audit(tx, user(session.identityId), meta, {
        action,
        outcome: 'success',
        subjectId: session.identityId,
        tenantId: session.activeTenantId,
        metadata: { codes_issued: RECOVERY_CODE_COUNT },
      });
      await this.notify(tx, session, 'recovery_renewed', meta, now);
      return fresh;
    });
    if (!codes) return this.codeFailure('totp', session, meta, action);
    await this.limiter.reset('totp', session.identityId);
    return codes;
  }

  private async replaceRecoveryCodes(
    tx: Transaction<Database>,
    identityId: string,
    now: Date,
  ): Promise<string[]> {
    await tx.deleteFrom('iam.recovery_codes').where('identity_id', '=', identityId).execute();
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
    await tx
      .insertInto('iam.recovery_codes')
      .values(
        codes.map((c) => {
          const salt = newSalt();
          return {
            identity_id: identityId,
            salt,
            code_hash: hashRecoveryCode(normalizeRecoveryCode(c)!, salt),
            created_at: now,
          };
        }),
      )
      .execute();
    return codes;
  }

  // ---- password -------------------------------------------------------------------------

  /**
   * Changes the password. Needs the current password and, when a factor is enrolled, a
   * current TOTP code (step-up). All other sessions are signed out (NFR-SEC-05).
   */
  async changePassword(
    session: ActiveSession,
    input: { currentPassword: string; newPassword: string; code?: string | undefined },
    meta: RequestMeta,
  ): Promise<SessionTokens> {
    this.requireAuthenticated(session);
    const action = 'iam.identity.password_changed';
    await this.guard('passwordChange', [session.identityId], meta, session.identityId, action);
    const identity = await this.db
      .selectFrom('iam.identities')
      .select(['email', 'password_hash'])
      .where('id', '=', session.identityId)
      .executeTakeFirstOrThrow();

    if (!(await verifyPassword(identity.password_hash, input.currentPassword))) {
      await this.limiter.fail('passwordChange', session.identityId);
      await this.audit(this.db, user(session.identityId), meta, {
        action,
        outcome: 'failure',
        subjectId: session.identityId,
        metadata: { reason: 'invalid_password' },
      });
      throw new AppError('AUTH_INVALID_CREDENTIALS');
    }
    const issue = checkPasswordPolicy(input.newPassword, identity.email);
    if (issue) {
      throw new AppError('VALIDATION_FAILED', {
        fields: [{ field: 'newPassword', code: `password_${issue}` }],
      });
    }
    if (input.newPassword.normalize('NFKC') === input.currentPassword.normalize('NFKC')) {
      throw new AppError('VALIDATION_FAILED', {
        fields: [{ field: 'newPassword', code: 'password_unchanged' }],
      });
    }
    const hash = await hashPassword(input.newPassword);
    const now = this.now();
    const tokens = await withIdentityTransaction(this.db, session.identityId, async (tx) => {
      if (await this.hasActiveFactor(tx, session.identityId)) {
        const step = await this.consumeTotp(
          tx,
          session.identityId,
          'ACTIVE',
          input.code ?? '',
          now,
        );
        if (step === null) return null;
      }
      await tx
        .updateTable('iam.identities')
        .set({ password_hash: hash, password_changed_at: now, updated_at: now })
        .where('id', '=', session.identityId)
        .execute();
      const revoked = await revokeIdentitySessions(
        tx,
        session.identityId,
        'password_changed',
        now,
        session.id,
      );
      const fresh = await reissueTokens(tx, session, {}, now);
      await this.audit(tx, user(session.identityId), meta, {
        action,
        outcome: 'success',
        subjectId: session.identityId,
        tenantId: session.activeTenantId,
        metadata: { sessions_revoked: revoked },
      });
      await this.notify(tx, session, 'password_changed', meta, now);
      return fresh;
    });
    if (!tokens) return this.codeFailure('totp', session, meta, action);
    await this.limiter.reset('passwordChange', session.identityId);
    return tokens;
  }

  // ---- tenant selection and context -----------------------------------------------------

  /**
   * Selects the active tenant (FR-IAM-07). The tenant id from the client is only a selector:
   * it must match an ACTIVE membership of the session's identity, read under that identity's
   * context. Anything else is NOT_FOUND, so foreign tenant ids are not confirmed to exist.
   */
  async selectTenant(
    session: ActiveSession,
    tenantId: string,
    meta: RequestMeta,
  ): Promise<SessionTokens> {
    this.requireAuthenticated(session);
    const now = this.now();
    return withIdentityTransaction(this.db, session.identityId, async (tx) => {
      const m = await tx
        .selectFrom('iam.memberships')
        .select('tenant_id')
        .where('tenant_id', '=', tenantId)
        .where('identity_id', '=', session.identityId)
        .where('status', '=', 'ACTIVE')
        .executeTakeFirst();
      if (!m) throw new AppError('NOT_FOUND');
      const tokens = await reissueTokens(tx, session, { activeTenantId: m.tenant_id }, now);
      await this.audit(tx, user(session.identityId), meta, {
        action: 'iam.session.tenant_selected',
        outcome: 'success',
        subjectId: session.identityId,
        tenantId: m.tenant_id,
      });
      return tokens;
    });
  }

  /**
   * The tenant context of a request (08 §5.3 L3). Requires a fully authenticated session with
   * a selected tenant whose membership is still ACTIVE: disabling a membership takes effect on
   * the very next request (IAM-05), because nothing is cached.
   */
  async tenantContextFor(session: ActiveSession) {
    this.requireAuthenticated(session);
    if (!session.activeTenantId) {
      // AZ-09: for an operator there is no tenant to choose, so tenant data does not exist.
      if (await platformRoleOf(this.db, session.identityId)) throw new AppError('NOT_FOUND');
      throw new AppError('TENANT_SELECTION_REQUIRED');
    }
    const tenantId = session.activeTenantId;
    const ok = await withIdentityTransaction(this.db, session.identityId, (tx) =>
      tx
        .selectFrom('iam.memberships')
        .select('id')
        .where('tenant_id', '=', tenantId)
        .where('identity_id', '=', session.identityId)
        .where('status', '=', 'ACTIVE')
        .executeTakeFirst(),
    );
    if (!ok) throw new AppError('TENANT_SELECTION_REQUIRED');
    return establishTenantContext(tenantId, 'verified-membership');
  }

  async sessionInfo(session: ActiveSession): Promise<SessionInfo> {
    const base = await withIdentityTransaction(this.db, session.identityId, async (tx) => {
      const identity = await tx
        .selectFrom('iam.identities')
        .select(['id', 'email', 'display_name', 'preferred_language'])
        .where('id', '=', session.identityId)
        .executeTakeFirstOrThrow();
      const memberships = await tx
        .selectFrom('iam.memberships')
        .select('tenant_id')
        .where('identity_id', '=', session.identityId)
        .where('status', '=', 'ACTIVE')
        .execute();
      const enrolled = await this.hasActiveFactor(tx, session.identityId);
      const required = await this.mfaRequired(tx, session.identityId);
      const remaining = enrolled
        ? Number(
            (
              await tx
                .selectFrom('iam.recovery_codes')
                .select((eb) => eb.fn.countAll<string>().as('n'))
                .where('identity_id', '=', session.identityId)
                .where('used_at', 'is', null)
                .executeTakeFirstOrThrow()
            ).n,
          )
        : null;
      return {
        identity,
        tenantIds: memberships.map((m) => m.tenant_id),
        enrolled,
        required,
        remaining,
      };
    });

    // Tenant names are read inside each tenant's own context (registry RLS), after the
    // membership was verified above. Tenant data is only shown to AUTHENTICATED sessions.
    const memberships: MembershipView[] = [];
    if (session.state === 'AUTHENTICATED') {
      for (const tenantId of base.tenantIds) {
        const t = await withTenantTransaction(
          this.db,
          establishTenantContext(tenantId, 'verified-membership'),
          (tx) =>
            tx
              .selectFrom('tenancy.tenants')
              .select(['id', 'code', 'name', 'status'])
              .executeTakeFirstOrThrow(),
        );
        memberships.push({ tenantId: t.id, code: t.code, name: t.name, status: t.status });
      }
      memberships.sort((a, b) => a.name.localeCompare(b.name));
    }
    return {
      state: session.state,
      identity: {
        id: base.identity.id,
        email: base.identity.email,
        displayName: base.identity.display_name,
        language: base.identity.preferred_language,
      },
      mfa: {
        enrolled: base.enrolled,
        required: base.required,
        recoveryCodesRemaining: base.remaining,
      },
      memberships,
      activeTenant: memberships.find((m) => m.tenantId === session.activeTenantId) ?? null,
      platformRole:
        session.state === 'AUTHENTICATED'
          ? await platformRoleOf(this.db, session.identityId)
          : null,
      expiresAt: session.absoluteExpiresAt.toISOString(),
    };
  }

  // ---- platform operators (P0.5e) --------------------------------------------------------

  /**
   * The operator behind a session, or null for everybody else. Needs a finished sign-in with a
   * second factor (BR-TEN-07, IAM-06). The role is read on every call.
   */
  async platformRole(session: ActiveSession): Promise<PlatformRoleCode | null> {
    this.requireAuthenticated(session);
    const role = await platformRoleOf(this.db, session.identityId);
    if (role && !session.mfaVerifiedAt) throw new AppError('MFA_REQUIRED');
    return role;
  }

  /** A fresh authenticator code for one sensitive action (P0.5 plan §4). Used up either way. */
  async stepUp(session: ActiveSession, code: string, meta: RequestMeta): Promise<void> {
    this.requireAuthenticated(session);
    const action = 'iam.mfa.step_up';
    await this.guard('totp', [session.identityId], meta, session.identityId, action);
    const ok = await withIdentityTransaction(this.db, session.identityId, async (tx) => {
      const step = await this.consumeTotp(tx, session.identityId, 'ACTIVE', code, this.now());
      if (step === null) return false;
      await this.audit(tx, user(session.identityId), meta, {
        action,
        outcome: 'success',
        subjectId: session.identityId,
        metadata: { method: 'authenticator' },
      });
      return true;
    });
    if (!ok) return this.codeFailure('totp', session, meta, action);
    await this.limiter.reset('totp', session.identityId);
  }

  /** FR-IAM-10: the user's UI language, kept on the global identity. */
  async setLanguage(session: ActiveSession, language: 'en' | 'id'): Promise<void> {
    await this.db
      .updateTable('iam.identities')
      .set({ preferred_language: language, updated_at: this.now() })
      .where('id', '=', session.identityId)
      .execute();
  }

  // ---- helpers --------------------------------------------------------------------------

  private notify(
    tx: Transaction<Database>,
    session: ActiveSession,
    notice: SecurityNotice,
    meta: RequestMeta,
    at: Date,
  ): Promise<void> {
    return notifySecurity(tx, session.identityId, notice, {
      correlationId: meta.correlationId,
      at,
    });
  }

  private requireAuthenticated(session: ActiveSession): void {
    if (session.state === 'AUTHENTICATED') return;
    throw new AppError(
      session.state === 'MFA_PENDING' ? 'MFA_REQUIRED' : 'MFA_ENROLLMENT_REQUIRED',
    );
  }

  private async hasActiveFactor(tx: Transaction<Database>, identityId: string): Promise<boolean> {
    const f = await tx
      .selectFrom('iam.totp_factors')
      .select('id')
      .where('identity_id', '=', identityId)
      .where('status', '=', 'ACTIVE')
      .executeTakeFirst();
    return f !== undefined;
  }

  /**
   * IAM-06: MFA is mandatory for platform operators, and for Tenant Owners and Administrators:
   * an ACTIVE membership with a TO or TA assignment in any tenant (09 §5.11).
   * Must run inside withIdentityTransaction: RLS shows only the identity's own memberships and
   * the assignments of those memberships.
   */
  private async mfaRequired(tx: Transaction<Database>, identityId: string): Promise<boolean> {
    if (await platformRoleOf(tx, identityId)) return true;
    if (await holdsPrivilegedRole(tx)) return true;
    // FR-IAM-06: a tenant can require it from everyone. RLS shows the settings of the
    // identity's own ACTIVE tenants only. Read at sign-in, so it applies from the next one.
    const t = await tx
      .selectFrom('tenancy.tenant_security_settings')
      .select('tenant_id')
      .where('mfa_required_all', '=', true)
      .executeTakeFirst();
    return t !== undefined;
  }

  /** The tenant to select automatically: the only ACTIVE membership, if there is exactly one. */
  private async soleTenant(tx: Transaction<Database>): Promise<string | null> {
    const rows = await tx
      .selectFrom('iam.memberships')
      .select('tenant_id')
      .where('status', '=', 'ACTIVE')
      .limit(2)
      .execute();
    return rows.length === 1 ? rows[0]!.tenant_id : null;
  }

  private async sessionById(tx: Transaction<Database>, id: string): Promise<ActiveSession> {
    const r = await tx
      .selectFrom('iam.sessions')
      .select([
        'id',
        'identity_id',
        'auth_state',
        'mfa_verified_at',
        'active_tenant_id',
        'created_at',
        'absolute_expires_at',
      ])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    return {
      id: r.id,
      identityId: r.identity_id,
      state: r.auth_state,
      mfaVerifiedAt: r.mfa_verified_at,
      activeTenantId: r.active_tenant_id,
      createdAt: r.created_at,
      absoluteExpiresAt: r.absolute_expires_at,
    };
  }
}
