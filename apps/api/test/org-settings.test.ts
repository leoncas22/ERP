import { describe, expect, it } from 'vitest';
import { AppError } from '../src/kernel/errors.js';
import { decodeCursor, encodeCursor } from '../src/tenancy/management.js';
import {
  IDENTIFIER_RULES,
  isValidIdentifier,
  nitkuMatchesNpwp,
  normalizeIdentifier,
} from '../src/tenancy/identifiers.js';
import {
  dateIn,
  DOCUMENT_TYPES,
  effectiveTimezone,
  isSupportedCurrency,
  PREFIX_FORMAT,
} from '../src/tenancy/settings.js';

/** P0.5b pure rules: identifiers (FR-L10N-06…07), dates (FR-L10N-04), numbering (SD-04), cursors. */

describe('Indonesian identifiers', () => {
  it('normalizes the separators people type and keeps anything else for validation', () => {
    expect(normalizeIdentifier('01.234.567.8-901.234')).toBe('012345678901234');
    expect(normalizeIdentifier(' 0123 4567/8901 2345 ')).toBe('0123456789012345');
    expect(normalizeIdentifier('  ')).toBeNull();
    expect(normalizeIdentifier('12AB')).toBe('12AB');
  });

  it('checks digits and the exact length of each kind', () => {
    expect(IDENTIFIER_RULES).toMatchObject({
      npwp: { digits: 16 },
      legacyNpwp: { digits: 15 },
      nitku: { digits: 22 },
      nib: { digits: 13 },
    });
    expect(isValidIdentifier('npwp', '0123456789012345')).toBe(true);
    expect(isValidIdentifier('npwp', '012345678901234')).toBe(false); // 15 digits (b-3)
    expect(isValidIdentifier('legacyNpwp', '012345678901234')).toBe(true);
    expect(isValidIdentifier('nitku', '0123456789012345000000')).toBe(true);
    expect(isValidIdentifier('nitku', '0123456789012345')).toBe(false);
    expect(isValidIdentifier('nib', '1234567890123')).toBe(true);
    expect(isValidIdentifier('nib', '123456789012')).toBe(false);
    expect(isValidIdentifier('nib', '123456789012A')).toBe(false);
    expect(isValidIdentifier('npwp', '０１２３４５６７８９０１２３４５')).toBe(false); // full-width digits
  });

  it('a NITKU belongs to the taxpayer whose NPWP is its first 16 digits', () => {
    expect(nitkuMatchesNpwp('0123456789012345000001', '0123456789012345')).toBe(true);
    expect(nitkuMatchesNpwp('9876543210987654000001', '0123456789012345')).toBe(false);
  });
});

describe('dates and timezones', () => {
  // 17:30 UTC on 31 March is already 00:30 on 1 April in Jakarta (UTC+7).
  const at = new Date('2026-03-31T17:30:00Z');

  it('"today" depends on the timezone (b-5)', () => {
    expect(dateIn('Asia/Jakarta', at)).toBe('2026-04-01');
    expect(dateIn('Asia/Makassar', at)).toBe('2026-04-01');
    expect(dateIn('Asia/Jayapura', at)).toBe('2026-04-01');
    expect(dateIn('Asia/Jakarta', new Date('2026-03-31T16:59:59Z'))).toBe('2026-03-31');
    expect(dateIn('Asia/Jayapura', new Date('2026-03-31T14:59:59Z'))).toBe('2026-03-31');
    expect(dateIn('Asia/Jayapura', new Date('2026-03-31T15:00:00Z'))).toBe('2026-04-01');
  });

  it('a branch override changes only the displayed timezone', () => {
    expect(effectiveTimezone('Asia/Jakarta', null)).toBe('Asia/Jakarta');
    expect(effectiveTimezone('Asia/Jakarta', 'Asia/Jayapura')).toBe('Asia/Jayapura');
  });

  it('accepts ISO 4217 currencies only', () => {
    expect(isSupportedCurrency('IDR')).toBe(true);
    expect(isSupportedCurrency('USD')).toBe(true);
    expect(isSupportedCurrency('XYZ')).toBe(false);
    expect(isSupportedCurrency('idr')).toBe(false);
  });
});

describe('numbering defaults (SD-04)', () => {
  it('has 22 document types with distinct, well-formed default prefixes', () => {
    expect(DOCUMENT_TYPES).toHaveLength(22);
    const prefixes = DOCUMENT_TYPES.map(([, p]) => p);
    expect(new Set(prefixes).size).toBe(22);
    for (const p of prefixes) expect(p).toMatch(PREFIX_FORMAT);
    expect(new Set(DOCUMENT_TYPES.map(([t]) => t)).size).toBe(22);
  });
});

describe('list cursors', () => {
  const id = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';

  it('round-trips the last code and id', () => {
    expect(decodeCursor(encodeCursor('W-01', id))).toEqual(['W-01', id]);
  });

  it.each([
    'not-a-cursor',
    Buffer.from('{"a":1}').toString('base64url'),
    Buffer.from('["W-01"]').toString('base64url'),
    Buffer.from('["W-01","x\' or 1=1"]').toString('base64url'),
    Buffer.from('[1,2]').toString('base64url'),
  ])('rejects a malformed or forged cursor: %s', (cursor) => {
    try {
      decodeCursor(cursor);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).code).toBe('REQUEST_ERROR');
    }
  });
});
