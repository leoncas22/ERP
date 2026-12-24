import type { ReactNode } from 'react';
import { ApiError } from './auth/client';
import { ErrorBanner } from './auth/ui';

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
