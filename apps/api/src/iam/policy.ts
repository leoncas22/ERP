/**
 * P0.4 authentication values (strategy §2.4 P0-critical subset; ADR-006). Proposed in the
 * P0.4 report for PO approval; the numbers live here only, so a change is one edit plus tests.
 */
export const SESSION_POLICY = {
  /** Access token (cookie) lifetime. Short: a stolen cookie is useful only briefly. */
  accessTtlMs: 10 * 60_000,
  /** Idle timeout: the refresh token expires this long after the last refresh or sign-in. */
  idleTimeoutMs: 30 * 60_000,
  /** Absolute timeout: no session outlives this, whatever the activity. */
  absoluteTimeoutMs: 12 * 60 * 60_000,
  /** Sign-in steps (password → MFA → enrollment) must finish within this window. */
  pendingTimeoutMs: 10 * 60_000,
} as const;

/**
 * Rate limits (NFR-SEC-07, MFA-09; NIST SP 800-63B (rate limiting) caps consecutive failures per
 * account at 100; these are far stricter). Fixed windows: once `points` failures are counted,
 * further attempts are refused until the window ends.
 */
export const RATE_LIMITS = {
  /** Failed sign-ins per (account, IP). */
  loginAccountIp: { points: 5, durationMs: 15 * 60_000 },
  /** Failed sign-ins per account from any IP: slows distributed guessing, bounded lockout. */
  loginAccount: { points: 20, durationMs: 60 * 60_000 },
  /** All sign-in attempts per IP (credential stuffing across accounts). */
  loginIp: { points: 100, durationMs: 15 * 60_000 },
  /** Failed TOTP verifications per identity. */
  totp: { points: 5, durationMs: 15 * 60_000 },
  /** Failed recovery-code attempts per identity: exhausting it locks the factor (MFA-09). */
  recovery: { points: 5, durationMs: 60 * 60_000 },
  /** Failed current-password checks on password change, per identity. */
  passwordChange: { points: 5, durationMs: 15 * 60_000 },
  /** Invitations sent or resent per inviter and tenant (P0.5 plan §4). */
  inviteSender: { points: 50, durationMs: 60 * 60_000 },
  /** Invitations sent or resent per tenant (P0.5 plan §4). */
  inviteTenant: { points: 200, durationMs: 24 * 60 * 60_000 },
  /** Invitation accept attempts and failed lookups per IP (P0.5 plan §4). */
  inviteAccept: { points: 20, durationMs: 15 * 60_000 },
  /** Password-reset requests per address, with or without an account (P0.5 plan §4). */
  passwordResetAccount: { points: 3, durationMs: 60 * 60_000 },
  /** Password-reset requests per IP (P0.5 plan §4). */
  passwordResetIp: { points: 20, durationMs: 60 * 60_000 },
  /** Attempts to set a new password with a link, per IP (P0.5 plan §4). */
  passwordResetComplete: { points: 10, durationMs: 15 * 60_000 },
} as const;

/** Invitations (P0.5 plan §4, approved 2026-12-22): single use, valid this long after sending. */
export const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60_000;

/** Password-reset links (P0.5 plan §4): single use, valid this long after the request. */
export const PASSWORD_RESET_LIFETIME_MS = 30 * 60_000;

/** Security notices also go to an address changed less than this ago (FR-MFA-08, Q-12). */
export const FORMER_ADDRESS_NOTICE_MS = 30 * 24 * 60 * 60_000;

export type RateLimitName = keyof typeof RATE_LIMITS;
