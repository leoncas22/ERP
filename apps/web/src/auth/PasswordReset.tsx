import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from './client';
import { AuthFrame, ForgotPassword, useSubmit } from './screens';
import { ErrorBanner, Field, fieldError, LinkButton, PrimaryButton } from './ui';

/**
 * Choosing a new password with the emailed link. The token lives only in component state. No
 * session is opened: the person signs in again, with their second factor when they have one.
 */
export function NewPassword(props: {
  token: string;
  aside: ReactNode;
  /** The password was changed: every session, also one in this browser, has ended. */
  onChanged: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<'form' | 'done' | 'again'>('form');
  const { busy, error, submit } = useSubmit(
    () =>
      api('POST', '/api/v1/auth/password-reset/complete', {
        token: props.token,
        newPassword: password,
      }),
    () => {
      setPassword('');
      setStep('done');
      props.onChanged();
    },
  );
  if (step === 'again') return <ForgotPassword aside={props.aside} onBack={props.onDismiss} />;
  if (step === 'done') {
    return (
      <AuthFrame title={t('reset.doneTitle')} aside={props.aside}>
        <p className="text-sm" role="status" data-testid="reset-done">
          {t('reset.done')}
        </p>
        <div className="mt-6">
          <PrimaryButton type="button" onClick={props.onDismiss} testId="reset-sign-in">
            {t('auth.signIn')}
          </PrimaryButton>
        </div>
      </AuthFrame>
    );
  }
  const invalid = error instanceof ApiError && error.code === 'INVITATION_INVALID';
  return (
    <AuthFrame
      title={t('reset.newTitle')}
      {...(invalid ? {} : { subtitle: t('reset.newSubtitle') })}
      aside={props.aside}
    >
      {invalid ? (
        <>
          <ErrorBanner error={error} />
          <p className="my-4 text-sm text-black/70">{t('reset.invalidHelp')}</p>
          <PrimaryButton type="button" onClick={() => setStep('again')} testId="reset-again">
            {t('reset.again')}
          </PrimaryButton>
        </>
      ) : (
        <form className="space-y-4" onSubmit={(e) => void submit(e)} noValidate>
          <ErrorBanner error={error} />
          <Field
            label={t('security.newPassword')}
            name="newPassword"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={setPassword}
            hint={t('security.passwordRules')}
            error={fieldError(error, 'newPassword')}
            autoFocus
          />
          <PrimaryButton busy={busy} testId="reset-save">
            {busy ? t('auth.working') : t('reset.save')}
          </PrimaryButton>
        </form>
      )}
      <p className="mt-6">
        <LinkButton onClick={props.onDismiss} testId="reset-dismiss">
          {t('reset.dismiss')}
        </LinkButton>
      </p>
    </AuthFrame>
  );
}
