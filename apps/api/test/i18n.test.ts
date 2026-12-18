import { describe, expect, it } from 'vitest';
import { flattenKeys } from '../src/i18n/catalog.js';
import { CATALOGS, createTranslator, LANGUAGES, resolveLanguage } from '../src/i18n/index.js';
import { ERROR_CODES } from '../src/kernel/errors.js';
import { VALIDATION_CODES } from '../src/kernel/validation.js';

/** FR-L10N-01: EN and ID catalogs, completeness check, EN fallback with a logged warning. */
describe('server localization', () => {
  it('every key exists in every language, and no language has extra keys (CI check)', () => {
    const reference = flattenKeys(CATALOGS.en).sort();
    for (const lang of LANGUAGES) {
      expect(flattenKeys(CATALOGS[lang]).sort(), lang).toEqual(reference);
    }
  });

  it('no message is empty or left untranslated', () => {
    const en = CATALOGS.en as unknown as Record<string, Record<string, string>>;
    const id = CATALOGS.id as unknown as Record<string, Record<string, string>>;
    for (const group of Object.keys(en)) {
      for (const key of Object.keys(en[group] ?? {})) {
        expect(id[group]?.[key]?.trim().length, `${group}.${key}`).toBeGreaterThan(0);
        expect(id[group]?.[key], `${group}.${key} untranslated`).not.toBe(en[group]?.[key]);
      }
    }
  });

  it('every error code and validation code has a message', () => {
    for (const code of ERROR_CODES) expect(CATALOGS.en.errors).toHaveProperty(code);
    for (const code of VALIDATION_CODES) expect(CATALOGS.en.validation).toHaveProperty(code);
    expect(Object.keys(CATALOGS.en.errors).sort()).toEqual([...ERROR_CODES].sort());
  });

  it('translates in the requested language', () => {
    const t = createTranslator();
    expect(t.t('en', 'errors.NOT_FOUND')).toBe('The requested resource was not found.');
    expect(t.t('id', 'errors.NOT_FOUND')).toBe('Data yang diminta tidak ditemukan.');
  });

  it('a key missing in ID falls back to EN and is reported', () => {
    const missing: unknown[] = [];
    const t = createTranslator((info) => missing.push(info));
    const res = t.instance.getResourceBundle('id', 'translation') as {
      errors: Record<string, string>;
    };
    delete res.errors.NOT_FOUND;
    expect(t.t('id', 'errors.NOT_FOUND')).toBe('The requested resource was not found.');
    expect(missing).toEqual([{ language: 'id', key: 'errors.NOT_FOUND' }]);
    expect(t.t('id', 'errors.FORBIDDEN')).toMatch(/izin/);
    expect(missing).toHaveLength(1);
  });

  it('resolves the language from Accept-Language with q-values; default EN', () => {
    expect(resolveLanguage(undefined)).toBe('en');
    expect(resolveLanguage('')).toBe('en');
    expect(resolveLanguage('id-ID,id;q=0.9,en;q=0.8')).toBe('id');
    expect(resolveLanguage('en-US,en;q=0.9,id;q=0.8')).toBe('en');
    expect(resolveLanguage('fr-FR, id;q=0.5')).toBe('id');
    expect(resolveLanguage('en;q=0.2, id;q=0.9')).toBe('id');
    expect(resolveLanguage('ja, de')).toBe('en');
    expect(resolveLanguage('id;q=0')).toBe('en');
  });
});
