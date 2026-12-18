import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AUDIT_POLICIES } from '../src/audit/catalog.js';
import { AuditPolicyError, defineAuditPolicy } from '../src/audit/policy.js';
import { PATTERN_REDACTED, redactChanges, redactMetadata } from '../src/audit/redact.js';
import {
  containsSecretPattern,
  isSecretFieldName,
  maskRestricted,
} from '../src/kernel/classification.js';

/**
 * Classification and pre-persistence redaction (FR-AUD-06…08; PO data-protection rules 1–8).
 * Synthetic secret values are random per run, so a match in any output can only be a leak.
 */

const synth = (label: string) => `SYNTH-${label}-${randomBytes(6).toString('hex')}`;
const fakeJwt = () =>
  `eyJ${randomBytes(9).toString('base64url')}.${randomBytes(12).toString('base64url')}.${randomBytes(12).toString('base64url')}`;

const policy = defineAuditPolicy({
  entityType: 'test.customer',
  fields: {
    name: { classification: 'INTERNAL' },
    credit_limit: { classification: 'CONFIDENTIAL' },
    npwp: { classification: 'RESTRICTED' },
    bank_account: { classification: 'RESTRICTED', restricted: 'omit' },
    password_hash: { classification: 'SECRET' },
    note: { classification: 'INTERNAL' },
  },
  metadata: {
    reason: { classification: 'INTERNAL' },
    api_token: { classification: 'SECRET' },
    phone: { classification: 'RESTRICTED' },
  },
});

describe('classification catalog', () => {
  it('recognises credential-like names in any casing style', () => {
    for (const name of [
      'password',
      'passwordHash',
      'password_hash',
      'refreshToken',
      'refresh_token',
      'Authorization',
      'set-cookie',
      'apiKey',
      'API_KEY',
      'totpSecret',
      'mfa_secret',
      'recoveryCodes',
      'sessionId',
      'privateKey',
      'clientSecret',
      'resetCode',
      'inviteCode',
    ]) {
      expect(isSecretFieldName(name), name).toBe(true);
    }
    for (const name of [
      'name',
      'footprint',
      'description',
      'author',
      'company_id',
      'tokenizer_mode',
    ]) {
      expect(isSecretFieldName(name), name).toBe(false);
    }
  });

  it('recognises credential-shaped values', () => {
    for (const v of [
      fakeJwt(),
      'Bearer abcdefghijklmnop',
      '-----BEGIN RSA PRIVATE KEY-----', // secret-scan:allow synthetic pattern fixture, no key material
      'otpauth://totp/STOCKWISE:a@b?secret=ABC',
      'postgres://app_runtime:hunter2hunter2@db:5432/x', // secret-scan:allow synthetic fixture
      'password=hunter2',
      'AKIAABCDEFGHIJKLMNOP', // secret-scan:allow synthetic, not a real key id
    ]) {
      expect(containsSecretPattern(v), v).toBe(true);
    }
    for (const v of [
      'PT Maju Jaya',
      'INV-2026-000123',
      'postgres://db:5432/x',
      '01.234.567.8-901.000',
    ]) {
      expect(containsSecretPattern(v), v).toBe(false);
    }
  });

  it('masks RESTRICTED identifiers as •••• plus the last 4', () => {
    expect(maskRestricted('0123456789012345')).toBe('••••2345');
    expect(maskRestricted(1234567)).toBe('••••4567');
    expect(maskRestricted('123')).toBe('••••');
  });
});

describe('audit policies', () => {
  it('reject a credential-like field that is not classified SECRET', () => {
    expect(() =>
      defineAuditPolicy({
        entityType: 'test.user',
        fields: { password: { classification: 'INTERNAL' } },
      }),
    ).toThrow(AuditPolicyError);
    expect(() =>
      defineAuditPolicy({
        entityType: 'test.user',
        metadata: { refreshToken: { classification: 'RESTRICTED' } },
      }),
    ).toThrow(/must be classified SECRET/);
  });

  it('reject malformed definitions', () => {
    expect(() => defineAuditPolicy({ entityType: 'Bad Type' })).toThrow(AuditPolicyError);
    expect(() =>
      defineAuditPolicy({
        entityType: 'test.x',
        fields: { a: { classification: 'PUBLIC' as 'INTERNAL' } },
      }),
    ).toThrow(/unknown classification/);
    expect(() =>
      defineAuditPolicy({
        entityType: 'test.x',
        fields: { a: { classification: 'INTERNAL', restricted: 'omit' } },
      }),
    ).toThrow(/RESTRICTED fields only/);
  });

  it('the production catalog is valid and declares no SECRET values', () => {
    for (const p of AUDIT_POLICIES) {
      for (const rule of [...Object.values(p.fields), ...Object.values(p.metadata)]) {
        expect(rule.classification).not.toBe('SECRET');
      }
    }
  });
});

describe('redaction before persistence', () => {
  it('keeps allow-listed INTERNAL/CONFIDENTIAL values, masks RESTRICTED, never keeps SECRET', () => {
    const secret = synth('PWHASH');
    const { changes, report } = redactChanges(
      policy,
      {
        name: 'Old',
        credit_limit: '1000.00',
        npwp: '012345678901000',
        password_hash: synth('OLD'),
      },
      { name: 'New', credit_limit: '2500.00', npwp: '012345678909999', password_hash: secret },
    );
    expect(changes).toEqual({
      name: { before: 'Old', after: 'New' },
      credit_limit: { before: '1000.00', after: '2500.00' },
      npwp: { before: '••••1000', after: '••••9999' },
      password_hash: { changed: true },
    });
    expect(JSON.stringify(changes)).not.toContain(secret);
    expect(JSON.stringify(changes)).not.toContain('SYNTH-');
    expect(report.secret).toEqual(['password_hash']);
  });

  it('excludes undeclared fields (new fields stay out until classified)', () => {
    const leaked = synth('UNKNOWN');
    const { changes, report } = redactChanges(policy, undefined, {
      name: 'A',
      sessionToken: leaked,
      brand_new_column: leaked,
    });
    expect(changes).toEqual({ name: { after: 'A' } });
    expect(report.excluded.sort()).toEqual(['brand_new_column', 'sessionToken']);
    expect(JSON.stringify(changes)).not.toContain(leaked);
  });

  it('omits RESTRICTED values configured as omit, recording only that they changed', () => {
    const { changes } = redactChanges(
      policy,
      { bank_account: '1234567890' },
      { bank_account: '0987654321' },
    );
    expect(changes).toEqual({ bank_account: { changed: true } });
  });

  it('drops nested objects and arrays: no snapshots or request bodies', () => {
    const body = { password: synth('BODY'), nested: { token: synth('NESTED') } };
    const { changes, report } = redactChanges(policy, undefined, {
      name: 'A',
      note: body as unknown as string,
    });
    expect(changes).toEqual({ name: { after: 'A' } });
    expect(report.nonScalar).toEqual(['note']);
  });

  it('replaces credential-shaped strings even in allow-listed INTERNAL fields', () => {
    const jwt = fakeJwt();
    const { changes, report } = redactChanges(policy, undefined, {
      note: `customer pasted ${jwt} into the note`,
      name: 'Bearer abcdefghijklmnopqrstu',
    });
    expect(changes).toEqual({
      note: { after: PATTERN_REDACTED },
      name: { after: PATTERN_REDACTED },
    });
    expect(report.patternHits.sort()).toEqual(['name', 'note']);
    expect(JSON.stringify(changes)).not.toContain(jwt);
  });

  it('records only changed fields; unchanged values are not written', () => {
    const { changes } = redactChanges(
      policy,
      { name: 'Same', credit_limit: '10' },
      { name: 'Same', credit_limit: '20' },
    );
    expect(Object.keys(changes)).toEqual(['credit_limit']);
  });

  it('metadata: allow-listed only, SECRET dropped entirely, RESTRICTED masked', () => {
    const token = synth('TOKEN');
    const { metadata, report } = redactMetadata(policy, {
      reason: 'customer request',
      api_token: token,
      phone: '081234567890',
      authorization: `Bearer ${token}`,
      raw_body: { anything: token },
    });
    expect(metadata).toEqual({ reason: 'customer request', phone: '••••7890' });
    expect(report.secret).toEqual(['api_token']);
    expect(report.excluded.sort()).toEqual(['authorization', 'raw_body']);
    expect(JSON.stringify(metadata)).not.toContain(token);
  });

  it('normalizes dates, bigints and decimals to strings; rejects non-finite numbers', () => {
    const p = defineAuditPolicy({
      entityType: 'test.values',
      fields: {
        at: { classification: 'INTERNAL' },
        big: { classification: 'INTERNAL' },
        qty: { classification: 'INTERNAL' },
        bad: { classification: 'INTERNAL' },
      },
    });
    const decimalLike = { toFixed: () => '1.50', toString: () => '1.50' };
    const { changes, report } = redactChanges(p, undefined, {
      at: new Date('2026-12-18T00:00:00Z'),
      big: 12345678901234567890n,
      qty: decimalLike,
      bad: Number.NaN,
    });
    expect(changes).toEqual({
      at: { after: '2026-12-18T00:00:00.000Z' },
      big: { after: '12345678901234567890' },
      qty: { after: '1.50' },
    });
    expect(report.nonScalar).toEqual(['bad']);
  });
});
