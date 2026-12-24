import { describe, expect, it } from 'vitest';
import { flattenKeys } from './catalog';
import { CATALOGS, createI18n, LANGUAGES, rememberLanguage, storedLanguage } from './index';

/** FR-L10N-01 completeness check (runs in CI) and fallback behavior for the UI catalogs. */

// Identical in both languages by design (proper nouns, technical abbreviations, own-name labels).
// Loanwords and names that Indonesian uses unchanged.
const SAME_IN_BOTH = new Set([
  'app.menu',
  'language.en',
  'language.id',
  'status.api',
  'auth.email',
  'manage.status',
  'platform.fields.status',
]);

const valueAt = (tree: object, key: string) =>
  key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], tree);

describe('UI localization', () => {
  it('every key exists in every language, and no language has extra keys', () => {
    const reference = flattenKeys(CATALOGS.en).sort();
    for (const lang of LANGUAGES)
      expect(flattenKeys(CATALOGS[lang]).sort(), lang).toEqual(reference);
  });

  it('every Indonesian string is present and translated', () => {
    for (const key of flattenKeys(CATALOGS.en)) {
      const id = valueAt(CATALOGS.id, key);
      expect(typeof id === 'string' && id.trim().length > 0, key).toBe(true);
      if (!SAME_IN_BOTH.has(key))
        expect(id, `${key} untranslated`).not.toBe(valueAt(CATALOGS.en, key));
    }
  });

  it('interpolation placeholders match between languages', () => {
    const vars = (s: unknown) => [...String(s).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
    for (const key of flattenKeys(CATALOGS.en)) {
      expect(vars(valueAt(CATALOGS.id, key)), key).toEqual(vars(valueAt(CATALOGS.en, key)));
    }
  });

  it('switches language immediately and falls back to English for a missing key', async () => {
    const missing: string[] = [];
    const i18n = createI18n('en', (lang, key) => missing.push(`${lang}:${key}`));
    expect(i18n.t('status.title')).toBe('System status');
    await i18n.changeLanguage('id');
    expect(i18n.t('status.title')).toBe('Status sistem');
    i18n.removeResourceBundle('id', 'translation');
    i18n.addResourceBundle('id', 'translation', { status: { title: 'Status sistem' } });
    expect(i18n.t('status.refresh')).toBe('Refresh');
    expect(missing).toContain('id:status.refresh');
  });

  it('remembers the choice; defaults to English for unknown or unavailable storage', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    expect(storedLanguage(storage)).toBe('en');
    rememberLanguage(storage, 'id');
    expect(storedLanguage(storage)).toBe('id');
    store.set('stockwise.language', 'fr');
    expect(storedLanguage(storage)).toBe('en');
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
    };
    expect(storedLanguage(broken)).toBe('en');
    expect(storedLanguage(undefined)).toBe('en');
  });
});
