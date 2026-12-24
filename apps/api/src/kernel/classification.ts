/**
 * Data classification catalog (PO data-protection policy, strategy §2.4 DC-12; 09 §10).
 *
 *   INTERNAL      ordinary business data; recorded only when allow-listed
 *   CONFIDENTIAL  commercially sensitive (cost, margin, credit); allow-listed metadata only,
 *                 permission-gated when viewed (FR-AUD-04)
 *   RESTRICTED    personal / financial identifiers (NPWP, bank account); masked or omitted
 *   SECRET        credentials (passwords, tokens, cookies, MFA secrets, recovery codes, keys);
 *                 never recorded, logged or returned (FR-AUD-06)
 *
 * The same catalog drives audit redaction (src/audit) and log redaction (src/kernel/logging).
 */

export const CLASSIFICATIONS = ['INTERNAL', 'CONFIDENTIAL', 'RESTRICTED', 'SECRET'] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

/** Single words that always denote a credential when they appear in a field name. */
const SECRET_WORDS = new Set([
  'password',
  'passwords',
  'passwd',
  'passphrase',
  'pwd',
  'secret',
  'secrets',
  'token',
  'tokens',
  'cookie',
  'cookies',
  'authorization',
  'credential',
  'credentials',
  'otp',
  'totp',
  'hotp',
  'mfa',
  'jwt',
  'bearer',
  'apikey',
  'privatekey',
  'sessionid',
  'recoverycode',
  'recoverycodes',
]);

/** Word sequences that denote a credential, matched on the compacted name. */
const SECRET_COMPOUNDS = [
  'apikey',
  'privatekey',
  'secretkey',
  'accesskey',
  'signingkey',
  'encryptionkey',
  'sessionid',
  'sessionkey',
  'recoverycode',
  'resetcode',
  'invitecode',
  'setcookie',
];

/** Splits `refreshToken`, `refresh_token`, `Refresh-Token` into lower-case words. */
export function fieldNameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0);
}

/**
 * True when a field or log key name denotes a credential. Such a field is SECRET by
 * definition: a policy that classifies it otherwise is rejected (src/audit/policy.ts).
 */
export function isSecretFieldName(name: string): boolean {
  const words = fieldNameWords(name);
  if (words.some((w) => SECRET_WORDS.has(w))) return true;
  const compact = words.join('');
  return SECRET_COMPOUNDS.some((c) => compact.includes(c));
}

/**
 * Value patterns that indicate a credential regardless of the field it sits in. Any string
 * matching one is never persisted to audit records or logs (defense in depth, FR-AUD-09).
 */
export const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/, // JWT
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/i, // bearer credential
  /\bBasic\s+[A-Za-z0-9+/]{8,}={0,2}/, // basic credential
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, // PEM private key
  /\botpauth:\/\//i, // TOTP provisioning URI
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i, // URL with embedded credentials
  /\b(?:password|passwd|pwd|secret|token|api[_-]?key)\s*[=:]\s*\S+/i, // key=value credential
  /\bAKIA[0-9A-Z]{16}\b/, // cloud access key id
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/, // forge token
  /\bsk_(?:live|test)_[A-Za-z0-9]{10,}\b/, // payment provider secret key
  /\/(?:invitation|password-reset)#[A-Za-z0-9_-]{16,}/, // emailed link (the fragment is the token)
];

export function containsSecretPattern(value: string): boolean {
  return SECRET_VALUE_PATTERNS.some((p) => p.test(value));
}

/** Mask for RESTRICTED identifiers: `••••` plus the last 4 characters (FR-AUD-07). */
export function maskRestricted(value: string | number | boolean): string {
  const s = String(value);
  return s.length <= 4 ? '••••' : `••••${s.slice(-4)}`;
}

/**
 * Key names the logger always censors. Generated from the catalog's secret vocabulary so the
 * log and audit rules cannot drift apart (08 §12.5: "Logs use the same classification catalog").
 */
export const LOG_REDACT_KEYS: readonly string[] = [
  'password',
  'passwd',
  'passphrase',
  'secret',
  'token',
  'accessToken',
  'access_token',
  'refreshToken',
  'refresh_token',
  'idToken',
  'id_token',
  'apiKey',
  'api_key',
  'authorization',
  'cookie',
  'set-cookie',
  'sessionId',
  'session_id',
  'totpSecret',
  'totp_secret',
  'mfaSecret',
  'mfa_secret',
  'recoveryCode',
  'recovery_code',
  'recoveryCodes',
  'recovery_codes',
  'privateKey',
  'private_key',
  'credentials',
].filter((k) => isSecretFieldName(k));
