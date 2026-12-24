import { type FormEvent, type ReactNode, useDeferredValue, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Brand, LanguageSwitch } from '../App';
import { api, type SessionInfo } from '../auth/client';
import { SecurityPage } from '../auth/Security';
import { Field, fieldError } from '../auth/ui';
import {
  btn,
  btnPrimary,
  ConfirmButton,
  ErrorDetails,
  List,
  Panel,
  selectClass,
  Tabs,
  Tag,
  useList,
  when,
} from '../components';
import {
  actionKey,
  type AuditFilter,
  auditPath,
  eventDetails,
  PLATFORM_ACTIONS,
  type PlatformEvent,
  type Tenant,
  TENANT_STATUSES,
  tenantsPath,
} from './platform';

/**
 * The console of platform operators (P0.5e; FR-ORG-01, FR-ORG-04, Q-12, PD-03; UX-MOD-03):
 * tenants with their lifecycle, the email-change procedure and the platform audit trail. It
 * shows registry data only; nothing here can open an organization.
 */

const TABS = ['tenants', 'email', 'audit', 'security'] as const;
type Tab = (typeof TABS)[number];
type TenantRef = Pick<Tenant, 'id' | 'name'>;

export function PlatformConsole(props: {
  session: SessionInfo;
  onSignOut: () => void;
  onEnroll: () => void;
  onCodes: (codes: string[]) => void;
  onSessionChanged: () => void;
  onLanguage: (lang: string) => void;
}) {
  const { t } = useTranslation();
  const { identity } = props.session;
  const [tab, setTab] = useState<Tab>('tenants');
  const [auditOf, setAuditOf] = useState<TenantRef | null>(null);
  return (
    <div className="min-h-dvh bg-white text-black">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 bg-black px-4 py-3 text-white md:px-10">
        <Brand />
        <LanguageSwitch tone="dark" onChange={props.onLanguage} />
        <div className="flex w-full min-w-0 items-center justify-between gap-4 text-sm md:w-auto">
          <span className="min-w-0">
            <span className="block truncate font-semibold" data-testid="user-name">
              {identity.displayName}
            </span>
            <span className="block truncate text-xs text-white/60">{identity.email}</span>
          </span>
          <button
            type="button"
            onClick={props.onSignOut}
            data-testid="sign-out"
            className="shrink-0 rounded border border-white/40 px-3 py-1 text-xs font-semibold hover:bg-white/10"
          >
            {t('auth.signOut')}
          </button>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-5xl space-y-6 px-4 py-6 md:px-10 md:py-10">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
            {t('platform.title')}
          </h1>
          <p className="mt-2 text-sm text-black/60">{t('platform.subtitle')}</p>
        </div>
        <Tabs
          label={t('platform.sections')}
          testId="platform-tab"
          tabs={TABS.map((key) => ({ key, label: t(`platform.tabs.${key}`) }))}
          selected={tab}
          onSelect={setTab}
        />
        <div role="tabpanel">
          {tab === 'tenants' && (
            <TenantsTab
              onAudit={(tenant) => {
                setAuditOf(tenant);
                setTab('audit');
              }}
            />
          )}
          {tab === 'email' && <EmailTab />}
          {tab === 'audit' && <AuditTab tenant={auditOf} onAllTenants={() => setAuditOf(null)} />}
          {tab === 'security' && (
            <SecurityPage
              session={props.session}
              onEnroll={props.onEnroll}
              onCodes={props.onCodes}
              onChanged={props.onSessionChanged}
            />
          )}
        </div>
      </main>
    </div>
  );
}

/** A form with one request: keeps the busy state and the error, and says when it is done. */
function useRequest() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function Done(props: { children: ReactNode }) {
  return (
    <p role="status" className="text-sm font-semibold" data-testid="platform-done">
      {props.children}
    </p>
  );
}

// ---- Tenants ---------------------------------------------------------------------------------

function TenantsTab(props: { onAudit: (tenant: TenantRef) => void }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<Tenant | null>(null);
  const list = useList<Tenant>(tenantsPath({ search: useDeferredValue(search), status }));
  return (
    <div className="space-y-6">
      {creating ? (
        <Panel title={t('platform.newTenant')} testId="new-tenant-panel">
          <NewTenant
            onCancel={() => setCreating(false)}
            onCreated={(tenant) => {
              setCreating(false);
              setCreated(tenant);
              setSearch('');
              setStatus('');
              list.reload();
            }}
          />
        </Panel>
      ) : (
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            className={btnPrimary}
            data-testid="new-tenant"
            onClick={() => {
              setCreated(null);
              setCreating(true);
            }}
          >
            {t('platform.newTenant')}
          </button>
          {created && (
            <Done>
              {t('platform.provisioned', {
                name: created.name,
                email: created.ownerInvitation?.email ?? '—',
              })}
            </Done>
          )}
        </div>
      )}
      <Panel title={t('platform.tabs.tenants')}>
        <div className="mb-4 grid gap-4 sm:grid-cols-[2fr_1fr]">
          <Field
            label={t('platform.search')}
            name="tenant-search"
            value={search}
            onChange={setSearch}
            maxLength={100}
            autoComplete="off"
          />
          <label className="block text-sm font-medium">
            {t('platform.status')}
            <select
              className={`${selectClass} py-2.5`}
              value={status}
              data-testid="tenant-status"
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">{t('platform.allStatuses')}</option>
              {TENANT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`platform.tenantStatus.${s}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <List list={list} testId="tenant-list">
          {(tenant) => (
            // A new status is a new row state: open confirmations close.
            <TenantRow
              key={`${tenant.id}:${tenant.status}`}
              tenant={tenant}
              onChanged={list.replace}
              onAudit={() => props.onAudit(tenant)}
            />
          )}
        </List>
      </Panel>
    </div>
  );
}

const NEW_TENANT_FIELDS = ['code', 'name', 'defaultLanguage', 'ownerName', 'ownerEmail'];

function NewTenant(props: { onCreated: (t: Tenant) => void; onCancel: () => void }) {
  const { t, i18n } = useTranslation();
  const [form, setForm] = useState({
    code: '',
    name: '',
    defaultLanguage: i18n.language === 'id' ? 'id' : 'en',
    ownerName: '',
    ownerEmail: '',
  });
  const set = (key: keyof typeof form) => (value: string) =>
    setForm((old) => ({ ...old, [key]: value }));
  const { busy, error, run } = useRequest();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      props.onCreated(await api<Tenant>('POST', '/api/v1/platform/tenants', form));
    });
  };
  return (
    <form className="space-y-4" onSubmit={submit} noValidate>
      <p className="text-sm text-black/70">{t('platform.newTenantHelp')}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('platform.code')}
          name="tenant-code"
          value={form.code}
          onChange={(v) => set('code')(v.toUpperCase())}
          maxLength={20}
          hint={t('platform.codeHint')}
          error={fieldError(error, 'code')}
          autoComplete="off"
          autoFocus
        />
        <Field
          label={t('platform.name')}
          name="tenant-name"
          value={form.name}
          onChange={set('name')}
          maxLength={200}
          error={fieldError(error, 'name')}
          autoComplete="off"
        />
        <Field
          label={t('platform.ownerName')}
          name="owner-name"
          value={form.ownerName}
          onChange={set('ownerName')}
          maxLength={120}
          error={fieldError(error, 'ownerName')}
          autoComplete="off"
        />
        <Field
          label={t('platform.ownerEmail')}
          name="owner-email"
          type="email"
          inputMode="email"
          value={form.ownerEmail}
          onChange={set('ownerEmail')}
          maxLength={254}
          error={fieldError(error, 'ownerEmail')}
          autoComplete="off"
        />
        <label className="block text-sm font-medium">
          {t('platform.language')}
          <select
            className={selectClass}
            value={form.defaultLanguage}
            data-testid="tenant-language"
            onChange={(e) => set('defaultLanguage')(e.target.value)}
          >
            <option value="en">{t('language.en')}</option>
            <option value="id">{t('language.id')}</option>
          </select>
        </label>
      </div>
      <ErrorDetails error={error} known={NEW_TENANT_FIELDS} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btnPrimary} disabled={busy} data-testid="provision">
          {busy ? t('auth.working') : t('platform.provision')}
        </button>
        <button type="button" className={btn} onClick={props.onCancel}>
          {t('manage.cancel')}
        </button>
      </div>
    </form>
  );
}

function TenantRow(props: {
  tenant: Tenant;
  onChanged: (tenant: Tenant) => void;
  onAudit: () => void;
}) {
  const { t } = useTranslation();
  const { tenant } = props;
  const invitation = tenant.ownerInvitation;
  const [inviting, setInviting] = useState(false);
  const [invited, setInvited] = useState<string | null>(null);
  return (
    <li className="space-y-3 py-4 first:pt-0 last:pb-0" data-testid={`tenant-${tenant.code}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-mono text-xs font-semibold">{tenant.code}</span>
            <span className="font-semibold">{tenant.name}</span>
            <Tag>{t(`platform.tenantStatus.${tenant.status}`)}</Tag>
          </p>
          <p className="text-xs text-black/60">
            {t('platform.created', { time: when(tenant.createdAt) })}
          </p>
          {invitation && (
            <p className="break-words text-xs text-black/60">
              {t('platform.owner', { name: invitation.name ?? '—', email: invitation.email })}
              {' · '}
              {invitation.lastSentAt
                ? t('users.sentAt', { time: when(invitation.lastSentAt) })
                : t('users.sending')}
              {' · '}
              {invitation.status === 'EXPIRED'
                ? t('users.invitationStatus.EXPIRED')
                : t('users.expiresAt', { time: when(invitation.expiresAt) })}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {tenant.status === 'PROVISIONED' && !inviting && (
            <button
              type="button"
              className={btn}
              data-testid="invite-again"
              onClick={() => {
                setInvited(null);
                setInviting(true);
              }}
            >
              {t('platform.inviteAgain')}
            </button>
          )}
          {tenant.status === 'ACTIVE' && (
            <StatusChange tenant={tenant} verb="suspend" onChanged={props.onChanged} />
          )}
          {tenant.status === 'SUSPENDED' && (
            <StatusChange tenant={tenant} verb="reactivate" onChanged={props.onChanged} />
          )}
          <button type="button" className={btn} data-testid="show-audit" onClick={props.onAudit}>
            {t('platform.showAudit')}
          </button>
        </div>
      </div>
      {inviting && (
        <InviteOwner
          tenant={tenant}
          onCancel={() => setInviting(false)}
          onSent={(changed) => {
            setInviting(false);
            setInvited(changed.ownerInvitation?.email ?? '—');
            props.onChanged(changed);
          }}
        />
      )}
      {invited && <Done>{t('platform.invited', { email: invited })}</Done>}
    </li>
  );
}

/** Suspending or reactivating needs a reason and the typed code (UX-MOD-03). */
function StatusChange(props: {
  tenant: Tenant;
  verb: 'suspend' | 'reactivate';
  onChanged: (tenant: Tenant) => void;
}) {
  const { t } = useTranslation();
  const { tenant, verb } = props;
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const { error, run } = useRequest();
  return (
    <ConfirmButton
      label={t(`platform.${verb}`)}
      question={t(`platform.${verb}Question`, { name: tenant.name })}
      testId={verb}
      ready={typed.trim() === tenant.code}
      run={() =>
        run(async () => {
          props.onChanged(
            await api<Tenant>('POST', `/api/v1/platform/tenants/${tenant.id}/${verb}`, {
              reason,
              confirmation: typed.trim(),
            }),
          );
        })
      }
    >
      <Field
        label={t('platform.reason')}
        name="reason"
        value={reason}
        onChange={setReason}
        maxLength={500}
        hint={t('platform.reasonHint')}
        error={fieldError(error, 'reason')}
        autoComplete="off"
      />
      <Field
        label={t('platform.typeCode', { code: tenant.code })}
        name="confirmation"
        value={typed}
        onChange={setTyped}
        maxLength={100}
        error={fieldError(error, 'confirmation')}
        autoComplete="off"
      />
      <ErrorDetails error={error} known={['reason', 'confirmation']} />
    </ConfirmButton>
  );
}

function InviteOwner(props: {
  tenant: Tenant;
  onSent: (tenant: Tenant) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [ownerName, setName] = useState(props.tenant.ownerInvitation?.name ?? '');
  const [ownerEmail, setEmail] = useState(props.tenant.ownerInvitation?.email ?? '');
  const { busy, error, run } = useRequest();
  return (
    <form
      className="space-y-4 rounded border border-black/30 p-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          const path = `/api/v1/platform/tenants/${props.tenant.id}/owner-invitation`;
          props.onSent(await api<Tenant>('POST', path, { ownerEmail, ownerName }));
        });
      }}
    >
      <p className="text-sm text-black/70">{t('platform.inviteAgainHelp')}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('platform.ownerName')}
          name="owner-name"
          value={ownerName}
          onChange={setName}
          maxLength={120}
          error={fieldError(error, 'ownerName')}
          autoComplete="off"
        />
        <Field
          label={t('platform.ownerEmail')}
          name="owner-email"
          type="email"
          inputMode="email"
          value={ownerEmail}
          onChange={setEmail}
          maxLength={254}
          error={fieldError(error, 'ownerEmail')}
          autoComplete="off"
        />
      </div>
      <ErrorDetails error={error} known={['ownerName', 'ownerEmail']} />
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          className={btnPrimary}
          disabled={busy}
          data-testid="send-owner-invitation"
        >
          {busy ? t('auth.working') : t('platform.sendInvitation')}
        </button>
        <button type="button" className={btn} onClick={props.onCancel}>
          {t('manage.cancel')}
        </button>
      </div>
    </form>
  );
}

// ---- Email change ----------------------------------------------------------------------------

const EMAIL_FORM = { currentEmail: '', newEmail: '', confirmation: '', reason: '', code: '' };

function EmailTab() {
  const { t } = useTranslation();
  const [form, setForm] = useState(EMAIL_FORM);
  const [changed, setChanged] = useState<string | null>(null);
  const { busy, error, run } = useRequest();
  const field = (key: keyof typeof form) => ({
    name: key,
    value: form[key],
    onChange: (value: string) => {
      setChanged(null);
      setForm((old) => ({ ...old, [key]: value }));
    },
    error: fieldError(error, key),
    autoComplete: 'off',
  });
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const ready =
    form.newEmail.trim() !== '' && same(form.newEmail, form.confirmation) && form.code !== '';
  return (
    <Panel title={t('platform.tabs.email')} testId="email-change">
      <form
        className="max-w-xl space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            // Every code works once, also when something else in the form was wrong.
            await api('POST', '/api/v1/platform/identities/email-change', form).finally(() =>
              setForm((old) => ({ ...old, code: '' })),
            );
            setChanged(form.newEmail.trim());
            setForm(EMAIL_FORM);
          });
        }}
      >
        <p className="text-sm text-black/70">{t('platform.emailIntro')}</p>
        <Field
          label={t('platform.currentEmail')}
          inputMode="email"
          maxLength={254}
          {...field('currentEmail')}
        />
        <Field
          label={t('platform.newEmail')}
          inputMode="email"
          maxLength={254}
          {...field('newEmail')}
        />
        <Field
          label={t('platform.repeatEmail')}
          inputMode="email"
          maxLength={254}
          hint={t('platform.repeatHint')}
          {...field('confirmation')}
        />
        <Field
          label={t('platform.reason')}
          maxLength={500}
          hint={t('platform.reasonHint')}
          {...field('reason')}
        />
        <Field
          label={t('platform.stepUp')}
          inputMode="numeric"
          maxLength={6}
          {...field('code')}
          autoComplete="one-time-code"
        />
        <ErrorDetails error={error} known={Object.keys(EMAIL_FORM)} />
        {changed && <Done>{t('platform.emailChanged', { email: changed })}</Done>}
        <button
          type="submit"
          className={btnPrimary}
          disabled={busy || !ready}
          data-testid="change-email"
        >
          {busy ? t('auth.working') : t('platform.changeEmail')}
        </button>
      </form>
    </Panel>
  );
}

// ---- Platform audit trail --------------------------------------------------------------------

function AuditTab(props: { tenant: TenantRef | null; onAllTenants: () => void }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<Omit<AuditFilter, 'tenantId'>>({
    from: '',
    to: '',
    action: '',
  });
  const list = useList<PlatformEvent>(auditPath({ ...filter, tenantId: props.tenant?.id ?? '' }));
  const set = (key: keyof typeof filter) => (value: string) =>
    setFilter((old) => ({ ...old, [key]: value }));
  return (
    <Panel title={t('platform.tabs.audit')} testId="platform-audit">
      <div className="mb-4 grid gap-4 sm:grid-cols-[1fr_1fr_2fr]">
        <Field
          label={t('platform.from')}
          name="audit-from"
          type="date"
          value={filter.from}
          onChange={set('from')}
        />
        <Field
          label={t('platform.to')}
          name="audit-to"
          type="date"
          value={filter.to}
          onChange={set('to')}
        />
        <label className="block text-sm font-medium">
          {t('platform.action')}
          <select
            className={`${selectClass} py-2.5`}
            value={filter.action}
            data-testid="audit-action"
            onChange={(e) => set('action')(e.target.value)}
          >
            <option value="">{t('platform.allActions')}</option>
            {PLATFORM_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {t(`platform.actions.${actionKey(a)}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {props.tenant && (
        <p className="mb-4 flex flex-wrap items-center gap-3 text-sm" data-testid="audit-tenant">
          <Tag>{t('platform.onlyTenant', { name: props.tenant.name })}</Tag>
          <button type="button" className={btn} onClick={props.onAllTenants}>
            {t('platform.clearTenant')}
          </button>
        </p>
      )}
      <List list={list} testId="audit-list">
        {(e) => <EventRow key={e.id} event={e} />}
      </List>
    </Panel>
  );
}

function EventRow({ event: e }: { event: PlatformEvent }) {
  const { t } = useTranslation();
  const value = (field: string, v: unknown): string => {
    if (v === null) return '—';
    const text = typeof v === 'string' ? v : JSON.stringify(v);
    if (field === 'status') {
      const ofTenant = (TENANT_STATUSES as readonly string[]).includes(text);
      return t(ofTenant ? `platform.tenantStatus.${text}` : `users.invitationStatus.${text}`);
    }
    if (field === 'default_language') return t(`language.${text}`);
    if (field === 'expires_at') return when(text);
    if (field === 'requested_roles') return t('roles.TO');
    if (field === 'role_code') return t('platform.operator');
    if (field === 'account') return t(`platform.account.${text}`);
    if (field === 'reason' && text === 'other_address') return t('platform.otherAddress');
    return text;
  };
  return (
    <li
      className="space-y-1 py-4 first:pt-0 last:pb-0"
      data-testid={`event-${actionKey(e.action)}`}
    >
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">
          {t(`platform.actions.${actionKey(e.action)}`, { defaultValue: e.action })}
        </span>
        {e.tenant && (
          <Tag>
            {e.tenant.code} · {e.tenant.name}
          </Tag>
        )}
      </p>
      <p className="text-xs text-black/60">
        {t('platform.by', {
          time: when(e.occurredAt),
          actor: e.actor.name ?? t('platform.system'),
        })}
      </p>
      <dl className="grid gap-x-4 text-xs sm:grid-cols-[max-content_1fr]">
        {eventDetails(e).map((d) => (
          <div key={d.field} className="contents">
            <dt className="text-black/60">
              {t(`platform.fields.${d.field}`, { defaultValue: d.field })}
            </dt>
            <dd className="break-words">
              {d.before !== null && `${value(d.field, d.before)} → `}
              {value(d.field, d.after)}
            </dd>
          </div>
        ))}
      </dl>
      <p className="break-all font-mono text-[11px] text-black/50">
        {t('platform.reference', { id: e.correlationId })}
      </p>
    </li>
  );
}
