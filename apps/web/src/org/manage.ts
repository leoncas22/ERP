import { api } from '../auth/client';

/**
 * Organization management (P0.5b; 10 §4): shapes of the management endpoints and the pure
 * helpers the setup screens need. The API decides every rule; the screens only collect input,
 * send it with the API-03 conventions and show what comes back.
 */

export type UnitStatus = 'ACTIVE' | 'INACTIVE';
export type Timezone = 'Asia/Jakarta' | 'Asia/Makassar' | 'Asia/Jayapura';
export const TIMEZONES: readonly Timezone[] = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'];
export const COMPANY_LOCALES = ['id-ID', 'en-US'] as const;

/** SD-04 document types, in the API's order (apps/api/src/tenancy/settings.ts). */
export const DOCUMENT_TYPES = [
  'PURCHASE_REQUEST',
  'PURCHASE_ORDER',
  'GOODS_RECEIPT',
  'SUPPLIER_INVOICE',
  'SUPPLIER_PAYMENT',
  'SALES_ORDER',
  'PICK_LIST',
  'SHIPMENT',
  'SALES_INVOICE',
  'CUSTOMER_PAYMENT',
  'CREDIT_NOTE',
  'DEBIT_NOTE',
  'REFUND',
  'TRANSFER',
  'STOCK_ISSUE',
  'STOCK_ADJUSTMENT',
  'STOCK_OPNAME',
  'BIN_MOVE',
  'SALES_RETURN',
  'PURCHASE_RETURN',
  'OPENING_STOCK',
  'WRITE_OFF',
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

interface UnitBase {
  id: string;
  code: string;
  name: string;
  status: UnitStatus;
  address: string | null;
  version: number;
}
export type Company = UnitBase;
export interface Branch extends UnitBase {
  companyId: string;
  isHeadOffice: boolean;
  timezoneOverride: Timezone | null;
  effectiveTimezone: Timezone;
  taxLocationId: string | null;
}
export interface BusinessUnit extends UnitBase {
  companyId: string;
}
export interface Warehouse extends UnitBase {
  companyId: string;
  branchId: string;
  sellable: boolean;
}
export interface TaxLocation extends UnitBase {
  companyId: string;
  nitku: string;
  isHeadOffice: boolean;
}

export interface CompanySettings {
  companyId: string;
  legalName: string | null;
  npwp: string | null;
  legacyNpwp: string | null;
  pkp: boolean;
  pkpEffectiveDate: string | null;
  nib: string | null;
  baseCurrency: string;
  baseCurrencyLocked: boolean;
  locale: (typeof COMPANY_LOCALES)[number];
  timezone: Timezone;
  today: string;
  fiscalYearStartMonth: number;
  buMandatory: boolean;
  taxSetup: { headOfficeLocationMissing: boolean };
  version: number;
}

export interface Numbering {
  companyId: string;
  branchSegment: boolean;
  prefixes: Record<DocumentType, string | null>;
  version: number;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** The URL segment of each unit kind (10 §4.1). */
export const RESOURCE = {
  company: 'companies',
  branch: 'branches',
  business_unit: 'business-units',
  warehouse: 'warehouses',
  tax_location: 'tax-locations',
} as const;
export type UnitKind = keyof typeof RESOURCE;

export interface UnitOf {
  company: Company;
  branch: Branch;
  business_unit: BusinessUnit;
  warehouse: Warehouse;
  tax_location: TaxLocation;
}

// ---- Permissions -------------------------------------------------------------------------

export interface PermissionSummary {
  code: string;
  approvalMatrixOnly: boolean;
}

/** Whether the caller holds a permission outright somewhere (a hint for the UI only). */
export function holds(perms: readonly PermissionSummary[], code: string): boolean {
  return perms.some((p) => p.code === code && !p.approvalMatrixOnly);
}

// ---- Requests ----------------------------------------------------------------------------

/**
 * A fresh Idempotency-Key for one create attempt. The form keeps the same key until the
 * create succeeds, so a retry after a lost response replays it instead of creating twice.
 */
export function newIdempotencyKey(): string {
  return `web-${crypto.randomUUID()}`;
}

/** Every page of a list (lists are short here: an organization has tens of units). */
export async function listAll<K extends UnitKind>(
  kind: K,
  query: Record<string, string> = {},
): Promise<UnitOf[K][]> {
  const out: UnitOf[K][] = [];
  let cursor: string | null = null;
  do {
    const params = new URLSearchParams({ ...query, limit: '200' });
    if (cursor) params.set('cursor', cursor);
    const page: Page<UnitOf[K]> = await api('GET', `/api/v1/org/${RESOURCE[kind]}?${params}`);
    out.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

export function createUnit<K extends UnitKind>(kind: K, body: object, key: string) {
  return api<UnitOf[K]>('POST', `/api/v1/org/${RESOURCE[kind]}`, body, {
    'idempotency-key': key,
  });
}

export function updateUnit<K extends UnitKind>(kind: K, id: string, patch: object) {
  return api<UnitOf[K]>('PATCH', `/api/v1/org/${RESOURCE[kind]}/${id}`, patch);
}

export function setStatus(
  kind: UnitKind,
  unit: { id: string; version: number; status: UnitStatus },
) {
  const verb = unit.status === 'ACTIVE' ? 'deactivate' : 'reactivate';
  return api('POST', `/api/v1/org/${RESOURCE[kind]}/${unit.id}/${verb}`, {
    version: unit.version,
  });
}

// ---- Form helpers --------------------------------------------------------------------------

/**
 * The PATCH body for an edit (API-03): only the fields that changed, plus the version the form
 * was loaded from. Empty text becomes null for nullable fields.
 */
export function changedFields(
  original: { version: number },
  draft: Record<string, unknown>,
): Record<string, unknown> & { version: number } {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(draft)) {
    if (v === undefined) continue;
    const before = (original as Record<string, unknown>)[k];
    if (!Object.is(before ?? null, v ?? null)) out[k] = v;
  }
  return { ...out, version: original.version };
}

/** Text input to a nullable value: blank means "not set". */
export const nullable = (v: string): string | null => (v.trim() === '' ? null : v.trim());

/** Local wall-clock time in a timezone, e.g. for a branch in Jayapura (FR-L10N-04, b-5). */
export function localTime(timeZone: Timezone, at: Date, language: string): string {
  return new Intl.DateTimeFormat(language === 'id' ? 'id-ID' : 'en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(at);
}

/** Units sorted active first, then by code, so a list reads the same on every load. */
export function byStatusThenCode<T extends { status: UnitStatus; code: string }>(list: T[]): T[] {
  return [...list].sort(
    (a, b) =>
      (a.status === b.status ? 0 : a.status === 'ACTIVE' ? -1 : 1) || a.code.localeCompare(b.code),
  );
}
