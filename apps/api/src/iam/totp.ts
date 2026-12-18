import { Secret, TOTP } from 'otpauth';

/**
 * TOTP (RFC 6238; MFA-01; 08 §12.1) through the maintained `otpauth` library.
 * Parameters: SHA-1, 6 digits, 30 s period: the profile every mainstream authenticator app
 * supports. Accepted drift: ±1 step. A code is accepted at most once: the step of the last
 * accepted code is stored and anything at or before it is rejected (replay protection).
 */

export const TOTP_PARAMS = { algorithm: 'SHA1', digits: 6, period: 30, window: 1 } as const;
export const TOTP_SECRET_BYTES = 20;
const ISSUER = 'STOCKWISE';

export function newTotpSecret(): Buffer {
  return Buffer.from(new Secret({ size: TOTP_SECRET_BYTES }).buffer);
}

export function totpSecretBase32(secret: Buffer): string {
  return new Secret({ buffer: toArrayBuffer(secret) }).base32;
}

/** otpauth:// URI for authenticator apps. Contains the secret: returned once, never logged. */
export function totpUri(secret: Buffer, accountLabel: string): string {
  return totp(secret, accountLabel).toString();
}

export const TOTP_CODE = /^\d{6}$/;

/**
 * Returns the accepted time step, or null. `afterStep` is the last step already used, so a
 * replayed code (same step) or an older one is rejected.
 */
export function verifyTotp(
  secret: Buffer,
  code: string,
  nowMs: number,
  afterStep: number | null,
): number | null {
  const token = code.replace(/\s/g, '');
  if (!TOTP_CODE.test(token)) return null;
  const t = totp(secret, 'verify');
  const delta = t.validate({
    token,
    timestamp: nowMs,
    window: TOTP_PARAMS.window,
    afterCounter: afterStep ?? undefined,
  });
  if (delta === null) return null;
  return t.counter({ timestamp: nowMs }) + delta;
}

/** Test helper and enrollment self-check: the code for a given time. */
export function totpCodeAt(secret: Buffer, nowMs: number): string {
  return totp(secret, 'generate').generate({ timestamp: nowMs });
}

function totp(secret: Buffer, label: string): TOTP {
  return new TOTP({
    issuer: ISSUER,
    label,
    algorithm: TOTP_PARAMS.algorithm,
    digits: TOTP_PARAMS.digits,
    period: TOTP_PARAMS.period,
    secret: new Secret({ buffer: toArrayBuffer(secret) }),
  });
}

function toArrayBuffer(b: Buffer): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}
