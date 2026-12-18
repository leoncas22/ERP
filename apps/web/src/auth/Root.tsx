import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { App, LanguageSwitch } from '../App';
import { isLanguage, rememberLanguage } from '../i18n';
import { api, loadSession, SIGNED_OUT_EVENT, setApiLanguage, type SessionInfo } from './client';
import { AuthFrame, Enroll, MfaChallenge, RecoveryCodes, SignIn, TenantPicker } from './screens';

/**
 * Authentication gate. The server-side session decides what is shown:
 *   no session → sign-in; MFA_PENDING → code; enrollment states → enrollment;
 *   AUTHENTICATED without a selected tenant → tenant choice; otherwise the application shell.
 * The SPA never decides access on its own: every screen's data comes from the API, which
 * enforces the same rules.
 */
export function Root() {
  const { t, i18n } = useTranslation();
  const [loaded, setLoaded] = useState(false);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [view, setView] = useState<'shell' | 'enroll' | 'switch'>('shell');
  const [page, setPage] = useState<'status' | 'security'>('status');
  // Identity whose saved language has been applied; reset on sign-out.
  const languageAppliedFor = useRef<string | null>(null);
  // react-i18next hands out a new `i18n` reference when the language changes; reading it through
  // a ref keeps `apply` stable, so the initial session load below runs exactly once.
  const i18nRef = useRef(i18n);
  useEffect(() => {
    i18nRef.current = i18n;
  }, [i18n]);

  const apply = useCallback((s: SessionInfo | null) => {
    setSession(s);
    setLoaded(true);
    // FR-IAM-10: when a user signs in, their saved language wins over the device's last
    // choice. Only once per sign-in: a later session reload must never undo a switch the user
    // just made (the reload can race the request that saves the new preference).
    const identityId = s?.identity.id ?? null;
    if (s && identityId !== languageAppliedFor.current) {
      const saved = s.identity.language;
      const i18next = i18nRef.current;
      if (isLanguage(saved) && saved !== i18next.language) {
        void i18next.changeLanguage(saved);
        rememberLanguage(window.localStorage, saved);
      }
    }
    languageAppliedFor.current = identityId;
  }, []);

  const reload = useCallback(async () => {
    apply(await loadSession().catch(() => null));
  }, [apply]);

  useEffect(() => {
    let active = true;
    loadSession().then(
      (s) => active && apply(s),
      () => active && apply(null),
    );
    return () => {
      active = false;
    };
  }, [apply]);

  useEffect(() => {
    setApiLanguage(i18n.language);
    const onLang = (lang: string) => setApiLanguage(lang);
    i18n.on('languageChanged', onLang);
    return () => i18n.off('languageChanged', onLang);
  }, [i18n]);

  useEffect(() => {
    const onSignedOut = () => {
      languageAppliedFor.current = null;
      setSession(null);
      setView('shell');
    };
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, []);

  const signOut = async () => {
    try {
      await api('POST', '/api/v1/auth/sign-out');
    } catch {
      // Already signed out server-side; clearing the view is still correct.
    }
    languageAppliedFor.current = null;
    setSession(null);
    setCodes(null);
    setView('shell');
    setPage('status');
  };

  const onLanguage = (lang: string) => {
    if (session?.state === 'AUTHENTICATED' && isLanguage(lang)) {
      void api('POST', '/api/v1/auth/preferences', { language: lang }).catch(() => undefined);
    }
  };
  const aside = <LanguageSwitch tone="dark" onChange={onLanguage} />;

  if (!loaded) {
    return (
      <AuthFrame title={t('auth.loading')} aside={aside}>
        <p className="text-sm text-black/60">{t('auth.working')}</p>
      </AuthFrame>
    );
  }
  if (codes) {
    return (
      <RecoveryCodes
        codes={codes}
        aside={aside}
        onContinue={() => {
          // Refresh the session first so the stale pre-enrolment state never re-mounts Enroll.
          void reload().then(() => {
            setCodes(null);
            setView('shell');
          });
        }}
      />
    );
  }
  if (!session) return <SignIn aside={aside} onState={() => void reload()} />;
  if (session.state === 'MFA_PENDING') {
    return (
      <MfaChallenge aside={aside} onState={() => void reload()} onCancel={() => void signOut()} />
    );
  }
  if (session.state !== 'AUTHENTICATED' || view === 'enroll') {
    return (
      <Enroll
        session={session}
        aside={aside}
        onDone={(_state, c) => {
          setCodes(c);
          void reload();
        }}
        onCancel={() => (session.state === 'AUTHENTICATED' ? setView('shell') : void signOut())}
      />
    );
  }
  if (view === 'switch' || !session.activeTenant) {
    return (
      <TenantPicker
        memberships={session.memberships}
        aside={aside}
        onChosen={() => {
          setView('shell');
          setPage('status');
          void reload();
        }}
        onCancel={() => void signOut()}
      />
    );
  }
  return (
    <App
      session={session}
      page={page}
      onPage={setPage}
      onSignOut={() => void signOut()}
      onSwitchTenant={session.memberships.length > 1 ? () => setView('switch') : undefined}
      onEnroll={() => setView('enroll')}
      onCodes={setCodes}
      onSessionChanged={() => void reload()}
      onLanguage={onLanguage}
    />
  );
}
