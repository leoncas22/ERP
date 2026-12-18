import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadAuthConfig } from '../src/config.js';
import {
  decryptSecret,
  encryptSecret,
  hashRecoveryCode,
  hashToken,
  newOpaqueToken,
  newRecoveryCode,
  normalizeRecoveryCode,
  parseKeyring,
} from '../src/iam/crypto.js';
import { csrfVerdict } from '../src/iam/http-security.js';
import {
  checkPasswordPolicy,
  hashPassword,
  passwordNeedsRehash,
  verifyPassword,
} from '../src/iam/password.js';
import { createMemoryLimiter } from '../src/iam/rate-limit.js';
import { newTotpSecret, totpCodeAt, totpUri, verifyTotp } from '../src/iam/totp.js';

const key = () => randomBytes(32).toString('base64');

describe('password policy (NIST SP 800-63B-4 aligned)', () => {
  it.each([
    ['short phrase', 'too_short'],
    ['a'.repeat(129) + 'bcdef', 'too_long'],
    ['passwordpassword', 'compromised'],
    ['123456789012345678', 'compromised'],
    ['qwertyuiopasdfgh', 'compromised'],
    ['aaaaaaaaaaaaaaaaaaaa', 'compromised'],
    ['Summer2024Summer2024', 'compromised'],
    ['Correct Horse Battery Staple', 'compromised'],
  ])('rejects %j as %s', (pw, issue) => {
    expect(checkPasswordPolicy(pw)).toBe(issue);
  });

  it('rejects a password containing the email name; accepts long unusual phrases without composition rules', () => {
    expect(checkPasswordPolicy('dewi.owner river lantern 42', 'dewi.owner@example.test')).toBe(
      'contains_email',
    );
    expect(checkPasswordPolicy('river lantern quietly folds maps')).toBeNull();
    expect(checkPasswordPolicy('ペンギンが夕焼けの海で踊っている')).toBeNull(); // 16 code points
  });

  it('counts code points, not UTF-16 units, and normalizes NFKC', async () => {
    expect(checkPasswordPolicy('😀'.repeat(14))).toBe('too_short');
    const hash = await hashPassword('ﬁve river lanterns glow'); // "ﬁ" ligature
    expect(await verifyPassword(hash, 'five river lanterns glow')).toBe(true);
  });

  it('hashes with argon2id at the configured cost; other parameters are flagged for rehash', async () => {
    const hash = await hashPassword('river lantern quietly folds maps');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=4\$/);
    expect(passwordNeedsRehash(hash)).toBe(false);
    expect(passwordNeedsRehash(hash.replace('m=65536,t=3,p=4', 'm=19456,t=2,p=1'))).toBe(true);
    expect(await verifyPassword(hash, 'river lantern quietly folds mapz')).toBe(false);
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
  });
});

describe('tokens, encryption and recovery codes', () => {
  it('opaque tokens are 256-bit, unique, and stored as SHA-256', () => {
    const a = newOpaqueToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newOpaqueToken()).not.toBe(a);
    expect(hashToken(a)).toHaveLength(32);
  });

  it('AES-256-GCM: round trip, AAD binding, tamper detection and key rotation', () => {
    const ring1 = parseKeyring(`k1:${key()}`, 'k1');
    const secret = randomBytes(20);
    const sealed = encryptSecret(ring1, secret, 'identity-1');
    expect(sealed.keyId).toBe('k1');
    expect(sealed.data.includes(secret)).toBe(false);
    expect(decryptSecret(ring1, 'k1', sealed.data, 'identity-1').equals(secret)).toBe(true);
    // Bound to its identity: a ciphertext copied to another identity does not decrypt.
    expect(() => decryptSecret(ring1, 'k1', sealed.data, 'identity-2')).toThrow();
    const tampered = Buffer.from(sealed.data);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => decryptSecret(ring1, 'k1', tampered, 'identity-1')).toThrow();
    // Rotation: a new active key; old secrets still decrypt with the old key id.
    const k1 = [...ring1.keys][0]![1].toString('base64');
    const ring2 = parseKeyring(`k1:${k1},k2:${key()}`, 'k2');
    expect(encryptSecret(ring2, secret, 'x').keyId).toBe('k2');
    expect(decryptSecret(ring2, 'k1', sealed.data, 'identity-1').equals(secret)).toBe(true);
  });

  it('rejects malformed keyrings without echoing key material', () => {
    const short = Buffer.alloc(16, 1).toString('base64');
    expect(() => parseKeyring(`k1:${short}`, 'k1')).toThrow(/32 bytes/);
    expect(() => parseKeyring(`k1:${key()}`, 'k2')).toThrow(/active key/);
    expect(() => parseKeyring(`K 1:${key()}`, 'K 1')).toThrow(/key id/);
    try {
      parseKeyring(`k1:${short}`, 'k1');
    } catch (e) {
      expect((e as Error).message).not.toContain(short);
    }
  });

  it('recovery codes: 80-bit, unambiguous alphabet, tolerant input, salted digests', () => {
    const codes = Array.from({ length: 200 }, newRecoveryCode);
    expect(new Set(codes).size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^[0-9a-hjkmnp-tv-z]{4}(-[0-9a-hjkmnp-tv-z]{4}){3}$/);
    const c = codes[0]!;
    expect(normalizeRecoveryCode(` ${c.toUpperCase()} `)).toBe(c.replace(/-/g, ''));
    expect(normalizeRecoveryCode('short')).toBeNull();
    expect(normalizeRecoveryCode('uuuu-uuuu-uuuu-uuuu')).toBeNull();
    const n = normalizeRecoveryCode(c)!;
    const s1 = randomBytes(16);
    const s2 = randomBytes(16);
    expect(hashRecoveryCode(n, s1).equals(hashRecoveryCode(n, s2))).toBe(false);
  });
});

describe('TOTP (RFC 6238)', () => {
  const t0 = Date.UTC(2026, 11, 18, 8, 0, 0);

  it('accepts the current step and ±1 step of drift, nothing further', () => {
    const s = newTotpSecret();
    expect(verifyTotp(s, totpCodeAt(s, t0), t0, null)).toBe(Math.floor(t0 / 30000));
    expect(verifyTotp(s, totpCodeAt(s, t0 - 30000), t0, null)).not.toBeNull();
    expect(verifyTotp(s, totpCodeAt(s, t0 + 30000), t0, null)).not.toBeNull();
    expect(verifyTotp(s, totpCodeAt(s, t0 + 90000), t0, null)).toBeNull();
    expect(verifyTotp(s, 'abcdef', t0, null)).toBeNull();
  });

  it('rejects a replayed or older code once a step was used', () => {
    const s = newTotpSecret();
    const step = verifyTotp(s, totpCodeAt(s, t0), t0, null)!;
    expect(verifyTotp(s, totpCodeAt(s, t0), t0, step)).toBeNull();
    expect(verifyTotp(s, totpCodeAt(s, t0 - 30000), t0, step)).toBeNull();
    expect(verifyTotp(s, totpCodeAt(s, t0 + 30000), t0 + 30000, step)).toBe(step + 1);
  });

  it('builds an otpauth URI for authenticator apps', () => {
    const uri = totpUri(newTotpSecret(), 'user@example.test');
    expect(uri).toMatch(/^otpauth:\/\/totp\/STOCKWISE:user%40example\.test\?/);
    expect(uri).toContain('digits=6');
    expect(uri).toContain('period=30');
  });
});

describe('CSRF verdicts', () => {
  const allowed = new Set(['https://erp.example']);
  const v = (method: string, headers: Record<string, string>) =>
    csrfVerdict({ method, headers }, allowed);
  const good = { origin: 'https://erp.example', 'x-stockwise-request': '1' };

  it('safe methods pass; unsafe methods need origin, same-site and the custom header', () => {
    expect(v('GET', {})).toBe('ok');
    expect(v('POST', good)).toBe('ok');
    expect(v('DELETE', good)).toBe('ok');
    expect(v('POST', { ...good, 'sec-fetch-site': 'same-origin' })).toBe('ok');
    expect(v('POST', { ...good, 'sec-fetch-site': 'same-site' })).toBe('fetch_site');
    expect(v('POST', { ...good, origin: 'https://erp.example.evil.test' })).toBe('origin');
    expect(v('POST', { ...good, origin: 'http://erp.example' })).toBe('origin');
    expect(v('PUT', { origin: 'https://erp.example' })).toBe('header');
    expect(v('PATCH', { 'x-stockwise-request': '1' })).toBe('origin');
    expect(v('POST', { referer: 'https://erp.example/x', 'x-stockwise-request': '1' })).toBe('ok');
  });
});

describe('authentication configuration', () => {
  const base = { MFA_ENCRYPTION_KEYS: `k1:${key()}`, MFA_ACTIVE_KEY_ID: 'k1' };

  it('defaults to the local development origins and trusts no proxy', () => {
    const c = loadAuthConfig(base);
    expect(c.appOrigins).toEqual(['http://localhost:5173', 'http://localhost:8080']);
    expect(c.trustedProxies).toEqual([]);
  });

  it('requires explicit origins in production and validates proxies', () => {
    expect(() => loadAuthConfig({ ...base, NODE_ENV: 'production' })).toThrow(/APP_ORIGINS/);
    expect(
      loadAuthConfig({ ...base, TRUSTED_PROXIES: '172.31.250.2, 10.0.0.0/8 ,::1' }).trustedProxies,
    ).toEqual(['172.31.250.2', '10.0.0.0/8', '::1']);
    for (const bad of ['*', 'caddy', '10.0.0.0/33', '1.2.3.4/8/1']) {
      expect(() => loadAuthConfig({ ...base, TRUSTED_PROXIES: bad }), bad).toThrow(
        /TRUSTED_PROXIES/,
      );
    }
    expect(() => loadAuthConfig({ ...base, APP_ORIGINS: 'https://erp.example/path' })).toThrow(
      /APP_ORIGINS/,
    );
  });

  it('fails without MFA keys and never echoes key material', () => {
    expect(() => loadAuthConfig({})).toThrow(ConfigError);
    const bad = Buffer.alloc(8, 9).toString('base64');
    try {
      loadAuthConfig({ MFA_ENCRYPTION_KEYS: `k1:${bad}`, MFA_ACTIVE_KEY_ID: 'k1' });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toContain(bad);
    }
  });
});

describe('attempt limiter', () => {
  it('blocks after the configured failures per key and resets on success', async () => {
    const l = createMemoryLimiter();
    for (let i = 0; i < 5; i++) {
      expect((await l.check('totp', 'id-1')).blocked).toBe(false);
      await l.fail('totp', 'id-1');
    }
    const d = await l.check('totp', 'id-1');
    expect(d.blocked).toBe(true);
    expect(d.retryAfterMs).toBeGreaterThan(0);
    expect((await l.check('totp', 'id-2')).blocked).toBe(false);
    await l.reset('totp', 'id-1');
    expect((await l.check('totp', 'id-1')).blocked).toBe(false);
  });
});
