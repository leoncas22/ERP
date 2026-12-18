import { type ReactNode, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from './client';

/** Small monochrome building blocks shared by the sign-in and security screens. */

export function Field(props: {
  label: string;
  name: string;
  type?: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete?: string;
  inputMode?: 'numeric' | 'text' | 'email';
  hint?: string;
  error?: string | undefined;
  autoFocus?: boolean;
  maxLength?: number;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  const describedBy = [props.hint ? hintId : '', props.error ? errId : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium">
        {props.label}
      </label>
      <input
        id={id}
        name={props.name}
        type={props.type ?? 'text'}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        autoComplete={props.autoComplete}
        inputMode={props.inputMode}
        autoFocus={props.autoFocus}
        maxLength={props.maxLength}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={`mt-1 block w-full rounded border bg-white px-3 py-2 text-base text-black outline-none focus:border-black focus:ring-2 focus:ring-black/20 ${
          props.error ? 'border-black border-2' : 'border-black/30'
        }`}
      />
      {props.hint && (
        <p id={hintId} className="mt-1 text-xs text-black/60">
          {props.hint}
        </p>
      )}
      {props.error && (
        <p id={errId} className="mt-1 text-xs font-semibold text-black">
          <span aria-hidden="true">✕ </span>
          {props.error}
        </p>
      )}
    </div>
  );
}

export function PrimaryButton(props: {
  children: ReactNode;
  busy?: boolean;
  type?: 'submit' | 'button';
  onClick?: () => void;
  testId?: string;
}) {
  return (
    <button
      type={props.type ?? 'submit'}
      disabled={props.busy}
      onClick={props.onClick}
      data-testid={props.testId}
      className="w-full rounded bg-black px-4 py-2.5 text-sm font-semibold text-white hover:bg-black/80 disabled:cursor-wait disabled:bg-black/40"
    >
      {props.children}
    </button>
  );
}

export function LinkButton(props: { children: ReactNode; onClick: () => void; testId?: string }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      data-testid={props.testId}
      className="text-sm font-medium underline underline-offset-4 hover:no-underline"
    >
      {props.children}
    </button>
  );
}

/** Error summary for a failed request: the server's localized message, plus retry time. */
export function ErrorBanner({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (!error) return null;
  const e = error instanceof ApiError ? error : null;
  const message = e && e.status !== 0 ? e.message : t('auth.networkError');
  return (
    <div role="alert" className="rounded border-2 border-black bg-black/[0.04] px-3 py-2 text-sm">
      <p className="font-semibold">{message}</p>
      {e?.retryAfterSeconds !== undefined && (
        <p className="mt-1 text-black/70">
          {t('auth.retryAfter', { minutes: Math.max(1, Math.ceil(e.retryAfterSeconds / 60)) })}
        </p>
      )}
    </div>
  );
}

export function fieldError(error: unknown, field: string): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  return error.fields.find((f) => f.field === field)?.message;
}
