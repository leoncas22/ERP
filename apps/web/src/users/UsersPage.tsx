import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, type SessionInfo } from '../auth/client';
import { Field } from '../auth/ui';
import { btn, btnPrimary, ErrorDetails, Panel, Tabs, Tag } from '../components';
import { DEFAULT_COMPANY_CONTEXT, formatDateTime } from '../i18n/format';
import { newIdempotencyKey, type Page } from '../org/manage';
import { type OrgUnits, ROLE_CODES, type RoleCode, scopeUnit } from '../org/model';
import {
  adjustRow,
  ASSIGNABLE_LEVELS,
  fromRow,
  type Invitation,
  INVITATION_STATUSES,
  type InvitationStatus,
  type Member,
  memberActions,
  type RoleRow,
  type ScopedRole,
  type TenantSecurity,
  toRow,
  unitOptions,
} from './users';

/**
 * User administration (P0.5c; FR-IAM-01…06): members with their roles, invitations, and the
 * organization's sign-in security. Shown to Owners and Administrators; the API enforces every
 * rule again and its answer is what the user sees.
 */

const TABS = ['members', 'invitations', 'security'] as const;
type Tab = (typeof TABS)[number];

const when = (iso: string) => formatDateTime(new Date(iso), DEFAULT_COMPANY_CONTEXT);

export function UsersPage(props: { session: SessionInfo; isOwner: boolean }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('members');
  const [units, setUnits] = useState<OrgUnits | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let active = true;
    api<OrgUnits>('GET', '/api/v1/org/units').then(
      (u) => active && setUnits(u),
      (e: unknown) => active && setError(e),
    );
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{t('users.title')}</h1>
        <p className="mt-2 text-sm text-black/60">
          {t('users.subtitle', { tenant: props.session.activeTenant?.name ?? '—' })}
        </p>
      </div>
      <Tabs
        label={t('users.sections')}
        testId="users-tab"
        tabs={TABS.map((key) => ({ key, label: t(`users.tabs.${key}`) }))}
        selected={tab}
        onSelect={setTab}
      />
      <ErrorDetails error={error} />
      <div role="tabpanel">
        {tab === 'security' ? (
          <SecurityTab />
        ) : (
          units &&
          (tab === 'members' ? (
            <MembersTab units={units} isOwner={props.isOwner} />
          ) : (
            <InvitationsTab units={units} isOwner={props.isOwner} />
          ))
        )}
      </div>
    </div>
  );
}

// ---- Shared pieces ---------------------------------------------------------------------------

/** A cursor-paginated list: first page on mount and on `reload`, further pages on demand. */
function useList<T extends { id: string }>(path: string) {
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

function List<T extends { id: string }>(props: {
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

function RoleList(props: { roles: ScopedRole[]; units: OrgUnits }) {
  const { t } = useTranslation();
  if (props.roles.length === 0)
    return <p className="text-sm text-black/60">{t('users.noRoles')}</p>;
  return (
    <ul className="text-sm text-black/80" data-testid="role-list">
      {props.roles.map((r) => (
        <li key={JSON.stringify(r)}>
          <span className="font-medium">{t(`roles.${r.role}`)}</span>
          {' · '}
          {t(`org.scope${r.scope.level}`, { unit: scopeUnit(r, props.units) })}
        </li>
      ))}
    </ul>
  );
}

const selectClass =
  'mt-1 block w-full min-w-0 rounded border border-black/30 bg-white px-2 py-2 text-sm';

/**
 * Edits a list of roles with their scope. Owner is offered to Owners only; with `keepsAdmin`
 * the Administrator role stays, because only an Owner can remove it.
 */
function RoleEditor(props: {
  rows: RoleRow[];
  onChange: (rows: RoleRow[]) => void;
  units: OrgUnits;
  isOwner: boolean;
  keepsAdmin?: boolean;
}) {
  const { t } = useTranslation();
  const { rows, units } = props;
  const roles = ROLE_CODES.filter((r) => r !== 'TO' || props.isOwner);
  const locked = (r: RoleCode) => props.keepsAdmin === true && r === 'TA';
  const set = (i: number, patch: Partial<RoleRow>) =>
    props.onChange(rows.map((r, n) => (n === i ? adjustRow({ ...r, ...patch }, units) : r)));
  return (
    <fieldset className="space-y-3" data-testid="role-editor">
      <legend className="text-sm font-medium">{t('users.roles')}</legend>
      <p className="text-xs text-black/60">{t('users.rolesHint')}</p>
      {props.keepsAdmin && <p className="text-xs text-black/60">{t('users.adminLocked')}</p>}
      {rows.map((row, i) => {
        const options = unitOptions(units, row.level);
        return (
          <div
            key={i}
            className="grid gap-2 rounded border border-black/15 p-3 sm:grid-cols-[1fr_1fr_2fr_auto] sm:items-end"
          >
            <label className="block min-w-0 text-xs font-medium">
              {t('users.role')}
              <select
                className={selectClass}
                data-testid={`role-${i}`}
                value={row.role}
                disabled={locked(row.role)}
                onChange={(e) => set(i, { role: e.target.value as RoleCode })}
              >
                {(locked(row.role) ? roles : roles.filter((r) => !locked(r))).map((r) => (
                  <option key={r} value={r}>
                    {t(`roles.${r}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block min-w-0 text-xs font-medium">
              {t('users.level')}
              <select
                className={selectClass}
                data-testid={`level-${i}`}
                value={row.level}
                onChange={(e) => set(i, { level: e.target.value as RoleRow['level'] })}
              >
                {ASSIGNABLE_LEVELS[row.role].map((l) => (
                  <option key={l} value={l}>
                    {t(`users.levels.${l}`)}
                  </option>
                ))}
              </select>
            </label>
            {row.level === 'T' ? (
              <span className="hidden sm:block" />
            ) : (
              <label className="block min-w-0 text-xs font-medium">
                {t('users.unit')}
                <select
                  className={selectClass}
                  data-testid={`unit-${i}`}
                  value={row.unitId}
                  onChange={(e) => set(i, { unitId: e.target.value })}
                >
                  {options.length === 0 && <option value="">{t('users.noUnits')}</option>}
                  {options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                      {o.inactive ? ` (${t('org.inactive')})` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!locked(row.role) && (
              <button
                type="button"
                className={btn}
                aria-label={t('users.removeRole', { role: t(`roles.${row.role}`) })}
                onClick={() => props.onChange(rows.filter((_, n) => n !== i))}
              >
                {t('users.remove')}
              </button>
            )}
          </div>
        );
      })}
      <button
        type="button"
        className={btn}
        data-testid="add-role"
        onClick={() =>
          props.onChange([...rows, adjustRow({ role: 'WH', level: 'B', unitId: '' }, units)])
        }
      >
        {t('users.addRole')}
      </button>
    </fieldset>
  );
}

/** A button that asks once more before it acts; the answer row can hold an extra input. */
function ConfirmButton(props: {
  label: string;
  question: string;
  testId: string;
  run: () => Promise<void>;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <button
        type="button"
        className={btn}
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
          disabled={busy}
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

// ---- Members ---------------------------------------------------------------------------------

function MembersTab(props: { units: OrgUnits; isOwner: boolean }) {
  const { t } = useTranslation();
  const list = useList<Member>('/api/v1/users');
  return (
    <Panel title={t('users.tabs.members')}>
      <List list={list} testId="member-list">
        {(m) => (
          // A new version is a new row state: open editors close and start from fresh values.
          <MemberRow key={`${m.id}:${m.version}`} member={m} {...props} onChanged={list.replace} />
        )}
      </List>
    </Panel>
  );
}

function MemberRow(props: {
  member: Member;
  units: OrgUnits;
  isOwner: boolean;
  onChanged: (m: Member) => void;
}) {
  const { t } = useTranslation();
  const { member: m, units, isOwner } = props;
  const can = memberActions(m, isOwner);
  const [rows, setRows] = useState<RoleRow[] | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function call(method: 'PUT' | 'POST', action: string, body: object) {
    setBusy(true);
    setError(null);
    try {
      const path = `/api/v1/users/${m.id}/${action}`;
      props.onChanged(await api<Member>(method, path, { version: m.version, ...body }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="space-y-3 py-4 first:pt-0 last:pb-0" data-testid={`member-${m.email}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">{m.displayName}</span>
            {m.isSelf && <Tag>{t('users.you')}</Tag>}
            {m.status === 'DISABLED' && <Tag>{t('users.disabled')}</Tag>}
          </p>
          <p className="break-all text-xs text-black/60">{m.email}</p>
          <RoleList roles={m.roles} units={units} />
        </div>
        <div className="flex flex-wrap gap-2">
          {can.roles && rows === null && (
            <button
              type="button"
              className={btn}
              data-testid="edit-roles"
              onClick={() => setRows(m.roles.map(toRow))}
            >
              {t('users.editRoles')}
            </button>
          )}
          {can.status &&
            (m.status === 'ACTIVE' ? (
              <ConfirmButton
                label={t('users.disable')}
                question={t('users.confirmDisable', { name: m.displayName })}
                testId="disable"
                run={() => call('POST', 'disable', { reason: reason.trim() })}
              >
                <Field
                  label={t('users.reason')}
                  name="reason"
                  value={reason}
                  onChange={setReason}
                  maxLength={200}
                  hint={t('users.reasonHint')}
                />
              </ConfirmButton>
            ) : (
              <ConfirmButton
                label={t('users.enable')}
                question={t('users.confirmEnable', { name: m.displayName })}
                testId="enable"
                run={() => call('POST', 'enable', {})}
              />
            ))}
        </div>
      </div>
      {rows !== null && (
        <form
          className="space-y-4 rounded border border-black/30 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void call('PUT', 'roles', { roles: rows.map(fromRow) }).then(() => undefined);
          }}
        >
          <RoleEditor
            rows={rows}
            onChange={setRows}
            units={units}
            isOwner={isOwner}
            keepsAdmin={can.keepsAdmin}
          />
          <div className="flex gap-2">
            <button type="submit" className={btnPrimary} disabled={busy} data-testid="save-roles">
              {busy ? t('auth.working') : t('users.saveRoles')}
            </button>
            <button type="button" className={btn} onClick={() => setRows(null)}>
              {t('manage.cancel')}
            </button>
          </div>
        </form>
      )}
      <ErrorDetails error={error} />
    </li>
  );
}

// ---- Invitations -----------------------------------------------------------------------------

function InvitationsTab(props: { units: OrgUnits; isOwner: boolean }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<InvitationStatus>('INVITED');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const list = useList<Invitation>(`/api/v1/invitations?status=${status}`);
  return (
    <div className="space-y-6">
      <Panel title={t('users.inviteTitle')} testId="invite-panel">
        <InviteForm
          key={formKey}
          {...props}
          onSent={(inv) => {
            setSentTo(inv.email);
            setFormKey((k) => k + 1);
            setStatus('INVITED');
            list.reload();
          }}
        />
        {sentTo && (
          <p role="status" className="mt-3 text-sm font-semibold" data-testid="invite-sent">
            {t('users.inviteSent', { email: sentTo })}
          </p>
        )}
      </Panel>
      <Panel title={t('users.tabs.invitations')}>
        <label className="mb-4 block max-w-xs text-sm font-medium">
          {t('manage.status')}
          <select
            className={selectClass}
            value={status}
            data-testid="invitation-status"
            onChange={(e) => setStatus(e.target.value as InvitationStatus)}
          >
            {INVITATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`users.invitationStatus.${s}`)}
              </option>
            ))}
          </select>
        </label>
        <List list={list} testId="invitation-list">
          {(i) => (
            <InvitationRow
              key={`${i.id}:${i.version}`}
              invitation={i}
              {...props}
              onChanged={list.reload}
            />
          )}
        </List>
      </Panel>
    </div>
  );
}

const INVITE_FIELDS = ['email', 'message'];

function InviteForm(props: {
  units: OrgUnits;
  isOwner: boolean;
  onSent: (inv: Invitation) => void;
}) {
  const { t } = useTranslation();
  const messageId = useId();
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [rows, setRows] = useState<RoleRow[]>(() => [
    adjustRow({ role: 'WH', level: 'B', unitId: '' }, props.units),
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // The same content retried after a lost answer keeps its key; edited content gets a new one.
  const body = JSON.stringify({ email, message: message || null, roles: rows.map(fromRow) });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `body` is the reason for a new key
  const key = useMemo(() => newIdempotencyKey(), [body]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      props.onSent(
        await api<Invitation>('POST', '/api/v1/invitations', JSON.parse(body), {
          'idempotency-key': key,
        }),
      );
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  const emailError =
    error instanceof ApiError ? error.fields.find((f) => f.field === 'email')?.message : undefined;

  return (
    <form className="space-y-4" onSubmit={(e) => void submit(e)} noValidate>
      <Field
        label={t('auth.email')}
        name="invite-email"
        type="email"
        inputMode="email"
        autoComplete="off"
        maxLength={254}
        value={email}
        onChange={setEmail}
        error={emailError}
      />
      <RoleEditor rows={rows} onChange={setRows} units={props.units} isOwner={props.isOwner} />
      <div>
        <label htmlFor={messageId} className="block text-sm font-medium">
          {t('users.message')}
        </label>
        <textarea
          id={messageId}
          name="invite-message"
          rows={2}
          maxLength={500}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className="mt-1 block w-full rounded border border-black/30 bg-white px-3 py-2 text-base"
        />
      </div>
      <p className="text-xs text-black/60">{t('users.inviteHint')}</p>
      <ErrorDetails error={error} known={INVITE_FIELDS} />
      <button type="submit" className={btnPrimary} disabled={busy} data-testid="send-invitation">
        {busy ? t('auth.working') : t('users.sendInvitation')}
      </button>
    </form>
  );
}

function InvitationRow(props: {
  invitation: Invitation;
  units: OrgUnits;
  isOwner: boolean;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const { invitation: i } = props;
  const [error, setError] = useState<unknown>(null);
  const open = i.status === 'INVITED' || i.status === 'EXPIRED';
  const allowed = props.isOwner || !i.roles.some((r) => r.role === 'TO');

  async function call(action: 'resend' | 'revoke') {
    setError(null);
    try {
      await api('POST', `/api/v1/invitations/${i.id}/${action}`, { version: i.version });
      props.onChanged();
    } catch (e) {
      setError(e);
    }
  }
  return (
    <li className="space-y-3 py-4 first:pt-0 last:pb-0" data-testid={`invitation-${i.email}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className="break-all font-semibold">{i.email}</span>
            <Tag>{t(`users.invitationStatus.${i.status}`)}</Tag>
          </p>
          <RoleList roles={i.roles} units={props.units} />
          <p className="text-xs text-black/60">
            {t('users.invitedBy', { name: i.invitedBy })}
            {open && (
              <>
                {' · '}
                {i.lastSentAt
                  ? t('users.sentAt', { time: when(i.lastSentAt) })
                  : t('users.sending')}
                {' · '}
                {t('users.expiresAt', { time: when(i.expiresAt) })}
              </>
            )}
          </p>
        </div>
        {open && allowed && (
          <div className="flex flex-wrap gap-2">
            <ConfirmButton
              label={t('users.resend')}
              question={t('users.confirmResend')}
              testId="resend"
              run={() => call('resend')}
            />
            <ConfirmButton
              label={t('users.revoke')}
              question={t('users.confirmRevoke', { email: i.email })}
              testId="revoke"
              run={() => call('revoke')}
            />
          </div>
        )}
      </div>
      <ErrorDetails error={error} />
    </li>
  );
}

// ---- Security --------------------------------------------------------------------------------

function SecurityTab() {
  const { t } = useTranslation();
  const [current, setCurrent] = useState<TenantSecurity | null>(null);
  const [required, setRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const show = useCallback((s: TenantSecurity) => {
    setCurrent(s);
    setRequired(s.mfaRequiredForAll);
  }, []);

  useEffect(() => {
    let active = true;
    api<TenantSecurity>('GET', '/api/v1/tenant/security').then(
      (s) => active && show(s),
      (e: unknown) => active && setError(e),
    );
    return () => {
      active = false;
    };
  }, [show]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!current) return;
    setBusy(true);
    setError(null);
    try {
      show(
        await api<TenantSecurity>('PATCH', '/api/v1/tenant/security', {
          version: current.version,
          mfaRequiredForAll: required,
        }),
      );
      setSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel title={t('users.tabs.security')} testId="tenant-security">
      <ErrorDetails error={error} />
      {current && (
        <form className="space-y-4" onSubmit={(e) => void submit(e)}>
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-black"
              data-testid="mfa-for-all"
              checked={required}
              onChange={(e) => {
                setSaved(false);
                setRequired(e.target.checked);
              }}
            />
            <span>
              <span className="font-medium">{t('users.mfaForAll')}</span>
              <span className="mt-1 block text-xs text-black/60">{t('users.mfaForAllHint')}</span>
            </span>
          </label>
          {saved && (
            <p role="status" className="text-sm font-semibold">
              {t('manage.saved')}
            </p>
          )}
          <button
            type="submit"
            className={btnPrimary}
            disabled={busy || required === current.mfaRequiredForAll}
            data-testid="save-security"
          >
            {busy ? t('auth.working') : t('manage.save')}
          </button>
        </form>
      )}
    </Panel>
  );
}
