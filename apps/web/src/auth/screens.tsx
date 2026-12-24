import QRCode from 'qrcode';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Membership, type SessionInfo, type SessionState } from './client';
import { ErrorBanner, Field, fieldError, LinkButton, PrimaryButton } from './ui';

/**
 * Sign-in flow screens (FR-IAM-06/07, FR-MFA-01/02; UX-SEC-01/02). Each screen calls one API
 * step and hands the new session state back to the gate (AuthGate), which decides what to
 * show next. No token or secret is ever stored by the SPA; enrollment secrets and recovery
 * codes exist only in component state while their screen is open.
 */

export function AuthFrame(props: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-white text-black">
      <header className="flex h-14 items-center justify-between bg-black px-4 text-white md:px-8">
        <span className="flex items-center gap-2 text-base font-bold tracking-[0.18em]">
          <span aria-hidden="true" className="inline-block size-5 rounded-sm bg-white" />
          STOCKWISE
        </span>
        {props.aside}
      </header>
      <main id="main" className="flex flex-1 items-start justify-center px-4 py-10 md:items-center">
        <div className="w-full max-w-md rounded border border-black/15 p-6 md:p-8">
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{props.title}</h1>
          {props.subtitle && <p className="mt-2 text-sm text-black/70">{props.subtitle}</p>}
          <div className="mt-6">{props.children}</div>
        </div>
      </main>
    </div>
  );
}

export function useSubmit<T>(fn: () => Promise<T>, onDone: (v: T) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await fn());
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

export function SignIn(props: {
  onState: (s: SessionState) => void;
  aside: ReactNode;
  /** Set when an invitation asks an existing user to sign in. */
  title?: string;
  subtitle?: string;
  email?: string;
  footer?: ReactNode;
}) {
  const { t } = useTranslation();
  const [email, setEmail] = useState(props.email ?? '');
  const [password, setPassword] = useState('');
  const { busy, error, submit } = useSubmit(
    () => api<{ state: SessionState }>('POST', '/api/v1/auth/sign-in', { email, password }),
    (r) => props.onState(r.state),
  );
  const [forgot, setForgot] = useState(false);
  if (forgot) {
    return <ForgotPassword email={email} aside={props.aside} onBack={() => setForgot(false)} />;
  }
  return (
    <AuthFrame
      title={props.title ?? t('auth.signInTitle')}
      subtitle={props.subtitle ?? t('auth.signInSubtitle')}
      aside={props.aside}
    >
      <form className="space-y-4" onSubmit={(e) => void submit(e)} noValidate>
        <ErrorBanner error={error} />
        <Field
          label={t('auth.email')}
          name="email"
          type="email"
          inputMode="email"
          autoComplete="username"
          value={email}
          onChange={setEmail}
          autoFocus
        />
        <Field
          label={t('auth.passwordLabel')}
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
        />
        <PrimaryButton busy={busy} testId="sign-in-submit">
          {busy ? t('auth.working') : t('auth.signIn')}
        </PrimaryButton>
      </form>
      <p className="mt-4">
        <LinkButton onClick={() => setForgot(true)} testId="forgot-password">
          {t('reset.forgot')}
        </LinkButton>
      </p>
      {props.footer ?? <p className="mt-6 text-xs text-black/60">{t('auth.noAccountHint')}</p>}
    </AuthFrame>
  );
}

/**
 * Asking for a reset link (P0.5d; FR-IAM-09). The answer never says whether the address has
 * an account, and neither does this screen.
 */
export function ForgotPassword(props: { email?: string; aside: ReactNode; onBack: () => void }) {
  const { t } = useTranslation();
  const [email, setEmail] = useState(props.email ?? '');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const { busy, error, submit } = useSubmit(
    () => api('POST', '/api/v1/auth/password-reset/request', { email }),
    () => setSentTo(email.trim()),
  );
  const back = (
    <p className="mt-6">
      <LinkButton onClick={props.onBack} testId="back-to-sign-in">
        {t('reset.backToSignIn')}
      </LinkButton>
    </p>
  );
  if (sentTo !== null) {
    return (
      <AuthFrame title={t('reset.sentTitle')} aside={props.aside}>
        <div role="status" data-testid="reset-sent">
          <p className="break-words text-sm">{t('reset.sent', { email: sentTo })}</p>
          <p className="mt-4 text-sm text-black/70">{t('reset.sentHint')}</p>
        </div>
        {back}
      </AuthFrame>
    );
  }
  return (
    <AuthFrame
      title={t('reset.requestTitle')}
      subtitle={t('reset.requestSubtitle')}
      aside={props.aside}
    >
      <form className="space-y-4" onSubmit={(e) => void submit(e)} noValidate>
        <ErrorBanner error={error} />
        <Field
          label={t('auth.email')}
          name="email"
          type="email"
          inputMode="email"
          autoComplete="username"
          maxLength={254}
          value={email}
          onChange={setEmail}
          error={fieldError(error, 'email')}
          autoFocus
        />
        <PrimaryButton busy={busy} testId="reset-send">
          {busy ? t('auth.working') : t('reset.send')}
        </PrimaryButton>
      </form>
      {back}
    </AuthFrame>
  );
}

export function MfaChallenge(props: {
  onState: (s: SessionState) => void;
  onCancel: () => void;
  aside: ReactNode;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'totp' | 'recovery'>('totp');
  const [code, setCode] = useState('');
  const { busy, error, submit } = useSubmit(
    () =>
      api<{ state: SessionState }>(
        'POST',
        mode === 'totp' ? '/api/v1/auth/mfa/verify' : '/api/v1/auth/mfa/recovery',
        { code },
      ),
    (r) => props.onState(r.state),
  );
  return (
    <AuthFrame
      title={t('auth.mfaTitle')}
      subtitle={mode === 'totp' ? t('auth.mfaSubtitle') : t('auth.recoverySubtitle')}
      aside={props.aside}
    >
      <form className="space-y-4" onSubmit={(e) => void submit(e)} noValidate>
        <ErrorBanner error={error} />
        {mode === 'totp' ? (
          <Field
            key="totp"
            label={t('auth.code')}
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={setCode}
            autoFocus
          />
        ) : (
          <Field
            key="rec"
            label={t('auth.recoveryCode')}
            name="recovery"
            autoComplete="off"
            value={code}
            onChange={setCode}
            hint={t('auth.recoveryHint')}
            autoFocus
          />
        )}
        <PrimaryButton busy={busy} testId="mfa-submit">
          {busy ? t('auth.working') : t('auth.verify')}
        </PrimaryButton>
      </form>
      <div className="mt-6 flex flex-wrap justify-between gap-3">
        <LinkButton
          testId="mfa-toggle"
          onClick={() => {
            setMode(mode === 'totp' ? 'recovery' : 'totp');
            setCode('');
          }}
        >
          {mode === 'totp' ? t('auth.useRecoveryCode') : t('auth.useAuthenticator')}
        </LinkButton>
        <LinkButton onClick={props.onCancel}>{t('auth.cancel')}</LinkButton>
      </div>
    </AuthFrame>
  );
}

/** Groups a base32 secret as XXXX XXXX … for manual entry. */
function groupSecret(s: string): string {
  return s.replace(/(.{4})/g, '$1 ').trim();
}

export function Enroll(props: {
  session: SessionInfo;
  onDone: (state: SessionState, codes: string[]) => void;
  onCancel: () => void;
  aside: ReactNode;
}) {
  const { t } = useTranslation();
  const [setup, setSetup] = useState<{ secret: string; uri: string; qr: string } | null>(null);
  const [startError, setStartError] = useState<unknown>(null);
  const [code, setCode] = useState('');

  useEffect(() => {
    let active = true;
    api<{ secret: string; uri: string }>('POST', '/api/v1/auth/mfa/enrollment')
      .then(async (s) => {
        const qr = await QRCode.toDataURL(s.uri, {
          margin: 1,
          width: 192,
          color: { dark: '#000000', light: '#ffffff' },
        });
        if (active) setSetup({ ...s, qr });
      })
      .catch((e: unknown) => {
        if (active) setStartError(e);
      });
    return () => {
      active = false;
    };
  }, []);

  const { busy, error, submit } = useSubmit(
    () =>
      api<{ state: SessionState; recoveryCodes: string[] }>(
        'POST',
        '/api/v1/auth/mfa/enrollment/confirm',
        { code },
      ),
    (r) => props.onDone(r.state, r.recoveryCodes),
  );

  const reenroll = props.session.state === 'MFA_REENROLLMENT_REQUIRED';
  return (
    <AuthFrame
      title={t('auth.enrollTitle')}
      subtitle={
        reenroll
          ? t('auth.reenrollSubtitle')
          : props.session.mfa.required
            ? t('auth.enrollRequired')
            : t('auth.enrollOptional')
      }
      aside={props.aside}
    >
      <ErrorBanner error={startError} />
      {setup && (
        <form className="space-y-4" onSubmit={(e) => void submit(e)} noValidate>
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>{t('auth.enrollStep1')}</li>
            <li>{t('auth.enrollStep2')}</li>
          </ol>
          <div className="flex flex-col items-center gap-3 rounded border border-black/15 p-4">
            <img
              src={setup.qr}
              alt={t('auth.qrAlt')}
              width={192}
              height={192}
              className="size-48"
            />
            <p className="text-xs text-black/60">{t('auth.manualKey')}</p>
            <code
              data-testid="totp-secret"
              className="break-all text-center font-mono text-sm tracking-wider"
            >
              {groupSecret(setup.secret)}
            </code>
          </div>
          <ErrorBanner error={error} />
          <Field
            label={t('auth.code')}
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={setCode}
          />
          <PrimaryButton busy={busy} testId="enroll-submit">
            {busy ? t('auth.working') : t('auth.enrollConfirm')}
          </PrimaryButton>
        </form>
      )}
      {!setup && !startError && <p className="text-sm text-black/60">{t('auth.working')}</p>}
      <div className="mt-6">
        <LinkButton onClick={props.onCancel}>
          {props.session.state === 'AUTHENTICATED' ? t('auth.back') : t('auth.signOut')}
        </LinkButton>
      </div>
    </AuthFrame>
  );
}

/** MFA-01: codes are shown once; the user confirms they saved them before continuing. */
export function RecoveryCodes(props: {
  codes: string[];
  onContinue: () => void;
  aside: ReactNode;
}) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState(false);
  const download = () => {
    const blob = new Blob([`STOCKWISE recovery codes\n\n${props.codes.join('\n')}\n`], {
      type: 'text/plain',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'stockwise-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <AuthFrame title={t('auth.codesTitle')} subtitle={t('auth.codesSubtitle')} aside={props.aside}>
      <ul
        data-testid="recovery-codes"
        className="grid grid-cols-2 gap-2 rounded border border-black/15 p-4 font-mono text-sm"
      >
        {props.codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-4">
        <LinkButton onClick={download}>{t('auth.download')}</LinkButton>
        <LinkButton onClick={() => window.print()}>{t('auth.print')}</LinkButton>
      </div>
      <label className="mt-6 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1 size-4 accent-black"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          data-testid="codes-saved"
        />
        <span>{t('auth.codesSaved')}</span>
      </label>
      <div className="mt-4">
        <button
          type="button"
          disabled={!saved}
          onClick={props.onContinue}
          data-testid="codes-continue"
          className="w-full rounded bg-black px-4 py-2.5 text-sm font-semibold text-white hover:bg-black/80 disabled:cursor-not-allowed disabled:bg-black/30"
        >
          {t('auth.continue')}
        </button>
      </div>
    </AuthFrame>
  );
}

export function TenantPicker(props: {
  memberships: Membership[];
  onChosen: () => void;
  onCancel: () => void;
  aside: ReactNode;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const choose = async (tenantId: string) => {
    setBusy(tenantId);
    setError(null);
    try {
      await api('POST', '/api/v1/auth/tenant', { tenantId });
      props.onChosen();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <AuthFrame
      title={t('tenant.chooseTitle')}
      subtitle={t('tenant.chooseSubtitle')}
      aside={props.aside}
    >
      <ErrorBanner error={error} />
      {props.memberships.length === 0 ? (
        <p className="text-sm">{t('tenant.none')}</p>
      ) : (
        <ul className="space-y-2">
          {props.memberships.map((m) => (
            <li key={m.tenantId}>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void choose(m.tenantId)}
                className="flex w-full items-center justify-between gap-3 rounded border border-black/20 px-4 py-3 text-left hover:border-black hover:bg-black/[0.03] disabled:cursor-wait"
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{m.name}</span>
                  <span className="block font-mono text-xs text-black/60">{m.code}</span>
                </span>
                <span aria-hidden="true">→</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-6">
        <LinkButton onClick={props.onCancel}>{t('auth.signOut')}</LinkButton>
      </div>
    </AuthFrame>
  );
}
