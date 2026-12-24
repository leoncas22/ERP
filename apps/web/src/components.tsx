import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from './auth/client';
import { ErrorBanner } from './auth/ui';
import { DEFAULT_COMPANY_CONTEXT, formatDateTime } from './i18n/format';
import type { Page } from './org/manage';

/** Building blocks of the administration pages. Monochrome: state is text, borders and weight. */

export const btn =
  'rounded border border-black px-3 py-1.5 text-sm font-medium hover:bg-black hover:text-white disabled:cursor-wait disabled:opacity-40';
export const btnPrimary =
  'rounded bg-black px-4 py-2 text-sm font-semibold text-white hover:bg-black/80 disabled:cursor-wait disabled:bg-black/40';

export function Panel(props: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="rounded border border-black/15 p-4 md:p-5" data-testid={props.testId}>
      <h2 className="mb-3 text-base font-semibold">{props.title}</h2>
      {props.children}
    </section>
  );
}

export function Tag(props: { children: ReactNode }) {
  return (
    <span className="shrink-0 rounded border border-black/30 px-1.5 text-[11px] leading-5 text-black/70">
      {props.children}
    </span>
  );
}

/** Field messages the form has no input for (e.g. "warehouses: still active"). */
export function ErrorDetails(props: { error: unknown; known?: readonly string[] }) {
  if (props.error === null) return null;
  const e = props.error instanceof ApiError ? props.error : null;
  const other = (e?.fields ?? []).filter((f) => !props.known?.includes(f.field));
  return (
    <div className="space-y-1">
      <ErrorBanner error={props.error} />
      {other.length > 0 && (
        <ul className="list-inside list-disc text-sm" data-testid="error-fields">
          {other.map((f) => (
            <li key={`${f.field}:${f.code}`}>{f.message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Tabs<K extends string>(props: {
  label: string;
  tabs: readonly { key: K; label: string }[];
  selected: K;
  onSelect: (key: K) => void;
  testId: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={props.label}
      className="-mx-4 flex gap-1 overflow-x-auto border-b border-black/15 px-4 md:mx-0 md:px-0"
    >
      {props.tabs.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={props.selected === key}
          data-testid={`${props.testId}-${key}`}
          onClick={() => props.onSelect(key)}
          className={`shrink-0 border-b-2 px-3 py-2 text-sm ${
            props.selected === key
              ? 'border-black font-semibold'
              : 'border-transparent text-black/60 hover:text-black'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * True while the organization is suspended (UX-SEC-04): everything stays readable and every
 * control that would change data is disabled. The API refuses the writes in any case.
 */
export const ReadOnly = createContext(false);
export const useReadOnly = () => useContext(ReadOnly);

/** Controls that change data. */
export function Writable(props: { children: ReactNode }) {
  return (
    <fieldset disabled={useReadOnly()} className="contents">
      {props.children}
    </fieldset>
  );
}

export const selectClass =
  'mt-1 block w-full min-w-0 rounded border border-black/30 bg-white px-2 py-2 text-sm';

export const when = (iso: string) => formatDateTime(new Date(iso), DEFAULT_COMPANY_CONTEXT);

/** A cursor-paginated list: first page on mount and on `reload`, further pages on demand. */
export function useList<T extends { id: string }>(path: string) {
  const [items, setItems] = useState<T[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let active = true;
    api<Page<T>>('GET', path).then(
      (p) => {
        if (!active) return;
        setItems(p.items);
        setCursor(p.nextCursor);
        setError(null);
      },
      (e: unknown) => active && setError(e),
    );
    return () => {
      active = false;
    };
  }, [path, round]);

  const more = async () => {
    if (!cursor) return;
    try {
      const sep = path.includes('?') ? '&' : '?';
      const p = await api<Page<T>>('GET', `${path}${sep}cursor=${encodeURIComponent(cursor)}`);
      setItems((old) => [...(old ?? []), ...p.items]);
      setCursor(p.nextCursor);
    } catch (e) {
      setError(e);
    }
  };
  /** Shows the changed row at once, without losing the pages already loaded. */
  const replace = (item: T) =>
    setItems((old) => old?.map((x) => (x.id === item.id ? item : x)) ?? null);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  return { items, error, hasMore: cursor !== null, more, replace, reload };
}

export function List<T extends { id: string }>(props: {
  list: ReturnType<typeof useList<T>>;
  testId: string;
  children: (item: T) => ReactNode;
}) {
  const { t } = useTranslation();
  const { items, error, hasMore, more } = props.list;
  return (
    <>
      <ErrorDetails error={error} />
      {items === null && error === null && (
        <p className="text-sm text-black/60" aria-live="polite">
          {t('auth.working')}
        </p>
      )}
      {items?.length === 0 && <p className="text-sm text-black/60">{t('users.empty')}</p>}
      {items && items.length > 0 && (
        <ul className="divide-y divide-black/10" data-testid={props.testId}>
          {items.map(props.children)}
        </ul>
      )}
      {hasMore && (
        <button type="button" className={`${btn} mt-3`} onClick={() => void more()}>
          {t('users.loadMore')}
        </button>
      )}
    </>
  );
}

/** A button that asks once more before it acts; the answer row can hold an extra input. */
export function ConfirmButton(props: {
  label: string;
  question: string;
  testId: string;
  run: () => Promise<void>;
  children?: ReactNode;
  /** False keeps the confirming button disabled, e.g. until a code has been typed. */
  ready?: boolean;
}) {
  const readOnly = useReadOnly();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <button
        type="button"
        className={btn}
        disabled={readOnly}
        data-testid={props.testId}
        onClick={() => setOpen(true)}
      >
        {props.label}
      </button>
    );
  }
  return (
    <form
      className="w-full space-y-3 rounded border border-black/30 p-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        void props.run().finally(() => {
          setBusy(false);
        });
      }}
    >
      <p className="text-sm font-medium">{props.question}</p>
      {props.children}
      <div className="flex gap-2">
        <button
          type="submit"
          className={btnPrimary}
          disabled={busy || readOnly || props.ready === false}
          data-testid={`${props.testId}-confirm`}
        >
          {t('manage.confirm')}
        </button>
        <button type="button" className={btn} onClick={() => setOpen(false)}>
          {t('manage.cancel')}
        </button>
      </div>
    </form>
  );
}
