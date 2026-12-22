import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { api, ApiError, type SessionInfo } from '../auth/client';
import { ErrorBanner } from '../auth/ui';
import {
  type Branch,
  byStatusThenCode,
  changedFields,
  type Company,
  COMPANY_LOCALES,
  type CompanySettings,
  createUnit,
  DOCUMENT_TYPES,
  listAll,
  localTime,
  newIdempotencyKey,
  nullable,
  type Numbering,
  setStatus,
  type TaxLocation,
  TIMEZONES,
  type UnitKind,
  type UnitOf,
  updateUnit,
} from './manage';

/**
 * Organization setup (P0.5b; FR-ORG-02/03, FR-L10N-02…09): companies with their branches,
 * business units, warehouses and Tax Business Locations, company settings and identifiers,
 * and document numbering. Shown to users who hold `tenant.org.manage`; the API enforces every
 * rule again. Monochrome: state is carried by text, borders and weight.
 */

type Tab = 'company' | 'branches' | 'businessUnits' | 'warehouses' | 'taxLocations' | 'numbering';
const TABS: readonly Tab[] = [
  'company',
  'branches',
  'businessUnits',
  'warehouses',
  'taxLocations',
  'numbering',
];

type Values = Record<string, string | boolean>;
interface FieldSpec {
  key: string;
  label: string;
  kind: 'text' | 'code' | 'textarea' | 'select' | 'checkbox' | 'date' | 'digits';
  options?: { value: string; label: string }[];
  hint?: string;
  /** Blank text is sent as null. */
  nullable?: boolean;
  createOnly?: boolean;
  disabled?: boolean;
}

const btn =
  'rounded border border-black px-3 py-1.5 text-sm font-medium hover:bg-black hover:text-white disabled:cursor-wait disabled:opacity-40';
const btnPrimary =
  'rounded bg-black px-4 py-2 text-sm font-semibold text-white hover:bg-black/80 disabled:cursor-wait disabled:bg-black/40';

export function ManagePage(props: { session: SessionInfo; canNumbering: boolean }) {
  const { t } = useTranslation();
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [companyId, setCompanyId] = useState<string>('');
  const [tab, setTab] = useState<Tab>('company');
  const [creatingCompany, setCreatingCompany] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async (select?: string) => {
    setError(null);
    try {
      const list = byStatusThenCode(await listAll('company'));
      setCompanies(list);
      setCompanyId(
        (current) => select ?? (list.some((c) => c.id === current) ? current : (list[0]?.id ?? '')),
      );
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => {
    let active = true;
    listAll('company').then(
      (list) => {
        if (!active) return;
        const sorted = byStatusThenCode(list);
        setCompanies(sorted);
        setCompanyId(sorted[0]?.id ?? '');
      },
      (e: unknown) => active && setError(e),
    );
    return () => {
      active = false;
    };
  }, []);

  const company = companies?.find((c) => c.id === companyId) ?? null;
  const tabs = TABS.filter((x) => x !== 'numbering' || props.canNumbering);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{t('manage.title')}</h1>
        <p className="mt-2 text-sm text-black/60">
          {t('manage.subtitle', { tenant: props.session.activeTenant?.name ?? '—' })}
        </p>
      </div>

      {error !== null && <ErrorBanner error={error} />}
      {companies === null && error === null && (
        <p className="text-sm text-black/60" aria-live="polite">
          {t('auth.working')}
        </p>
      )}

      {companies && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="block min-w-0 flex-1 text-sm font-medium">
            {t('manage.company')}
            <select
              data-testid="company-select"
              value={companyId}
              onChange={(e) => {
                setCompanyId(e.target.value);
                setCreatingCompany(false);
              }}
              className="mt-1 block w-full rounded border border-black/30 bg-white px-3 py-2 text-base"
            >
              {companies.length === 0 && <option value="">{t('manage.noCompanies')}</option>}
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.name}
                  {c.status === 'INACTIVE' ? ` (${t('org.inactive')})` : ''}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={btn}
            data-testid="new-company"
            onClick={() => setCreatingCompany(true)}
          >
            {t('manage.newCompany')}
          </button>
        </div>
      )}

      {creatingCompany && (
        <Panel title={t('manage.newCompany')}>
          <p className="mb-3 text-xs text-black/60">{t('manage.newCompanyHelp')}</p>
          <UnitForm
            kind="company"
            specs={unitSpecs('company', t)}
            onCancel={() => setCreatingCompany(false)}
            onSaved={(c) => {
              setCreatingCompany(false);
              setTab('company');
              void load(c.id);
            }}
          />
        </Panel>
      )}

      {company && (
        <>
          <div
            role="tablist"
            aria-label={t('manage.sections')}
            className="-mx-4 flex gap-1 overflow-x-auto border-b border-black/15 px-4 md:mx-0 md:px-0"
          >
            {tabs.map((x) => (
              <button
                key={x}
                type="button"
                role="tab"
                aria-selected={tab === x}
                data-testid={`setup-tab-${x}`}
                onClick={() => setTab(x)}
                className={`shrink-0 border-b-2 px-3 py-2 text-sm ${
                  tab === x
                    ? 'border-black font-semibold'
                    : 'border-transparent text-black/60 hover:text-black'
                }`}
              >
                {t(`manage.tabs.${x}`)}
              </button>
            ))}
          </div>

          {/* Remount per company so forms never carry another company's state. */}
          <div key={company.id} role="tabpanel">
            {tab === 'company' && (
              <CompanyTab company={company} onChanged={() => void load(company.id)} />
            )}
            {tab === 'branches' && <BranchesTab company={company} />}
            {tab === 'businessUnits' && (
              <UnitsTab
                kind="business_unit"
                company={company}
                query={{ companyId: company.id }}
                extraBody={{ companyId: company.id }}
              />
            )}
            {tab === 'warehouses' && <WarehousesTab company={company} />}
            {tab === 'taxLocations' && (
              <UnitsTab
                kind="tax_location"
                company={company}
                query={{ companyId: company.id }}
                extraBody={{ companyId: company.id }}
              />
            )}
            {tab === 'numbering' && <NumberingTab company={company} />}
          </div>
        </>
      )}
    </div>
  );
}

// ---- Field specifications ------------------------------------------------------------------

type T = TFunction;

function unitSpecs(
  kind: UnitKind,
  t: T,
  extra: Partial<Record<string, FieldSpec['options']>> = {},
) {
  const base: FieldSpec[] = [
    { key: 'code', label: t('manage.field.code'), kind: 'code', hint: t('manage.hint.code') },
    { key: 'name', label: t('manage.field.name'), kind: 'text' },
  ];
  const address: FieldSpec = {
    key: 'address',
    label: t('manage.field.address'),
    kind: 'textarea',
    nullable: true,
  };
  switch (kind) {
    case 'branch':
      return [
        ...base,
        {
          key: 'timezoneOverride',
          label: t('manage.field.timezoneOverride'),
          kind: 'select',
          nullable: true,
          hint: t('manage.hint.timezoneOverride'),
          options: [
            { value: '', label: t('manage.companyTimezone') },
            ...TIMEZONES.map((z) => ({ value: z, label: t(`manage.tz.${z}`) })),
          ],
        },
        {
          key: 'taxLocationId',
          label: t('manage.field.taxLocation'),
          kind: 'select',
          nullable: true,
          options: [{ value: '', label: t('manage.none') }, ...(extra.taxLocations ?? [])],
        },
        address,
      ] satisfies FieldSpec[];
    case 'warehouse':
      return [
        {
          key: 'branchId',
          label: t('manage.field.branch'),
          kind: 'select',
          createOnly: true,
          hint: t('manage.hint.branchFixed'),
          options: extra.branches ?? [],
        },
        ...base,
        { key: 'sellable', label: t('manage.field.sellable'), kind: 'checkbox' },
        address,
      ] satisfies FieldSpec[];
    case 'tax_location':
      return [
        ...base,
        {
          key: 'nitku',
          label: t('manage.field.nitku'),
          kind: 'digits',
          hint: t('manage.hint.nitku'),
        },
        {
          key: 'isHeadOffice',
          label: t('manage.field.isHeadOffice'),
          kind: 'checkbox',
          createOnly: true,
        },
        address,
      ] satisfies FieldSpec[];
    default:
      return [...base, address];
  }
}

function initialValues(specs: FieldSpec[], unit?: object): Values {
  const src = (unit ?? {}) as Record<string, unknown>;
  return Object.fromEntries<string | boolean>(
    specs.map((s): [string, string | boolean] => {
      const v = src[s.key];
      if (s.kind === 'checkbox') return [s.key, unit ? Boolean(v) : s.key === 'sellable'];
      if (!unit && s.kind === 'select' && !s.nullable) return [s.key, s.options?.[0]?.value ?? ''];
      return [s.key, typeof v === 'string' || typeof v === 'number' ? String(v) : ''];
    }),
  );
}

function toBody(specs: FieldSpec[], values: Values): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const s of specs) {
    if (s.disabled) continue;
    const v = values[s.key];
    if (s.kind === 'checkbox') out[s.key] = v === true;
    else if (typeof v === 'string') {
      const text = s.kind === 'code' ? v.trim().toUpperCase() : v.trim();
      out[s.key] = s.nullable ? nullable(text) : text;
    }
  }
  return out;
}

// ---- Generic pieces ------------------------------------------------------------------------

function Panel(props: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="rounded border border-black/15 p-4 md:p-5" data-testid={props.testId}>
      <h2 className="mb-3 text-base font-semibold">{props.title}</h2>
      {props.children}
    </section>
  );
}

function Tag(props: { children: ReactNode }) {
  return (
    <span className="shrink-0 rounded border border-black/30 px-1.5 text-[11px] leading-5 text-black/70">
      {props.children}
    </span>
  );
}

/** Field messages the form has no input for (e.g. "warehouses: still active"). */
function ErrorDetails(props: { error: unknown; known?: readonly string[] }) {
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

function FieldInput(props: {
  spec: FieldSpec;
  value: string | boolean;
  onChange: (v: string | boolean) => void;
  error?: string | undefined;
  disabled?: boolean;
}) {
  const { spec } = props;
  const id = useId();
  const describedBy = [spec.hint ? `${id}-hint` : '', props.error ? `${id}-err` : '']
    .filter(Boolean)
    .join(' ');
  const common = {
    id,
    name: spec.key,
    disabled: props.disabled ?? spec.disabled,
    'aria-invalid': props.error ? true : undefined,
    'aria-describedby': describedBy || undefined,
  } as const;
  const box = `mt-1 block w-full rounded border bg-white px-3 py-2 text-base text-black outline-none focus:border-black focus:ring-2 focus:ring-black/20 disabled:bg-black/[0.04] disabled:text-black/50 ${
    props.error ? 'border-2 border-black' : 'border-black/30'
  }`;
  const help = (
    <>
      {spec.hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-black/60">
          {spec.hint}
        </p>
      )}
      {props.error && (
        <p id={`${id}-err`} className="mt-1 text-xs font-semibold">
          <span aria-hidden="true">✕ </span>
          {props.error}
        </p>
      )}
    </>
  );
  if (spec.kind === 'checkbox') {
    return (
      <div>
        <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium">
          <input
            {...common}
            type="checkbox"
            checked={props.value === true}
            onChange={(e) => props.onChange(e.target.checked)}
            className="size-4 accent-black"
          />
          {spec.label}
        </label>
        {help}
      </div>
    );
  }
  const value = typeof props.value === 'string' ? props.value : '';
  return (
    <div className={spec.kind === 'textarea' ? 'sm:col-span-2' : undefined}>
      <label htmlFor={id} className="block text-sm font-medium">
        {spec.label}
      </label>
      {spec.kind === 'select' ? (
        <select
          {...common}
          value={value}
          onChange={(e) => props.onChange(e.target.value)}
          className={box}
        >
          {spec.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : spec.kind === 'textarea' ? (
        <textarea
          {...common}
          rows={2}
          maxLength={500}
          value={value}
          onChange={(e) => props.onChange(e.target.value)}
          className={box}
        />
      ) : (
        <input
          {...common}
          type={spec.kind === 'date' ? 'date' : 'text'}
          inputMode={spec.kind === 'digits' ? 'numeric' : undefined}
          autoCapitalize={spec.kind === 'code' ? 'characters' : undefined}
          spellCheck={spec.kind === 'code' || spec.kind === 'digits' ? false : undefined}
          maxLength={spec.kind === 'code' ? 20 : spec.kind === 'digits' ? 64 : 200}
          value={value}
          onChange={(e) =>
            props.onChange(spec.kind === 'code' ? e.target.value.toUpperCase() : e.target.value)
          }
          className={`${box} ${spec.kind === 'code' || spec.kind === 'digits' ? 'font-mono' : ''}`}
        />
      )}
      {help}
    </div>
  );
}

/**
 * Create or edit one unit. A create sends an Idempotency-Key that stays the same until it
 * succeeds; an edit sends only the changed fields with the version it was loaded at.
 */
function UnitForm<K extends UnitKind>(props: {
  kind: K;
  specs: FieldSpec[];
  unit?: UnitOf[K];
  extraBody?: Record<string, string>;
  onSaved: (unit: UnitOf[K]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const specs = props.unit ? props.specs.filter((s) => !s.createOnly) : props.specs;
  const [values, setValues] = useState<Values>(() => initialValues(specs, props.unit));
  const [key] = useState(newIdempotencyKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const fieldErr = (f: string) =>
    error instanceof ApiError ? error.fields.find((x) => x.field === f)?.message : undefined;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = toBody(specs, values);
      if (props.unit) {
        const patch = changedFields(props.unit, body);
        props.onSaved(
          Object.keys(patch).length > 1
            ? await updateUnit(props.kind, props.unit.id, patch)
            : props.unit,
        );
      } else {
        props.onSaved(await createUnit(props.kind, { ...props.extraBody, ...body }, key));
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate data-testid="unit-form" className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {specs.map((s) => (
          <FieldInput
            key={s.key}
            spec={s}
            value={values[s.key] ?? ''}
            error={fieldErr(s.key)}
            onChange={(v) => setValues((old) => ({ ...old, [s.key]: v }))}
          />
        ))}
      </div>
      <ErrorDetails error={error} known={specs.map((s) => s.key)} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btnPrimary} disabled={busy} data-testid="save">
          {busy ? t('auth.working') : t('manage.save')}
        </button>
        <button type="button" className={btn} onClick={props.onCancel}>
          {t('manage.cancel')}
        </button>
      </div>
    </form>
  );
}

/** Deactivate or reactivate with an inline confirmation step (no browser dialogs). */
function StatusButton(props: {
  kind: UnitKind;
  unit: { id: string; code: string; version: number; status: 'ACTIVE' | 'INACTIVE' };
  onDone: () => void;
  onError: (e: unknown) => void;
}) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const deactivate = props.unit.status === 'ACTIVE';
  if (!confirming) {
    return (
      <button
        type="button"
        className={btn}
        data-testid="toggle-status"
        onClick={() => setConfirming(true)}
      >
        {deactivate ? t('manage.deactivate') : t('manage.reactivate')}
      </button>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-sm">
        {deactivate
          ? t('manage.confirmDeactivate', { code: props.unit.code })
          : t('manage.confirmReactivate', { code: props.unit.code })}
      </span>
      <button
        type="button"
        className={btnPrimary}
        disabled={busy}
        data-testid="confirm-status"
        onClick={() => {
          setBusy(true);
          setStatus(props.kind, props.unit).then(
            () => {
              setConfirming(false);
              setBusy(false);
              props.onDone();
            },
            (e: unknown) => {
              setConfirming(false);
              setBusy(false);
              props.onError(e);
            },
          );
        }}
      >
        {t('manage.confirm')}
      </button>
      <button type="button" className={btn} onClick={() => setConfirming(false)}>
        {t('manage.cancel')}
      </button>
    </span>
  );
}

// ---- Unit lists ----------------------------------------------------------------------------

interface ListConfig<K extends UnitKind> {
  kind: K;
  company: Company;
  query: Record<string, string>;
  specs?: FieldSpec[];
  extraBody?: Record<string, string>;
  /** Extra tags or text for a row. */
  describe?: (u: UnitOf[K]) => ReactNode;
  /** Shown above the list (e.g. a setup notice). */
  notice?: ReactNode;
  reloadKey?: number;
}

function UnitsTab<K extends UnitKind>(props: ListConfig<K>) {
  const { t } = useTranslation();
  const [items, setItems] = useState<UnitOf[K][] | null>(null);
  /** The unit being edited (its id), 'new' for the create form, or null. */
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  const query = JSON.stringify(props.query);

  useEffect(() => {
    let active = true;
    listAll(props.kind, JSON.parse(query) as Record<string, string>).then(
      (list) => active && setItems(byStatusThenCode(list)),
      (e: unknown) => active && setError(e),
    );
    return () => {
      active = false;
    };
  }, [props.kind, query, tick, props.reloadKey]);

  const reload = () => {
    setEditing(null);
    setTick((n) => n + 1);
  };
  const specs = props.specs ?? unitSpecs(props.kind, t);
  const kind: UnitKind = props.kind;
  const inactiveCompany = props.company.status === 'INACTIVE';

  return (
    <div className="space-y-4">
      {props.notice}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{t(`manage.list.${kind}`)}</h2>
        {editing !== 'new' && !inactiveCompany && (
          <button
            type="button"
            className={btn}
            data-testid="new-unit"
            onClick={() => {
              setError(null);
              setEditing('new');
            }}
          >
            {t(`manage.new.${kind}`)}
          </button>
        )}
      </div>
      {inactiveCompany && <p className="text-sm text-black/70">{t('manage.companyInactive')}</p>}
      {error !== null && <ErrorDetails error={error} />}
      {editing === 'new' && (
        <Panel title={t(`manage.new.${kind}`)}>
          <UnitForm
            kind={props.kind}
            specs={specs}
            {...(props.extraBody ? { extraBody: props.extraBody } : {})}
            onCancel={() => setEditing(null)}
            onSaved={reload}
          />
        </Panel>
      )}
      {items === null && error === null && (
        <p className="text-sm text-black/60">{t('auth.working')}</p>
      )}
      {items?.length === 0 && <p className="text-sm text-black/70">{t('manage.empty')}</p>}
      {items && items.length > 0 && (
        <ul className="divide-y divide-black/10 rounded border border-black/15">
          {items.map((u) => (
            <li key={u.id} className="px-4 py-3" data-testid="unit-row" data-code={u.code}>
              {editing === u.id ? (
                <UnitForm
                  kind={props.kind}
                  specs={specs}
                  unit={u}
                  onCancel={() => setEditing(null)}
                  onSaved={reload}
                />
              ) : (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-mono text-xs font-semibold">{u.code}</span>
                      <span className={u.status === 'ACTIVE' ? 'font-semibold' : 'text-black/60'}>
                        {u.name}
                      </span>
                      {u.status === 'INACTIVE' && <Tag>{t('org.inactive')}</Tag>}
                    </div>
                    {props.describe?.(u)}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {u.status === 'ACTIVE' && (
                      <button
                        type="button"
                        className={btn}
                        data-testid="edit-unit"
                        onClick={() => {
                          setError(null);
                          setEditing(u.id);
                        }}
                      >
                        {t('manage.edit')}
                      </button>
                    )}
                    <StatusButton
                      kind={props.kind}
                      unit={u}
                      onDone={() => {
                        setError(null);
                        reload();
                      }}
                      onError={setError}
                    />
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BranchesTab({ company }: { company: Company }) {
  const { t, i18n } = useTranslation();
  const [locations, setLocations] = useState<TaxLocation[]>([]);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let active = true;
    listAll('tax_location', { companyId: company.id }).then(
      (l) => active && setLocations(l),
      () => undefined,
    );
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [company.id]);

  const byId = new Map(locations.map((l) => [l.id, l]));
  const options = locations
    .filter((l) => l.status === 'ACTIVE')
    .map((l) => ({ value: l.id, label: `${l.code} · ${l.name}` }));

  return (
    <UnitsTab
      kind="branch"
      company={company}
      query={{ companyId: company.id }}
      extraBody={{ companyId: company.id }}
      specs={unitSpecs('branch', t, { taxLocations: options })}
      describe={(b: Branch) => {
        const loc = b.taxLocationId ? byId.get(b.taxLocationId) : undefined;
        return (
          <div className="flex flex-wrap items-center gap-2 text-xs text-black/70">
            {b.isHeadOffice && <Tag>{t('org.headOffice')}</Tag>}
            <span data-testid="branch-local-time">
              {t('manage.localTime', {
                time: localTime(b.effectiveTimezone, now, i18n.language),
                zone: t(`manage.tz.${b.effectiveTimezone}`),
              })}
            </span>
            {loc && (
              <span>
                · {t('manage.field.taxLocation')}: <span className="font-mono">{loc.code}</span>
              </span>
            )}
          </div>
        );
      }}
    />
  );
}

function WarehousesTab({ company }: { company: Company }) {
  const { t } = useTranslation();
  const [branches, setBranches] = useState<Branch[] | null>(null);

  useEffect(() => {
    let active = true;
    listAll('branch', { companyId: company.id }).then(
      (l) => active && setBranches(byStatusThenCode(l)),
      () => active && setBranches([]),
    );
    return () => {
      active = false;
    };
  }, [company.id]);

  if (branches === null) return <p className="text-sm text-black/60">{t('auth.working')}</p>;
  const byId = new Map(branches.map((b) => [b.id, b]));
  const options = branches
    .filter((b) => b.status === 'ACTIVE')
    .map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` }));

  return (
    <UnitsTab
      kind="warehouse"
      company={company}
      query={{ companyId: company.id }}
      specs={unitSpecs('warehouse', t, { branches: options })}
      describe={(w: UnitOf['warehouse']) => (
        <div className="flex flex-wrap items-center gap-2 text-xs text-black/70">
          <span>
            {t('manage.field.branch')}:{' '}
            <span className="font-mono">{byId.get(w.branchId)?.code ?? '—'}</span>
          </span>
          {!w.sellable && <Tag>{t('org.notSellable')}</Tag>}
        </div>
      )}
    />
  );
}

// ---- Company, settings and numbering ------------------------------------------------------

function CompanyTab(props: { company: Company; onChanged: () => void }) {
  const { t } = useTranslation();
  const { company } = props;
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<unknown>(null);

  return (
    <div className="space-y-6">
      <Panel title={t('manage.general')} testId="company-general">
        {editing ? (
          <UnitForm
            kind="company"
            specs={unitSpecs('company', t)}
            unit={company}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              props.onChanged();
            }}
          />
        ) : (
          <div className="space-y-3">
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
              <dt className="text-black/60">{t('manage.field.code')}</dt>
              <dd className="font-mono">{company.code}</dd>
              <dt className="text-black/60">{t('manage.field.name')}</dt>
              <dd>{company.name}</dd>
              <dt className="text-black/60">{t('manage.field.address')}</dt>
              <dd className="whitespace-pre-line">{company.address ?? '—'}</dd>
              <dt className="text-black/60">{t('manage.status')}</dt>
              <dd>{company.status === 'ACTIVE' ? t('manage.active') : t('org.inactive')}</dd>
            </dl>
            <ErrorDetails error={error} />
            <div className="flex flex-wrap gap-2">
              {company.status === 'ACTIVE' && (
                <button type="button" className={btn} onClick={() => setEditing(true)}>
                  {t('manage.edit')}
                </button>
              )}
              <StatusButton
                kind="company"
                unit={company}
                onDone={() => {
                  setError(null);
                  props.onChanged();
                }}
                onError={setError}
              />
            </div>
          </div>
        )}
      </Panel>
      <SettingsForm company={company} />
    </div>
  );
}

const SETTINGS_FIELDS = [
  'legalName',
  'npwp',
  'legacyNpwp',
  'nib',
  'pkp',
  'pkpEffectiveDate',
  'baseCurrency',
  'locale',
  'timezone',
  'fiscalYearStartMonth',
  'buMandatory',
] as const;

function SettingsForm({ company }: { company: Company }) {
  const { t, i18n } = useTranslation();
  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [values, setValues] = useState<Values>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);

  const show = useCallback((s: CompanySettings) => {
    setSettings(s);
    setValues({
      legalName: s.legalName ?? '',
      npwp: s.npwp ?? '',
      legacyNpwp: s.legacyNpwp ?? '',
      nib: s.nib ?? '',
      pkp: s.pkp,
      pkpEffectiveDate: s.pkpEffectiveDate ?? '',
      baseCurrency: s.baseCurrency,
      locale: s.locale,
      timezone: s.timezone,
      fiscalYearStartMonth: String(s.fiscalYearStartMonth),
      buMandatory: s.buMandatory,
    });
  }, []);

  useEffect(() => {
    let active = true;
    api<CompanySettings>('GET', `/api/v1/org/companies/${company.id}/settings`).then(
      (s) => active && show(s),
      (e: unknown) => active && setError(e),
    );
    return () => {
      active = false;
    };
  }, [company.id, show]);

  if (!settings) {
    return error !== null ? <ErrorDetails error={error} /> : null;
  }

  const months = Array.from({ length: 12 }, (_, i) => ({
    value: String(i + 1),
    label: new Intl.DateTimeFormat(i18n.language === 'id' ? 'id-ID' : 'en-GB', {
      month: 'long',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(2026, i, 1))),
  }));
  const inactive = company.status === 'INACTIVE';
  const spec = (key: (typeof SETTINGS_FIELDS)[number]): FieldSpec => {
    const label = t(`manage.settings.${key}`);
    switch (key) {
      case 'npwp':
      case 'legacyNpwp':
      case 'nib':
        return { key, label, kind: 'digits', nullable: true, hint: t(`manage.hint.${key}`) };
      case 'pkp':
      case 'buMandatory':
        return { key, label, kind: 'checkbox', hint: t(`manage.hint.${key}`) };
      case 'pkpEffectiveDate':
        return { key, label, kind: 'date', nullable: true, disabled: values.pkp !== true };
      case 'baseCurrency':
        return {
          key,
          label,
          kind: 'code',
          disabled: settings.baseCurrencyLocked,
          hint: settings.baseCurrencyLocked
            ? t('manage.hint.baseCurrencyLocked')
            : t('manage.hint.baseCurrency'),
        };
      case 'locale':
        return {
          key,
          label,
          kind: 'select',
          options: COMPANY_LOCALES.map((l) => ({ value: l, label: t(`manage.locale.${l}`) })),
        };
      case 'timezone':
        return {
          key,
          label,
          kind: 'select',
          hint: t('manage.hint.timezone'),
          options: TIMEZONES.map((z) => ({ value: z, label: t(`manage.tz.${z}`) })),
        };
      case 'fiscalYearStartMonth':
        return { key, label, kind: 'select', options: months };
      default:
        return { key, label, kind: 'text', nullable: true };
    }
  };
  const specs = SETTINGS_FIELDS.map(spec);
  const fieldErr = (f: string) =>
    error instanceof ApiError ? error.fields.find((x) => x.field === f)?.message : undefined;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const body = toBody(specs, values);
      body.fiscalYearStartMonth = Number(body.fiscalYearStartMonth);
      if (body.pkp === false) delete body.pkpEffectiveDate;
      const patch = changedFields(settings, body);
      if (Object.keys(patch).length > 1) {
        show(
          await api<CompanySettings>(
            'PATCH',
            `/api/v1/org/companies/${company.id}/settings`,
            patch,
          ),
        );
      }
      setSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={t('manage.settingsHeading')} testId="company-settings">
      <p className="mb-4 text-sm text-black/70" data-testid="company-today">
        {t('manage.today', {
          date: settings.today,
          zone: t(`manage.tz.${settings.timezone}`),
        })}
      </p>
      {settings.taxSetup.headOfficeLocationMissing && (
        <p
          role="note"
          data-testid="tax-setup-missing"
          className="mb-4 rounded border-2 border-black px-3 py-2 text-sm font-semibold"
        >
          {t('manage.headOfficeLocationMissing')}
        </p>
      )}
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        <fieldset disabled={inactive} className="grid gap-4 sm:grid-cols-2">
          {specs.map((s) => (
            <FieldInput
              key={s.key}
              spec={s}
              value={values[s.key] ?? ''}
              error={fieldErr(s.key)}
              onChange={(v) => {
                setSaved(false);
                setValues((old) => ({ ...old, [s.key]: v }));
              }}
            />
          ))}
        </fieldset>
        <ErrorDetails error={error} known={SETTINGS_FIELDS} />
        {saved && (
          <p role="status" className="text-sm font-semibold">
            {t('manage.saved')}
          </p>
        )}
        {!inactive && (
          <button type="submit" className={btnPrimary} disabled={busy} data-testid="save-settings">
            {busy ? t('auth.working') : t('manage.saveSettings')}
          </button>
        )}
      </form>
    </Panel>
  );
}

function NumberingTab({ company }: { company: Company }) {
  const { t } = useTranslation();
  const [numbering, setNumbering] = useState<Numbering | null>(null);
  const [segment, setSegment] = useState(false);
  const [prefixes, setPrefixes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);

  const show = useCallback((n: Numbering) => {
    setNumbering(n);
    setSegment(n.branchSegment);
    setPrefixes(Object.fromEntries(DOCUMENT_TYPES.map((d) => [d, n.prefixes[d] ?? ''])));
  }, []);

  useEffect(() => {
    let active = true;
    api<Numbering>('GET', `/api/v1/org/companies/${company.id}/numbering`).then(
      (n) => active && show(n),
      (e: unknown) => active && setError(e),
    );
    return () => {
      active = false;
    };
  }, [company.id, show]);

  if (!numbering) return error !== null ? <ErrorDetails error={error} /> : null;
  const fieldErr = (f: string) =>
    error instanceof ApiError ? error.fields.find((x) => x.field === f)?.message : undefined;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!numbering) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const changed = Object.fromEntries(
        DOCUMENT_TYPES.filter((d) => (prefixes[d] ?? '') !== (numbering.prefixes[d] ?? '')).map(
          (d) => [d, (prefixes[d] ?? '').trim().toUpperCase()],
        ),
      );
      const patch = {
        version: numbering.version,
        ...(segment !== numbering.branchSegment ? { branchSegment: segment } : {}),
        ...(Object.keys(changed).length > 0 ? { prefixes: changed } : {}),
      };
      if (Object.keys(patch).length > 1) {
        show(await api<Numbering>('PATCH', `/api/v1/org/companies/${company.id}/numbering`, patch));
      }
      setSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={t('manage.tabs.numbering')} testId="numbering">
      <p className="mb-4 text-sm text-black/70">{t('manage.numberingHelp')}</p>
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        <FieldInput
          spec={{
            key: 'branchSegment',
            label: t('manage.branchSegment'),
            kind: 'checkbox',
            hint: t('manage.hint.branchSegment'),
          }}
          value={segment}
          onChange={(v) => {
            setSaved(false);
            setSegment(v === true);
          }}
        />
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {DOCUMENT_TYPES.map((d) => (
            <FieldInput
              key={d}
              spec={{ key: `prefixes.${d}`, label: t(`manage.doc.${d}`), kind: 'code' }}
              value={prefixes[d] ?? ''}
              error={fieldErr(`prefixes.${d}`)}
              onChange={(v) => {
                setSaved(false);
                setPrefixes((old) => ({ ...old, [d]: String(v) }));
              }}
            />
          ))}
        </div>
        <ErrorDetails
          error={error}
          known={['branchSegment', ...DOCUMENT_TYPES.map((d) => `prefixes.${d}`)]}
        />
        {saved && (
          <p role="status" className="text-sm font-semibold">
            {t('manage.saved')}
          </p>
        )}
        <button type="submit" className={btnPrimary} disabled={busy} data-testid="save-numbering">
          {busy ? t('auth.working') : t('manage.saveNumbering')}
        </button>
      </form>
    </Panel>
  );
}
