import i18next, { type PostProcessorModule } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { en } from './locales/en';
import { id } from './locales/id';

/**
 * UI localization (FR-L10N-01, UX-L10N-04). EN is the default and the fallback; a key missing in
 * the active language falls back to EN and is reported (console.warn in the browser).
 * The choice is kept in localStorage until user preferences arrive with sign-in (FR-IAM-10).
 */

export const LANGUAGES = ['en', 'id'] as const;
export type Language = (typeof LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = 'en';
export const CATALOGS = { en, id } as const;

const STORAGE_KEY = 'stockwise.language';

export function isLanguage(value: unknown): value is Language {
  return (LANGUAGES as readonly unknown[]).includes(value);
}

export function storedLanguage(storage: Pick<Storage, 'getItem'> | undefined): Language {
  try {
    const v = storage?.getItem(STORAGE_KEY);
    return isLanguage(v) ? v : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

export function rememberLanguage(storage: Pick<Storage, 'setItem'> | undefined, lang: Language) {
  try {
    storage?.setItem(STORAGE_KEY, lang);
  } catch {
    // Storage unavailable (private mode): the choice lasts for this page only.
  }
}

export function createI18n(initial: Language, onMissingKey?: (lang: string, key: string) => void) {
  const instance = i18next.createInstance();
  // i18next resolves a key missing in the active language from the fallback silently; this
  // post-processor reports every such fallback (FR-L10N-01: "falls back to EN and is logged").
  const reportFallback: PostProcessorModule = {
    type: 'postProcessor',
    name: 'reportFallback',
    process(value, key, options) {
      const lng = typeof options.lng === 'string' ? options.lng : instance.language;
      const k = Array.isArray(key) ? String(key[0]) : String(key);
      if (
        lng &&
        lng !== DEFAULT_LANGUAGE &&
        instance.getResource(lng, 'translation', k) === undefined
      ) {
        onMissingKey?.(lng, k);
      }
      return value;
    },
  };
  void instance
    .use(initReactI18next)
    .use(reportFallback)
    .init({
      initAsync: false,
      lng: initial,
      fallbackLng: DEFAULT_LANGUAGE,
      supportedLngs: [...LANGUAGES],
      resources: { en: { translation: en }, id: { translation: id } },
      interpolation: { escapeValue: false }, // React escapes output
      returnNull: false,
      postProcess: ['reportFallback'],
    });
  return instance;
}
