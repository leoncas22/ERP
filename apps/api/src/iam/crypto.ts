import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

/**
 * Credential primitives (ADR-006, 08 §12.1, §12.6). Standard algorithms from node:crypto only;
 * nothing here is a custom cipher.
 */

/** 256-bit opaque token, base64url (43 chars). Used for session access and refresh tokens. */
export function newOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Server-side form of an opaque token. Tokens carry 256 bits of entropy, so an unsalted
 * SHA-256 is enough to make a leaked session table useless (no guessing is feasible).
 */
export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

export const OPAQUE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

// ---- TOTP secret encryption (AES-256-GCM, versioned key id) ------------------------------

export interface SecretKeyring {
  activeKeyId: string;
  keys: ReadonlyMap<string, Buffer>;
}

export class KeyringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeyringError';
  }
}

const KEY_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/**
 * Parses `id1:base64key,id2:base64key` (each key exactly 32 bytes). The active key encrypts;
 * every listed key can decrypt, so keys can be rotated and old secrets re-encrypted.
 * Error messages name key ids only, never key material.
 */
export function parseKeyring(spec: string, activeKeyId: string): SecretKeyring {
  const keys = new Map<string, Buffer>();
  for (const part of spec
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)) {
    const sep = part.indexOf(':');
    const id = sep > 0 ? part.slice(0, sep) : '';
    if (!KEY_ID.test(id)) throw new KeyringError('invalid key id in keyring');
    const key = Buffer.from(part.slice(sep + 1), 'base64');
    if (key.length !== 32) throw new KeyringError(`key "${id}" must be 32 bytes (base64)`);
    if (keys.has(id)) throw new KeyringError(`duplicate key id "${id}"`);
    keys.set(id, key);
  }
  if (!keys.has(activeKeyId))
    throw new KeyringError(`active key "${activeKeyId}" is not in the keyring`);
  return { activeKeyId, keys };
}

/** iv (12) || tag (16) || ciphertext. The key id is stored beside it and bound as AAD. */
export function encryptSecret(
  ring: SecretKeyring,
  plaintext: Buffer,
  aad: string,
): { keyId: string; data: Buffer } {
  const key = ring.keys.get(ring.activeKeyId)!;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${ring.activeKeyId}|${aad}`, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { keyId: ring.activeKeyId, data: Buffer.concat([iv, cipher.getAuthTag(), ct]) };
}

export function decryptSecret(
  ring: SecretKeyring,
  keyId: string,
  data: Buffer,
  aad: string,
): Buffer {
  const key = ring.keys.get(keyId);
  if (!key) throw new KeyringError(`key "${keyId}" is not in the keyring`);
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  decipher.setAAD(Buffer.from(`${keyId}|${aad}`, 'utf8'));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
}

// ---- Recovery codes (MFA-01) ------------------------------------------------------------

/** Crockford base32 without I, L, O, U: unambiguous when read from paper. */
const CODE_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
export const RECOVERY_CODE_COUNT = 10;

/** 16 symbols × 5 bits = 80 bits, shown as `xxxx-xxxx-xxxx-xxxx`. */
export function newRecoveryCode(): string {
  const bytes = randomBytes(16);
  let out = '';
  for (let i = 0; i < 16; i++) {
    out += CODE_ALPHABET[bytes[i]! & 31];
    if (i % 4 === 3 && i < 15) out += '-';
  }
  return out;
}

/** Accepts case and separator variations; maps the usual look-alikes (o→0, i/l→1). */
export function normalizeRecoveryCode(input: string): string | null {
  const s = input.toLowerCase().replace(/[\s-]/g, '').replace(/o/g, '0').replace(/[il]/g, '1');
  if (s.length !== 16) return null;
  for (const ch of s) if (!CODE_ALPHABET.includes(ch)) return null;
  return s;
}

export function hashRecoveryCode(normalized: string, salt: Buffer): Buffer {
  return createHash('sha256').update(salt).update(normalized, 'utf8').digest();
}

export function newSalt(): Buffer {
  return randomBytes(16);
}

export function equalDigests(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}
