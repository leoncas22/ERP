/**
 * Platform administration (P0.5e; 10 §7): shapes of the endpoints and the pure helpers of the
 * console. The API decides every rule and records every action.
 */

export const TENANT_STATUSES = ['PROVISIONED', 'ACTIVE', 'SUSPENDED'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export interface Tenant {
  id: string;
  code: string;
  name: string;
  status: TenantStatus;
  defaultLanguage: 'en' | 'id';
  createdAt: string;
  ownerInvitation: {
    email: string;
    name: string | null;
    status: 'INVITED' | 'EXPIRED';
    expiresAt: string;
    lastSentAt: string | null;
  } | null;
}

export interface PlatformEvent {
  id: string;
  occurredAt: string;
  actor: { type: string; id: string; name: string | null };
  action: string;
  target: { type: string; id: string | null };
  tenant: { id: string; code: string; name: string } | null;
  changes: Record<string, { before?: unknown; after?: unknown }>;
  metadata: Record<string, unknown>;
  correlationId: string;
}

/** The actions of the platform trail, in the order of the filter. */
export const PLATFORM_ACTIONS = [
  'platform.tenant.provisioned',
  'platform.tenant.activated',
  'platform.tenant.suspended',
  'platform.tenant.reactivated',
  'platform.owner_invitation.created',
  'platform.owner_invitation.resent',
  'platform.owner_invitation.revoked',
  'platform.identity.email_changed',
  'platform.operator.granted',
] as const;

/** `platform.tenant.suspended` → `tenant_suspended`, the key of its text. */
export const actionKey = (action: string) => action.replace(/^platform\./, '').replaceAll('.', '_');

const without = (o: Record<string, string>) =>
  new URLSearchParams(Object.entries(o).filter(([, v]) => v !== ''));

export function tenantsPath(filter: { search: string; status: string }): string {
  return `/api/v1/platform/tenants?${without({ search: filter.search.trim(), status: filter.status })}`;
}

export interface AuditFilter {
  /** Days as typed (YYYY-MM-DD), or empty. */
  from: string;
  to: string;
  action: string;
  tenantId: string;
}

/** Whole days in Western Indonesia Time, the default time zone; the last day is included. */
export function auditPath(f: AuditFilter): string {
  const start = (day: string, plusDays = 0) =>
    day === ''
      ? ''
      : new Date(Date.parse(`${day}T00:00:00+07:00`) + plusDays * 24 * 60 * 60_000).toISOString();
  return `/api/v1/platform/audit?${without({
    from: start(f.from),
    to: start(f.to, 1),
    action: f.action,
    tenantId: f.tenantId,
  })}`;
}

export interface EventDetail {
  field: string;
  before: unknown;
  after: unknown;
}

/** What an event says besides its action: changed fields first, then the reason and counts. */
export function eventDetails(e: Pick<PlatformEvent, 'changes' | 'metadata'>): EventDetail[] {
  return [
    ...Object.entries(e.changes).map(([field, c]) => ({
      field,
      before: c.before ?? null,
      after: c.after ?? null,
    })),
    ...Object.entries(e.metadata).map(([field, v]) => ({ field, before: null, after: v })),
  ].filter((d) => d.before !== null || d.after !== null);
}
