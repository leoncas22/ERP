import { type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_COMPANY_CONTEXT, formatDateTime } from '../i18n/format';
import { api, type SessionInfo, type SessionState } from './client';
import { AuthFrame, SignIn, useSubmit } from './screens';
import { ErrorBanner, Field, fieldError, LinkButton, PrimaryButton } from './ui';

export interface InvitationPreview {
  tenantName: string;
  email: string;
  expiresAt: string;
  accountExists: boolean;
  /** The name the inviter gave, if any; the person can change it. */
  displayName: string | null;
}

/**
 * Accepting an invitation (P0.5c; FR-IAM-02, US-IAM-01). The token came from the emailed link
 * and lives only in component state. A new person creates an account; somebody who already has
 * one signs in with that address first (US-IAM-01 AC3).
 */
export function AcceptInvitation(props: {
  token: string;
  session: SessionInfo | null;
  aside: ReactNode;
  /** Signed in, or accepted: the gate reloads the session and decides what comes next. */
  onSignedIn: () => void;
  onAccepted: () => void;
  onSignOut: () => void;
  /** Leaves the invitation and continues as usual. */
  onDismiss: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    let active = true;
    api<InvitationPreview>('POST', '/api/v1/auth/invitations/preview', { token: props.token }).then(
      (p) => {
        if (!active) return;
        setPreview(p);
        setDisplayName(p.displayName ?? '');
      },
      (e: unknown) => active && setLoadError(e),
    );
    return () => {
      active = false;
    };
  }, [props.token]);

  const { busy, error, submit } = useSubmit(
    () =>
      api<{ state: SessionState }>('POST', '/api/v1/auth/invitations/accept', {
        token: props.token,
        ...(preview?.accountExists
          ? {}
          : { account: { displayName, password, language: i18n.language } }),
      }),
    props.onAccepted,
  );

  const notNow = (
    <p className="mt-6">
      <LinkButton onClick={props.onDismiss} testId="invitation-dismiss">
        {t('invitation.dismiss')}
      </LinkButton>
    </p>
  );

  if (loadError !== null || !preview) {
    return (
      <AuthFrame title={t('invitation.title')} aside={props.aside}>
        {loadError === null ? (
          <p className="text-sm text-black/60">{t('auth.working')}</p>
        ) : (
          <>
            <ErrorBanner error={loadError} />
            <p className="mt-4 text-sm text-black/70">{t('invitation.invalidHelp')}</p>
            {notNow}
          </>
        )}
      </AuthFrame>
    );
  }

  const { tenantName: tenant, email } = preview;
  if (props.session && props.session.identity.email !== email) {
    return (
      <AuthFrame title={t('invitation.joinTitle', { tenant })} aside={props.aside}>
        <p className="text-sm" data-testid="invitation-other-account">
          {t('invitation.otherAccount', { email, current: props.session.identity.email })}
        </p>
        <div className="mt-6">
          <PrimaryButton type="button" onClick={props.onSignOut} testId="invitation-sign-out">
            {t('auth.signOut')}
          </PrimaryButton>
        </div>
        {notNow}
      </AuthFrame>
    );
  }
  if (preview.accountExists && !props.session) {
    return (
      <SignIn
        aside={props.aside}
        onState={props.onSignedIn}
        title={t('invitation.joinTitle', { tenant })}
        subtitle={t('invitation.signInFirst', { email })}
        email={email}
        footer={notNow}
      />
    );
  }
  return (
    <AuthFrame
      title={t('invitation.joinTitle', { tenant })}
      subtitle={
        preview.accountExists
          ? t('invitation.confirm', { email })
          : t('invitation.newAccount', { email })
      }
      aside={props.aside}
    >
      <form className="space-y-4" onSubmit={(e) => void submit(e)} noValidate>
        <ErrorBanner error={error} />
        {!preview.accountExists && (
          <>
            {/* Lets a password manager store the address with the new password. */}
            <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
            <Field
              label={t('invitation.displayName')}
              name="displayName"
              autoComplete="name"
              maxLength={120}
              value={displayName}
              onChange={setDisplayName}
              error={fieldError(error, 'account.displayName') ?? fieldError(error, 'displayName')}
              autoFocus
            />
            <Field
              label={t('auth.passwordLabel')}
              name="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={setPassword}
              hint={t('security.passwordRules')}
              error={fieldError(error, 'account.password') ?? fieldError(error, 'password')}
            />
          </>
        )}
        <PrimaryButton busy={busy} testId="invitation-accept">
          {busy ? t('auth.working') : t('invitation.accept')}
        </PrimaryButton>
      </form>
      <p className="mt-4 text-xs text-black/60">
        {t('invitation.expires', {
          time: formatDateTime(new Date(preview.expiresAt), DEFAULT_COMPANY_CONTEXT),
        })}
      </p>
      {notNow}
    </AuthFrame>
  );
}
