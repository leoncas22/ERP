import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type SessionInfo } from './client';
import { ErrorBanner, Field, fieldError } from './ui';

/**
 * Account security page (FR-MFA-01/02, NFR-SEC-05): password change (signs out other
 * sessions), two-step verification status, recovery-code regeneration (step-up with a
 * current authenticator code).
 */
export function SecurityPage(props: {
  session: SessionInfo;
  onEnroll: () => void;
  onCodes: (codes: string[]) => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const { mfa } = props.session;
  const low = mfa.recoveryCodesRemaining !== null && mfa.recoveryCodesRemaining <= 2;

  return (
    <div className="mx-auto max-w-2xl space-y-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{t('security.title')}</h1>
        <p className="mt-2 text-sm text-black/60">
          {t('security.subtitle', { email: props.session.identity.email })}
        </p>
      </div>

      <section aria-labelledby="mfa-heading" className="rounded border border-black/15 p-5">
        <h2 id="mfa-heading" className="text-lg font-semibold">
          {t('security.mfaHeading')}
        </h2>
        <p className="mt-2 flex items-center gap-2 text-sm" data-testid="mfa-status">
          <span
            aria-hidden="true"
            className={`inline-block size-3 rounded-full border-2 border-black ${mfa.enrolled ? 'bg-black' : ''}`}
          />
          {mfa.enrolled
            ? t('security.mfaOn')
            : mfa.required
              ? t('security.mfaRequiredOff')
              : t('security.mfaOff')}
        </p>
        {mfa.enrolled && mfa.recoveryCodesRemaining !== null && (
          <p
            className={`mt-2 text-sm ${low ? 'font-semibold' : 'text-black/70'}`}
            role={low ? 'status' : undefined}
          >
            {low && <span aria-hidden="true">⚠ </span>}
            {t('security.codesRemaining', { count: mfa.recoveryCodesRemaining })}
            {low && ` ${t('security.codesLow')}`}
          </p>
        )}
        {!mfa.enrolled && (
          <button
            type="button"
            onClick={props.onEnroll}
            className="mt-4 rounded bg-black px-4 py-2 text-sm font-semibold text-white hover:bg-black/80"
          >
            {t('security.enable')}
          </button>
        )}
        {mfa.enrolled && <RegenerateCodes onCodes={props.onCodes} />}
      </section>

      <ChangePassword enrolled={mfa.enrolled} onChanged={props.onChanged} />
    </div>
  );
}

function RegenerateCodes(props: { onCodes: (codes: string[]) => void }) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ recoveryCodes: string[] }>('POST', '/api/v1/auth/mfa/recovery-codes', {
        code,
      });
      props.onCodes(r.recoveryCodes);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="mt-6 space-y-3 border-t border-black/10 pt-5"
      onSubmit={(e) => void submit(e)}
      noValidate
    >
      <h3 className="text-sm font-semibold">{t('security.regenerateHeading')}</h3>
      <p className="text-sm text-black/70">{t('security.regenerateHelp')}</p>
      <ErrorBanner error={error} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="sm:w-48">
          <Field
            label={t('auth.code')}
            name="regen-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={setCode}
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="rounded border border-black px-4 py-2 text-sm font-semibold hover:bg-black hover:text-white disabled:cursor-wait"
        >
          {t('security.regenerate')}
        </button>
      </div>
    </form>
  );
}

function ChangePassword(props: { enrolled: boolean; onChanged: () => void }) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await api('POST', '/api/v1/auth/password', {
        currentPassword: current,
        newPassword: next,
        ...(props.enrolled ? { code } : {}),
      });
      setCurrent('');
      setNext('');
      setCode('');
      setDone(true);
      props.onChanged();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="pw-heading" className="rounded border border-black/15 p-5">
      <h2 id="pw-heading" className="text-lg font-semibold">
        {t('security.passwordHeading')}
      </h2>
      <p className="mt-2 text-sm text-black/70">{t('security.passwordHelp')}</p>
      <form className="mt-4 space-y-4" onSubmit={(e) => void submit(e)} noValidate>
        {done && (
          <p role="status" className="rounded border border-black px-3 py-2 text-sm font-semibold">
            <span aria-hidden="true">✓ </span>
            {t('security.passwordChanged')}
          </p>
        )}
        {error && !fieldError(error, 'newPassword') ? <ErrorBanner error={error} /> : null}
        <Field
          label={t('security.currentPassword')}
          name="current"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={setCurrent}
        />
        <Field
          label={t('security.newPassword')}
          name="new"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={setNext}
          hint={t('security.passwordRules')}
          error={fieldError(error, 'newPassword')}
        />
        {props.enrolled && (
          <Field
            label={t('auth.code')}
            name="pw-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={setCode}
          />
        )}
        <button
          type="submit"
          disabled={busy}
          className="rounded bg-black px-4 py-2 text-sm font-semibold text-white hover:bg-black/80 disabled:cursor-wait disabled:bg-black/40"
        >
          {busy ? t('auth.working') : t('security.changePassword')}
        </button>
      </form>
    </section>
  );
}
