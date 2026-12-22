import type { Kysely, Transaction } from 'kysely';
import {
  recordSecurityEvent,
  type SecurityActor,
  type SecurityEvent,
} from '../audit/security-events.js';
import type { AuditRequestContext } from '../audit/writer.js';
import { withIdentityTransaction } from '../db/identity-context.js';
import type { Database, SessionAuthState, TenantStatus } from '../db/schema.js';
import { establishTenantContext, withTenantTransaction } from '../db/tenant-context.js';
import { AppError } from '../kernel/errors.js';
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
import { MFA_REQUIRED_ROLES } from './permissions.js';
import type { RateLimitName } from './policy.js';
import type { AttemptLimiter } from './rate-limit.js';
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
      .select(['id', 'password_hash', 'status'])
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
      let rehashed = false;
      if (passwordNeedsRehash(identity.password_hash)) {
        await tx
          .updateTable('iam.identities')
          .set({ password_hash: await hashPassword(password), updated_at: now })
          .where('id', '=', identity.id)
          .execute();
        rehashed = true;
      }
      const enrolled = await this.hasActiveFactor(tx, identity.id);
      const required = await this.mfaRequired(tx);
      const state: SessionAuthState = enrolled
        ? 'MFA_PENDING'
        : required
          ? 'MFA_ENROLLMENT_REQUIRED'
          : 'AUTHENTICATED';
      const created = await createSession(tx, {
        identityId: identity.id,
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
      await this.audit(tx, user(identity.id), meta, {
        action,
        outcome: 'success',
        subjectId: identity.id,
        tenantId,
        metadata: { state: state.toLowerCase(), rehashed },
      });
      return { state, tokens };
    });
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
      ? await this.db.transaction().execute(async (tx) => {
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
        await this.audit(this.db, user(session.identityId), meta, {
          action: 'iam.mfa.factor_locked',
          outcome: 'failure',
          subjectId: session.identityId,
          metadata: { reason: 'too_many_recovery_attempts' },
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
    const codes = await this.db.transaction().execute(async (tx) => {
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
    const tokens = await this.db.transaction().execute(async (tx) => {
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
    if (!session.activeTenantId) throw new AppError('TENANT_SELECTION_REQUIRED');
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
      const required = await this.mfaRequired(tx);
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
      expiresAt: session.absoluteExpiresAt.toISOString(),
    };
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
   * IAM-06: MFA is mandatory for Tenant Owners and Administrators: an ACTIVE membership with a
   * TO or TA assignment in any tenant (09 §5.11; replaces the interim `privileged` flag).
   * Must run inside withIdentityTransaction: RLS shows only the identity's own memberships and
   * the assignments of those memberships.
   */
  private async mfaRequired(tx: Transaction<Database>): Promise<boolean> {
    const m = await tx
      .selectFrom('iam.role_assignments as r')
      .innerJoin('iam.memberships as m', (j) =>
        j.onRef('m.tenant_id', '=', 'r.tenant_id').onRef('m.id', '=', 'r.membership_id'),
      )
      .select('r.id')
      .where('m.status', '=', 'ACTIVE')
      .where('r.role_code', 'in', [...MFA_REQUIRED_ROLES])
      .executeTakeFirst();
    return m !== undefined;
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
