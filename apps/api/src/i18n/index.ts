import i18next, { type i18n as I18n } from 'i18next';
import { en } from './locales/en.js';
import { id } from './locales/id.js';

/**
 * Server-side localization (FR-L10N-01, 08 §13.2). EN is the default and the fallback; a key
 * missing in the requested language falls back to EN and is reported through `onMissingKey`.
 * Until user preferences exist (P0.4, FR-IAM-10) the language comes from Accept-Language.
 */

export const LANGUAGES = ['en', 'id'] as const;
export type Language = (typeof LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = 'en';

export const CATALOGS = { en, id } as const;

/** Picks the first supported language from an Accept-Language header (q-values respected). */
export function resolveLanguage(acceptLanguage: string | undefined): Language {
  if (!acceptLanguage) return DEFAULT_LANGUAGE;
  const ranked = acceptLanguage
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      const weight = q ? Number(q.slice(2)) : 1;
      return { tag: tag.toLowerCase(), weight: Number.isFinite(weight) ? weight : 0, index };
    })
    .filter((x) => x.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index);
  for (const { tag } of ranked) {
    const primary = tag.split('-')[0];
    if ((LANGUAGES as readonly string[]).includes(primary ?? '')) return primary as Language;
  }
  return DEFAULT_LANGUAGE;
}

export interface Translator {
  t(language: Language, key: string, vars?: Record<string, string | number>): string;
  readonly instance: I18n;
}

export function createTranslator(
  onMissingKey: (info: { language: Language; key: string }) => void = () => undefined,
): Translator {
  const instance = i18next.createInstance();
  void instance.init({
    initAsync: false,
    lng: DEFAULT_LANGUAGE,
    fallbackLng: DEFAULT_LANGUAGE,
    supportedLngs: [...LANGUAGES],
    resources: { en: { translation: en }, id: { translation: id } },
    interpolation: { escapeValue: false }, // JSON responses, not HTML
    returnNull: false,
  });
  return {
    instance,
    t(language, key, vars) {
      if (!instance.exists(key, { lng: language, fallbackLng: false })) {
        onMissingKey({ language, key });
      }
      return instance.t(key, { lng: language, ...vars });
    },
  };
}
