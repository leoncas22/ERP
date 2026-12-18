import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { Root } from './auth/Root';
import { createI18n, storedLanguage } from './i18n';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');

const i18n = createI18n(storedLanguage(window.localStorage), (lang, key) => {
  // FR-L10N-01: a missing key falls back to English and is reported.
  // eslint-disable-next-line no-console
  console.warn(`i18n: missing key "${key}" for "${lang}", using English`);
});
document.documentElement.lang = i18n.language;
i18n.on('languageChanged', (lang) => {
  document.documentElement.lang = lang;
});

createRoot(root).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <Root />
    </I18nextProvider>
  </StrictMode>,
);
