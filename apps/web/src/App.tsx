import { useCallback, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getJson } from './api';
import { api, type SessionInfo } from './auth/client';
import { SecurityPage } from './auth/Security';
import { ReadOnly } from './components';
import { ManagePage } from './org/ManagePage';
import { holds, type PermissionSummary } from './org/manage';
import { OrganizationPage } from './org/OrganizationPage';
import { UsersPage } from './users/UsersPage';
import { DEFAULT_COMPANY_CONTEXT, formatNumber, formatTime } from './i18n/format';
import { isLanguage, type Language, LANGUAGES, rememberLanguage } from './i18n';
import {
  type ApiStatus,
  type CheckState,
  type DatabaseStatus,
  formatUptime,
  toApiStatus,
  toDatabaseStatus,
} from './status';

const APP_VERSION = '0.1.0';
const COMPANY = DEFAULT_COMPANY_CONTEXT;

/** Navigation for the foundation shell. Business modules are listed but disabled until their phase. */
const NAV_LATER = [
  { key: 'nav.inventory', phase: 'P1' },
  { key: 'nav.purchasing', phase: 'P2' },
  { key: 'nav.sales', phase: 'P3' },
  { key: 'nav.reports', phase: 'P4' },
] as const;

interface Snapshot {
  api: ApiStatus;
  database: DatabaseStatus;
  checkedAt?: Date;
}

const CHECKING: Snapshot = { api: { state: 'checking' }, database: { state: 'checking' } };

async function loadSnapshot(): Promise<Snapshot> {
  const [health, ready] = await Promise.all([getJson('/api/v1/health'), getJson('/api/v1/ready')]);
  return {
    api: toApiStatus(health.status, health.body),
    database: toDatabaseStatus(ready.status, ready.body),
    checkedAt: new Date(),
  };
}

export type Page = 'status' | 'organization' | 'security' | 'users' | 'setup';
const PAGES: readonly Page[] = ['status', 'organization', 'security'];
/** Pages of the Administration group, with the permission that shows them. */
const ADMIN_PAGES = [
  { page: 'users', permission: 'tenant.user.role_assign' },
  { page: 'setup', permission: 'tenant.org.manage' },
] as const;
const PAGE_LABEL = {
  status: 'nav.systemStatus',
  organization: 'nav.organization',
  users: 'nav.users',
  setup: 'nav.setup',
  security: 'nav.security',
} as const;

/**
 * The caller's permission summary in the active tenant. It only decides which pages the
 * navigation offers; the API checks every request again.
 */
function usePermissions(tenantId: string | undefined): PermissionSummary[] {
  // Kept with the tenant it was loaded for, so a tenant switch never shows the previous
  // tenant's pages while the new summary loads.
  const [loaded, setLoaded] = useState<{ tenantId: string; perms: PermissionSummary[] } | null>(
    null,
  );
  useEffect(() => {
    if (!tenantId) return;
    let active = true;
    api<{ permissions: PermissionSummary[] }>('GET', '/api/v1/me/permissions').then(
      (r) => active && setLoaded({ tenantId, perms: r.permissions }),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [tenantId]);
  return loaded && loaded.tenantId === tenantId ? loaded.perms : [];
}

export interface AppProps {
  session: SessionInfo;
  page: Page;
  onPage: (page: Page) => void;
  onSignOut: () => void;
  onSwitchTenant: (() => void) | undefined;
  onEnroll: () => void;
  onCodes: (codes: string[]) => void;
  onSessionChanged: () => void;
  onLanguage: (lang: string) => void;
}

export function App(props: AppProps) {
  const { t } = useTranslation();
  const { session } = props;
  const [snapshot, setSnapshot] = useState<Snapshot>(CHECKING);
  const [menuOpen, setMenuOpen] = useState(false);
  const drawerId = useId();
  const perms = usePermissions(session.activeTenant?.tenantId);
  const adminPages = ADMIN_PAGES.filter((a) => holds(perms, a.permission)).map((a) => a.page);
  // A page the caller may not open (any more) shows the read-only Organization page instead.
  const page: Page =
    PAGES.includes(props.page) || adminPages.some((p) => p === props.page)
      ? props.page
      : 'organization';
  const navLink = (p: Page) => (
    <li key={p}>
      <a
        href="#main"
        aria-current={page === p ? 'page' : undefined}
        data-testid={`nav-${p}`}
        className={`block rounded px-3 py-2 text-sm ${
          page === p ? 'bg-white font-semibold text-black' : 'text-white hover:bg-white/10'
        }`}
        onClick={() => {
          props.onPage(p);
          setMenuOpen(false);
        }}
      >
        {t(PAGE_LABEL[p])}
      </a>
    </li>
  );

  const refresh = useCallback(async () => {
    setSnapshot(CHECKING);
    setSnapshot(await loadSnapshot());
  }, []);

  useEffect(() => {
    let active = true;
    void loadSnapshot().then((s) => {
      if (active) setSnapshot(s);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const suspended = session.activeTenant?.status === 'SUSPENDED';
  const checking = snapshot.api.state === 'checking' || snapshot.database.state === 'checking';
  const duration = (u: 'd' | 'h' | 'm' | 's', value: number) =>
    t(`duration.${u}`, { value: formatNumber(value, COMPANY) });

  return (
    <div className="min-h-dvh bg-white text-black md:flex">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-white focus:px-3 focus:py-2 focus:text-black"
      >
        {t('app.skipToContent')}
      </a>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 bg-black px-4 text-white md:hidden">
        <Brand />
        <div className="flex items-center gap-2">
          <LanguageSwitch tone="dark" onChange={props.onLanguage} />
          <button
            type="button"
            className="rounded border border-white/40 px-3 py-1.5 text-sm font-medium hover:bg-white/10"
            aria-expanded={menuOpen}
            aria-controls={drawerId}
            onClick={() => setMenuOpen((o) => !o)}
          >
            {menuOpen ? t('app.close') : t('app.menu')}
          </button>
        </div>
      </header>

      {menuOpen && (
        <div
          className="fixed inset-x-0 top-14 bottom-0 z-30 bg-black/50 md:hidden"
          aria-hidden="true"
          onClick={() => setMenuOpen(false)}
        />
      )}

      {/* Sidebar: black surface, white text; drawer on mobile */}
      <aside
        id={drawerId}
        className={`fixed top-14 bottom-0 left-0 z-40 w-64 flex-col bg-black text-white md:sticky md:top-0 md:flex md:h-dvh ${
          menuOpen ? 'flex' : 'hidden'
        }`}
        aria-label={t('app.primaryNavigation')}
      >
        {/* On mobile the top bar already shows the brand */}
        <div className="hidden h-16 items-center px-5 md:flex">
          <Brand />
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label={t('app.mainNavigation')}>
          <ul className="space-y-1">{PAGES.map(navLink)}</ul>
          {adminPages.length > 0 && (
            <div data-testid="nav-administration">
              <p
                id={`${drawerId}-admin`}
                className="mt-6 px-3 text-xs font-medium uppercase tracking-wider text-white/50"
              >
                {t('nav.administration')}
              </p>
              <ul className="mt-2 space-y-1" aria-labelledby={`${drawerId}-admin`}>
                {adminPages.map(navLink)}
              </ul>
            </div>
          )}
          <p className="mt-6 px-3 text-xs font-medium uppercase tracking-wider text-white/50">
            {t('app.laterPhases')}
          </p>
          <ul className="mt-2 space-y-1">
            {NAV_LATER.map((item) => (
              <li key={item.key}>
                <span
                  aria-disabled="true"
                  className="flex cursor-not-allowed items-center justify-between gap-2 rounded px-3 py-2 text-sm text-white/50"
                >
                  <span className="min-w-0 truncate">{t(item.key)}</span>
                  <span className="shrink-0 rounded border border-white/20 px-1.5 text-[11px] leading-5">
                    {item.phase}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </nav>
        {/* Mobile: account actions live in the drawer */}
        <div className="border-t border-white/15 px-5 py-4 md:hidden">
          <AccountBlock {...props} tone="dark" />
        </div>
        <div className="border-t border-white/15 px-5 py-4 text-xs text-white/60">
          {t('app.footer', { version: APP_VERSION })}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Desktop top bar */}
        <header className="hidden h-16 items-center justify-between gap-6 border-b border-black/10 px-10 md:flex">
          <TenantBadge session={session} onSwitch={props.onSwitchTenant} />
          <div className="flex items-center gap-6">
            <AccountBlock {...props} tone="light" />
            <LanguageSwitch tone="light" onChange={props.onLanguage} />
          </div>
        </header>
        {/* Mobile: the active tenant stays visible under the top bar (UX-SEC-07) */}
        <div className="border-b border-black/10 px-4 py-2 md:hidden">
          <TenantBadge session={session} onSwitch={props.onSwitchTenant} />
        </div>
        {/* UX-SEC-04 */}
        {suspended && (
          <div
            role="status"
            data-testid="suspended-banner"
            className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-black px-4 py-3 text-sm text-white md:px-10"
          >
            <span className="font-semibold">{t('tenant.suspended')}</span>
            <button
              type="button"
              className="underline underline-offset-4 hover:no-underline"
              onClick={props.onSessionChanged}
            >
              {t('tenant.checkAgain')}
            </button>
          </div>
        )}

        <main id="main" className="flex-1 px-4 py-6 md:px-10 md:py-10" tabIndex={-1}>
          <ReadOnly value={suspended}>
            {page === 'security' ? (
              <SecurityPage
                session={session}
                onEnroll={props.onEnroll}
                onCodes={props.onCodes}
                onChanged={props.onSessionChanged}
              />
            ) : page === 'organization' ? (
              <OrganizationPage session={session} />
            ) : page === 'users' ? (
              <UsersPage
                key={session.activeTenant?.tenantId}
                session={session}
                isOwner={holds(perms, 'tenant.owner.manage')}
              />
            ) : page === 'setup' ? (
              <ManagePage
                session={session}
                canNumbering={holds(perms, 'tenant.numbering.manage')}
              />
            ) : (
              <div className="mx-auto max-w-4xl">
                <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
                  {t('status.title')}
                </h1>
                <p className="mt-2 text-sm text-black/60">{t('status.subtitle')}</p>

                <div
                  role="note"
                  className="mt-6 rounded border border-black/15 bg-black/[0.03] px-4 py-3 text-sm text-black/80"
                >
                  {t('status.notice')}
                </div>

                <section aria-labelledby="checks-heading" className="mt-8">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 id="checks-heading" className="text-lg font-semibold">
                      {t('status.checksHeading')}
                    </h2>
                    <button
                      type="button"
                      onClick={() => void refresh()}
                      disabled={checking}
                      className="rounded bg-black px-4 py-2 text-sm font-medium text-white hover:bg-black/80 disabled:cursor-wait disabled:bg-black/40"
                    >
                      {checking ? t('status.checking') : t('status.refresh')}
                    </button>
                  </div>

                  <div className="mt-4 grid gap-4 sm:grid-cols-2" aria-live="polite">
                    <StatusCard
                      testId="api-status"
                      title={t('status.api')}
                      state={snapshot.api.state}
                      upLabel={t('status.operational')}
                      details={
                        snapshot.api.state === 'up'
                          ? [
                              [t('status.version'), snapshot.api.version ?? '—'],
                              [
                                t('status.uptime'),
                                snapshot.api.uptimeSeconds === undefined
                                  ? '—'
                                  : formatUptime(snapshot.api.uptimeSeconds, duration),
                              ],
                            ]
                          : []
                      }
                    />
                    <StatusCard
                      testId="db-status"
                      title={t('status.database')}
                      state={snapshot.database.state}
                      upLabel={t('status.connected')}
                      details={
                        snapshot.database.state === 'up'
                          ? [
                              [
                                t('status.responseTime'),
                                snapshot.database.latencyMs === undefined
                                  ? '—'
                                  : t('status.milliseconds', {
                                      value: formatNumber(snapshot.database.latencyMs, COMPANY),
                                    }),
                              ],
                            ]
                          : []
                      }
                    />
                  </div>

                  <p className="mt-4 text-xs text-black/60" data-testid="last-checked">
                    {snapshot.checkedAt
                      ? t('status.lastChecked', { time: formatTime(snapshot.checkedAt, COMPANY) })
                      : t('status.checkingServices')}
                  </p>
                  <p className="mt-1 text-xs text-black/60">
                    {t('status.companyContext', {
                      locale: COMPANY.locale,
                      timeZone: COMPANY.timeZone,
                    })}
                  </p>
                </section>
              </div>
            )}
          </ReadOnly>
        </main>
      </div>
    </div>
  );
}

export function Brand() {
  return (
    <span className="flex items-center gap-2 text-base font-bold tracking-[0.18em]">
      <span aria-hidden="true" className="inline-block size-5 rounded-sm bg-white" />
      STOCKWISE
    </span>
  );
}

/** The active tenant, always visible (UX-SEC-07), with the switcher for multi-tenant users. */
function TenantBadge(props: { session: SessionInfo; onSwitch: (() => void) | undefined }) {
  const { t } = useTranslation();
  const tenant = props.session.activeTenant;
  return (
    <div className="flex min-w-0 items-center gap-3 text-sm">
      <span className="text-black/60">{t('tenant.active')}</span>
      <span className="min-w-0 truncate font-semibold" data-testid="active-tenant">
        {tenant?.name ?? '—'}
      </span>
      {props.onSwitch && (
        <button
          type="button"
          onClick={props.onSwitch}
          data-testid="switch-tenant"
          className="shrink-0 rounded border border-black/30 px-2 py-0.5 text-xs font-medium hover:border-black"
        >
          {t('tenant.switch')}
        </button>
      )}
    </div>
  );
}

function AccountBlock(props: AppProps & { tone: 'dark' | 'light' }) {
  const { t } = useTranslation();
  const muted = props.tone === 'dark' ? 'text-white/60' : 'text-black/60';
  const button =
    props.tone === 'dark'
      ? 'border-white/40 text-white hover:bg-white/10'
      : 'border-black/30 text-black hover:border-black';
  return (
    <div className="flex min-w-0 items-center gap-3 text-sm">
      <span className="min-w-0">
        <span className="block truncate font-semibold" data-testid="user-name">
          {props.session.identity.displayName}
        </span>
        <span className={`block truncate text-xs ${muted}`}>{props.session.identity.email}</span>
      </span>
      <button
        type="button"
        onClick={props.onSignOut}
        data-testid="sign-out"
        className={`shrink-0 rounded border px-3 py-1 text-xs font-semibold ${button}`}
      >
        {t('auth.signOut')}
      </button>
    </div>
  );
}

/** UX-L10N-04: switching applies immediately, without a reload. */
export function LanguageSwitch({
  tone,
  onChange,
}: {
  tone: 'dark' | 'light';
  onChange?: (lang: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const current: Language = isLanguage(i18n.language) ? i18n.language : 'en';
  const choose = (lang: Language) => {
    void i18n.changeLanguage(lang);
    rememberLanguage(window.localStorage, lang);
    onChange?.(lang);
  };
  const frame = tone === 'dark' ? 'border-white/40' : 'border-black/20';
  return (
    <div
      role="group"
      aria-label={t('language.label')}
      className={`flex overflow-hidden rounded border text-xs font-semibold ${frame}`}
    >
      {LANGUAGES.map((lang) => {
        const active = lang === current;
        const look =
          tone === 'dark'
            ? active
              ? 'bg-white text-black'
              : 'text-white hover:bg-white/10'
            : active
              ? 'bg-black text-white'
              : 'text-black hover:bg-black/5';
        return (
          <button
            key={lang}
            type="button"
            lang={lang}
            aria-pressed={active}
            title={t(`language.${lang}`)}
            data-testid={`lang-${lang}`}
            onClick={() => choose(lang)}
            className={`px-2.5 py-1.5 uppercase ${look}`}
          >
            <span aria-hidden="true">{lang}</span>
            <span className="sr-only">{t(`language.${lang}`)}</span>
          </button>
        );
      })}
    </div>
  );
}

function StatusCard(props: {
  testId: string;
  title: string;
  state: CheckState;
  upLabel: string;
  details: [string, string][];
}) {
  const { t } = useTranslation();
  const label =
    props.state === 'up'
      ? props.upLabel
      : props.state === 'checking'
        ? t('status.checking')
        : t('status.unavailable');
  return (
    <article
      data-testid={props.testId}
      data-state={props.state}
      className="rounded border border-black/15 p-5"
    >
      <h3 className="text-sm font-medium text-black/60">{props.title}</h3>
      <p className="mt-2 flex items-center gap-2 text-lg font-semibold">
        {/* Shape, not colour, distinguishes states: filled = up, hollow = down, dashed = checking */}
        <span
          aria-hidden="true"
          className={`inline-block size-3 shrink-0 rounded-full border-2 border-black ${
            props.state === 'up' ? 'bg-black' : props.state === 'checking' ? 'border-dashed' : ''
          }`}
        />
        {label}
      </p>
      {props.details.length > 0 && (
        <dl className="mt-3 space-y-1 text-sm">
          {props.details.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <dt className="text-black/60">{k}</dt>
              <dd className="font-mono">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </article>
  );
}
