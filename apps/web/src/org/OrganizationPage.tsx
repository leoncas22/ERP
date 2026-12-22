import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type SessionInfo } from '../auth/client';
import { ErrorBanner } from '../auth/ui';
import {
  type BranchNode,
  type CompanyNode,
  type MyPermissions,
  type OrgUnits,
  hasReference,
  scopeUnit,
  sortAssignments,
} from './model';

type Loaded = { perms: MyPermissions; units: OrgUnits };

async function fetchOrganization(): Promise<Loaded> {
  const [perms, units] = await Promise.all([
    api<MyPermissions>('GET', '/api/v1/me/permissions'),
    api<OrgUnits>('GET', '/api/v1/org/units'),
  ]);
  return { perms, units };
}

/**
 * Organization page (P0.5a, read-only): the caller's roles with their scope, and the
 * organization units those roles make visible. Units shown only as ancestors of an assigned
 * unit are marked "context only". Monochrome: state is carried by text and borders.
 */
export function OrganizationPage(props: { session: SessionInfo }) {
  const { t } = useTranslation();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await fetchOrganization());
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchOrganization().then(
      (d) => active && setData(d),
      (e: unknown) => active && setError(e),
    );
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{t('org.title')}</h1>
        <p className="mt-2 text-sm text-black/60">
          {t('org.subtitle', { tenant: props.session.activeTenant?.name ?? '—' })}
        </p>
      </div>

      {error !== null && (
        <div className="space-y-3">
          <p className="text-sm font-semibold">{t('org.loadError')}</p>
          <ErrorBanner error={error} />
          <button
            type="button"
            onClick={() => void load()}
            className="rounded bg-black px-4 py-2 text-sm font-medium text-white hover:bg-black/80"
          >
            {t('org.retry')}
          </button>
        </div>
      )}

      {data === null && error === null && (
        <p className="text-sm text-black/60" aria-live="polite">
          {t('auth.working')}
        </p>
      )}

      {data && (
        <>
          <section aria-labelledby="roles-heading">
            <h2 id="roles-heading" className="text-lg font-semibold">
              {t('org.rolesHeading')}
            </h2>
            {data.perms.assignments.length === 0 ? (
              <p className="mt-3 text-sm text-black/70" data-testid="no-roles">
                {t('org.noRoles')}
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-black/10 rounded border border-black/15">
                {sortAssignments(data.perms.assignments, data.units).map((a) => {
                  const unit = scopeUnit(a, data.units);
                  return (
                    <li
                      key={a.id}
                      data-testid="role-assignment"
                      className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
                    >
                      <span className="font-semibold">{t(`roles.${a.role}`)}</span>
                      <span className="text-black/70">
                        {unit === null ? t('org.scopeT') : t(`org.scope${a.scope.level}`, { unit })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-labelledby="units-heading">
            <h2 id="units-heading" className="text-lg font-semibold">
              {t('org.unitsHeading')}
            </h2>
            {data.units.companies.length === 0 ? (
              <p className="mt-3 text-sm text-black/70">{t('org.noUnits')}</p>
            ) : (
              <>
                {hasReference(data.units) && (
                  <p className="mt-1 text-xs text-black/60">{t('org.referenceHelp')}</p>
                )}
                <ul className="mt-3 space-y-4">
                  {data.units.companies.map((c) => (
                    <Company key={c.id} company={c} />
                  ))}
                </ul>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Tags(props: { unit: { status: string; access: string }; extra?: string[] }) {
  const { t } = useTranslation();
  const tags = [
    ...(props.extra ?? []),
    ...(props.unit.access === 'reference' ? [t('org.reference')] : []),
    ...(props.unit.status === 'INACTIVE' ? [t('org.inactive')] : []),
  ];
  return (
    <>
      {tags.map((tag) => (
        <span
          key={tag}
          className="shrink-0 rounded border border-black/30 px-1.5 text-[11px] leading-5 text-black/70"
        >
          {tag}
        </span>
      ))}
    </>
  );
}

function UnitName(props: { code: string; name: string; strong?: boolean }) {
  return (
    <span className="min-w-0">
      <span className={`font-mono text-xs ${props.strong ? 'font-semibold' : ''}`}>
        {props.code}
      </span>{' '}
      <span className={props.strong ? 'font-semibold' : ''}>{props.name}</span>
    </span>
  );
}

function Company({ company: c }: { company: CompanyNode }) {
  const { t } = useTranslation();
  return (
    <li
      className={`rounded border p-4 ${c.access === 'reference' ? 'border-dashed border-black/30' : 'border-black/15'}`}
      data-testid="org-company"
      data-access={c.access}
    >
      <div className="flex flex-wrap items-center gap-2 text-base">
        <UnitName code={c.code} name={c.name} strong />
        <Tags unit={c} />
      </div>
      {c.businessUnits.length > 0 && (
        <p className="mt-2 text-sm text-black/70">
          <span className="text-black/60">{t('org.businessUnits')}: </span>
          {c.businessUnits.map((u) => `${u.code} · ${u.name}`).join(', ')}
        </p>
      )}
      <ul className="mt-3 space-y-2 border-l border-black/15 pl-4">
        {c.branches.map((b) => (
          <Branch key={b.id} branch={b} />
        ))}
      </ul>
    </li>
  );
}

function Branch({ branch: b }: { branch: BranchNode }) {
  const { t } = useTranslation();
  return (
    <li data-testid="org-branch" data-access={b.access}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <UnitName code={b.code} name={b.name} strong={b.access === 'scoped'} />
        <Tags unit={b} extra={b.isHeadOffice ? [t('org.headOffice')] : []} />
      </div>
      {b.warehouses.length === 0 ? (
        <p className="mt-1 pl-4 text-xs text-black/50">{t('org.noWarehouses')}</p>
      ) : (
        <ul className="mt-1 space-y-1 pl-4" aria-label={t('org.warehouses')}>
          {b.warehouses.map((w) => (
            <li
              key={w.id}
              data-testid="org-warehouse"
              className="flex flex-wrap items-center gap-2 text-sm"
            >
              <span aria-hidden="true" className="text-black/40">
                └
              </span>
              <UnitName code={w.code} name={w.name} />
              <Tags unit={w} extra={w.sellable ? [] : [t('org.notSellable')]} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
