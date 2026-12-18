import argon2 from 'argon2';
import { isBlockedPassword } from './password-blocklist.js';

/**
 * Password policy and hashing (NFR-SEC-04, 08 §12.1, strategy §2.4; values in 09 §5.6 /
 * P0.4 report, proposed for PO approval).
 *
 *   - argon2id, m = 64 MiB, t = 3, p = 4 (RFC 9106 §4, second recommended option).
 *     Hashes with other parameters are upgraded transparently at the next successful sign-in.
 *   - NIST SP 800-63B-4: at least 15 characters (passwords may be the only factor for users
 *     without MFA), at most 128; no composition rules; Unicode NFKC normalization; length
 *     counted in code points; screened against an offline blocklist (AI-05) and against the
 *     user's own email.
 */

export const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
} as const;

export const PASSWORD_MIN_LENGTH = 15;
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordIssue = 'too_short' | 'too_long' | 'compromised' | 'contains_email';

export function normalizePassword(password: string): string {
  return password.normalize('NFKC');
}

/** Returns the first policy violation, or null when the password is acceptable. */
export function checkPasswordPolicy(password: string, email?: string): PasswordIssue | null {
  const p = normalizePassword(password);
  const length = [...p].length;
  if (length < PASSWORD_MIN_LENGTH) return 'too_short';
  if (length > PASSWORD_MAX_LENGTH) return 'too_long';
  if (isBlockedPassword(p)) return 'compromised';
  const local = email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && p.toLowerCase().includes(local)) return 'contains_email';
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(normalizePassword(password), ARGON2_OPTIONS);
}

/** Verifies without throwing on malformed input; oversize input is rejected before hashing. */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  if ([...password].length > PASSWORD_MAX_LENGTH * 2) return false;
  try {
    return await argon2.verify(hash, normalizePassword(password));
  } catch {
    return false;
  }
}

export function passwordNeedsRehash(hash: string): boolean {
  return argon2.needsRehash(hash, ARGON2_OPTIONS);
}

let dummy: Promise<string> | undefined;

/**
 * Burns the same work as a real verification when the email is unknown, so response time
 * does not reveal whether an account exists.
 */
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummy ??= argon2.hash('stockwise-timing-equalizer', ARGON2_OPTIONS);
  await verifyPassword(await dummy, password);
  return false;
}
