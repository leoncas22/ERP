import {
  type Expression,
  type ExpressionBuilder,
  type Selectable,
  sql,
  type SqlBool,
  type Transaction,
} from 'kysely';
import {
  branchAuditPolicy,
  businessUnitAuditPolicy,
  companyAuditPolicy,
  numberingAuditPolicy,
  taxLocationAuditPolicy,
  warehouseAuditPolicy,
} from '../audit/catalog.js';
import type { AuditPolicy } from '../audit/policy.js';
import { recordAudit, type AuditRequestContext } from '../audit/writer.js';
import type {
  BranchesTable,
  BusinessUnitsTable,
  CompaniesTable,
  CompanyLocale,
  Database,
  OrgUnitStatus,
  SupportedTimezone,
  TaxBusinessLocationsTable,
  WarehousesTable,
} from '../db/schema.js';
import type { Authorizer, ScopeTarget } from '../iam/authorization.js';
import type { PermissionCode } from '../iam/permissions.js';
import { AppError, type ErrorCode } from '../kernel/errors.js';
import type { Actor } from '../kernel/identity.js';
import {
  type IdentifierKind,
  isValidIdentifier,
  nitkuMatchesNpwp,
  normalizeIdentifier,
} from './identifiers.js';
import {
  createBranch,
  createBusinessUnit,
  createCompany,
  createWarehouse,
} from './organization.js';
import {
  dateIn,
  type DocumentType,
  DOCUMENT_TYPE_CODES,
  effectiveTimezone,
  isSupportedCurrency,
} from './settings.js';

/**
 * Organization management commands and lists (P0.5b; 10 §4; 09 §5.12; FR-ORG-02/03).
 *
 * Every function runs in the caller's tenant transaction. Order of checks (05 §1.4): the
 * target's scope (outside → TargetNotFound, answered 404 and recorded by the route), then the
 * permission (403), then business rules. Every change writes an audit record in the same
 * transaction (b-7). Updates use optimistic concurrency (`version`, API-03).
 */

type Tx = Transaction<Database>;

export type UnitKind = 'company' | 'branch' | 'business_unit' | 'warehouse' | 'tax_location';

/** What a 404 can be about: organization units, and users and invitations (P0.5c). */
export type TargetKind = UnitKind | 'membership' | 'invitation';

/** Out of scope or unknown: the route answers 404 and records `authz.target_not_found`. */
export class TargetNotFound extends AppError {
  constructor(
    readonly kind: TargetKind,
    readonly targetId: string,
  ) {
    super('NOT_FOUND');
  }
}

/**
 * A refused command that is itself worth a record: the route answers 403 and records
 * `authz.permission_denied` with the permission that was missing.
 */
export class TargetForbidden extends AppError {
  constructor(
    readonly kind: TargetKind,
    readonly targetId: string,
    readonly permission: PermissionCode,
  ) {
    super('FORBIDDEN');
  }
}

export interface Caller {
  actor: Actor;
  ctx: AuditRequestContext;
  authz: Authorizer;
}

const ORG: PermissionCode = 'tenant.org.manage';

const fail = (code: ErrorCode, field: string, fieldCode: string) =>
  new AppError(code, { fields: [{ field, code: fieldCode }] });

function authorize(
  caller: Caller,
  kind: UnitKind,
  id: string,
  target: ScopeTarget,
  permission: PermissionCode = ORG,
): void {
  if (!caller.authz.covers(target)) throw new TargetNotFound(kind, id);
  if (!caller.authz.holds(permission, target)) throw new AppError('FORBIDDEN');
}

/**
 * AZ-07 / D-14: a suspended tenant accepts no writes. The share lock makes suspension wait for
 * writes in progress, and later writes wait for the suspension: nothing is written after it.
 * `activating` takes the stronger lock at once, for a transaction that will change the status.
 */
export async function assertTenantWritable(
  tx: Tx,
  opts: { activating?: boolean } = {},
): Promise<void> {
  const q = tx.selectFrom('tenancy.tenants').select('status');
  const t = await (opts.activating ? q.forNoKeyUpdate() : q.forShare()).executeTakeFirstOrThrow();
  if (t.status === 'SUSPENDED') throw new AppError('TENANT_SUSPENDED');
}

export function checkVersion(row: { version: number }, version: number): void {
  if (row.version !== version) throw new AppError('STALE_VERSION');
}

/** The fields of `patch` whose value differs from `row` (undefined = not sent). */
function diff<T extends object, K extends keyof T>(
  row: T,
  patch: { [P in K]?: T[P] | undefined },
): { [P in K]?: T[P] } {
  const out: { [P in K]?: T[P] } = {};
  for (const k of Object.keys(patch) as K[]) {
    const v = patch[k];
    if (v !== undefined && v !== row[k]) out[k] = v;
  }
  return out;
}

function pick<T extends object>(row: T, keys: (keyof T)[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((k) => [k, row[k]]));
}

const iso = (d: Date) => d.toISOString();

// ---- Representations (10 §4) ---------------------------------------------------------------

type Company = Selectable<CompaniesTable>;
type Branch = Selectable<BranchesTable>;
type BusinessUnit = Selectable<BusinessUnitsTable>;
type Warehouse = Selectable<WarehousesTable>;
type TaxLocation = Selectable<TaxBusinessLocationsTable>;

export const companyView = (c: Company) => ({
  id: c.id,
  code: c.code,
  name: c.name,
  status: c.status,
  address: c.address,
  version: c.version,
  createdAt: iso(c.created_at),
  updatedAt: iso(c.updated_at),
});

export function settingsView(c: Company, headOfficeTaxLocation: boolean, now: Date) {
  return {
    companyId: c.id,
    legalName: c.legal_name,
    npwp: c.npwp,
    legacyNpwp: c.legacy_npwp,
    pkp: c.pkp,
    pkpEffectiveDate: c.pkp_effective_date,
    nib: c.nib,
    baseCurrency: c.base_currency,
    baseCurrencyLocked: c.first_posted_at !== null,
    locale: c.locale,
    timezone: c.timezone,
    /** FR-L10N-04: business-date logic uses the company timezone. */
    today: dateIn(c.timezone, now),
    fiscalYearStartMonth: c.fiscal_year_start_month,
    buMandatory: c.bu_mandatory,
    /** PRD §4.3: a company with an NPWP needs a head-office Tax Business Location. */
    taxSetup: { headOfficeLocationMissing: c.npwp !== null && !headOfficeTaxLocation },
    version: c.version,
    updatedAt: iso(c.updated_at),
  };
}

export const branchView = (b: Branch, companyTimezone: SupportedTimezone) => ({
  id: b.id,
  companyId: b.company_id,
  code: b.code,
  name: b.name,
  status: b.status,
  isHeadOffice: b.is_head_office,
  address: b.address,
  timezoneOverride: b.timezone_override,
  /** Display only (A-23): business dates still follow the company timezone. */
  effectiveTimezone: effectiveTimezone(companyTimezone, b.timezone_override),
  taxLocationId: b.tax_location_id,
  version: b.version,
  createdAt: iso(b.created_at),
  updatedAt: iso(b.updated_at),
});

export const businessUnitView = (u: BusinessUnit) => ({
  id: u.id,
  companyId: u.company_id,
  code: u.code,
  name: u.name,
  status: u.status,
  address: u.address,
  version: u.version,
  createdAt: iso(u.created_at),
  updatedAt: iso(u.updated_at),
});

export const warehouseView = (w: Warehouse) => ({
  id: w.id,
  companyId: w.company_id,
  branchId: w.branch_id,
  code: w.code,
  name: w.name,
  status: w.status,
  sellable: w.sellable,
  address: w.address,
  version: w.version,
  createdAt: iso(w.created_at),
  updatedAt: iso(w.updated_at),
});

export const taxLocationView = (t: TaxLocation) => ({
  id: t.id,
  companyId: t.company_id,
  code: t.code,
  name: t.name,
  nitku: t.nitku,
  status: t.status,
  isHeadOffice: t.is_head_office,
  address: t.address,
  version: t.version,
  createdAt: iso(t.created_at),
  updatedAt: iso(t.updated_at),
});

// ---- Loading ---------------------------------------------------------------------------------

const getCompany = (tx: Tx, id: string, lock = false) => {
  const q = tx.selectFrom('tenancy.companies').selectAll().where('id', '=', id);
  return (lock ? q.forUpdate() : q).executeTakeFirst();
};
const getBranch = (tx: Tx, id: string, lock = false) => {
  const q = tx.selectFrom('tenancy.branches').selectAll().where('id', '=', id);
  return (lock ? q.forUpdate() : q).executeTakeFirst();
};
const getBusinessUnit = (tx: Tx, id: string, lock = false) => {
  const q = tx.selectFrom('tenancy.business_units').selectAll().where('id', '=', id);
  return (lock ? q.forUpdate() : q).executeTakeFirst();
};
const getWarehouse = (tx: Tx, id: string, lock = false) => {
  const q = tx.selectFrom('tenancy.warehouses').selectAll().where('id', '=', id);
  return (lock ? q.forUpdate() : q).executeTakeFirst();
};
const getTaxLocation = (tx: Tx, id: string, lock = false) => {
  const q = tx.selectFrom('tenancy.tax_business_locations').selectAll().where('id', '=', id);
  return (lock ? q.forUpdate() : q).executeTakeFirst();
};

/**
 * Concurrency rule (09 §5.12): the company row is the lock for its structure. Commands that
 * check or change sibling or child state (deactivation, reactivation) lock it FOR UPDATE;
 * commands that rely on a parent's state staying put (creates, links, NITKU edits) lock it
 * FOR SHARE. The company is always locked before the unit, so commands cannot deadlock each
 * other, and the counts behind DEACTIVATION_BLOCKED cannot be raced.
 */
async function lockCompany(tx: Tx, id: string, mode: 'share' | 'update'): Promise<Company> {
  const q = tx.selectFrom('tenancy.companies').selectAll().where('id', '=', id);
  return (mode === 'share' ? q.forShare() : q.forUpdate()).executeTakeFirstOrThrow();
}

async function companyTimezone(tx: Tx, companyId: string): Promise<SupportedTimezone> {
  const c = await tx
    .selectFrom('tenancy.companies')
    .select('timezone')
    .where('id', '=', companyId)
    .executeTakeFirstOrThrow();
  return c.timezone;
}

async function hasHeadOfficeTaxLocation(tx: Tx, companyId: string): Promise<boolean> {
  const r = await tx
    .selectFrom('tenancy.tax_business_locations')
    .select('id')
    .where('company_id', '=', companyId)
    .where('is_head_office', '=', true)
    .executeTakeFirst();
  return r !== undefined;
}

/** Single reads with full fields (10 §4.4). Null when unknown or not covered (AZ-05). */
export async function readUnit(tx: Tx, authz: Authorizer, kind: UnitKind, id: string) {
  switch (kind) {
    case 'company': {
      const c = await getCompany(tx, id);
      return c && authz.covers({ companyId: c.id }) ? companyView(c) : null;
    }
    case 'branch': {
      const b = await getBranch(tx, id);
      if (!b || !authz.covers({ companyId: b.company_id, branchId: b.id })) return null;
      return branchView(b, await companyTimezone(tx, b.company_id));
    }
    case 'business_unit': {
      const u = await getBusinessUnit(tx, id);
      return u && authz.covers({ companyId: u.company_id }) ? businessUnitView(u) : null;
    }
    case 'warehouse': {
      const w = await getWarehouse(tx, id);
      const t = w && { companyId: w.company_id, branchId: w.branch_id, warehouseId: w.id };
      return w && t && authz.covers(t) ? warehouseView(w) : null;
    }
    case 'tax_location': {
      const l = await getTaxLocation(tx, id);
      return l && authz.covers({ companyId: l.company_id }) ? taxLocationView(l) : null;
    }
  }
}

// ---- Audit helpers -----------------------------------------------------------------------

async function audit(
  tx: Tx,
  caller: Caller,
  policy: AuditPolicy,
  action: string,
  targetId: string,
  companyId: string,
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown>,
  metadata?: Record<string, unknown>,
) {
  await recordAudit(tx, policy, caller.actor, caller.ctx, {
    action,
    targetId,
    companyId,
    ...(before ? { before } : {}),
    after,
    ...(metadata ? { metadata } : {}),
  });
}

// ---- Companies ----------------------------------------------------------------------------

export interface UnitFields {
  code?: string;
  name?: string;
  address?: string | null;
}

export async function createCompanyCommand(
  tx: Tx,
  caller: Caller,
  input: { code: string; name: string; address?: string | null },
) {
  if (!caller.authz.holds(ORG)) throw new AppError('FORBIDDEN');
  const { companyId } = await createCompany(tx, caller.actor, caller.ctx, input);
  return companyView((await getCompany(tx, companyId))!);
}

export async function updateCompany(
  tx: Tx,
  caller: Caller,
  id: string,
  input: UnitFields & { version: number },
) {
  const c = await getCompany(tx, id, true);
  if (!c) throw new TargetNotFound('company', id);
  authorize(caller, 'company', id, { companyId: id });
  checkVersion(c, input.version);
  const changes = diff(c, { code: input.code, name: input.name, address: input.address });
  if (Object.keys(changes).length === 0) return companyView(c);
  const row = await tx
    .updateTable('tenancy.companies')
    .set({ ...changes, version: c.version + 1, updated_at: sql`now()` })
    .where('id', '=', id)
    .where('version', '=', c.version)
    .returningAll()
    .executeTakeFirstOrThrow();
  const keys = Object.keys(changes) as (keyof Company)[];
  await audit(
    tx,
    caller,
    companyAuditPolicy,
    'tenancy.company.updated',
    id,
    id,
    pick(c, keys),
    pick(row, keys),
  );
  return companyView(row);
}

// ---- Company settings (FR-ORG-03) -------------------------------------------------------------

export interface SettingsPatch {
  version: number;
  legalName?: string | null;
  npwp?: string | null;
  legacyNpwp?: string | null;
  pkp?: boolean;
  pkpEffectiveDate?: string | null;
  nib?: string | null;
  baseCurrency?: string;
  locale?: CompanyLocale;
  timezone?: SupportedTimezone;
  fiscalYearStartMonth?: number;
  buMandatory?: boolean;
}

/** Digits-only normalization plus the configured format (FR-L10N-06). */
function identifier(kind: IdentifierKind, field: string, raw: string | null | undefined) {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const v = normalizeIdentifier(raw);
  if (v === null) return null;
  if (!isValidIdentifier(kind, v)) throw fail('IDENTIFIER_FORMAT_INVALID', field, 'invalid_format');
  return v;
}

export async function readSettings(tx: Tx, authz: Authorizer, companyId: string, now: Date) {
  const c = await getCompany(tx, companyId);
  if (!c || !authz.covers({ companyId })) return null;
  return settingsView(c, await hasHeadOfficeTaxLocation(tx, companyId), now);
}

export async function updateSettings(
  tx: Tx,
  caller: Caller,
  companyId: string,
  input: SettingsPatch,
  now: Date,
) {
  const c = await getCompany(tx, companyId, true);
  if (!c) throw new TargetNotFound('company', companyId);
  authorize(caller, 'company', companyId, { companyId });
  checkVersion(c, input.version);

  const npwp = identifier('npwp', 'npwp', input.npwp);
  const legacy = identifier('legacyNpwp', 'legacyNpwp', input.legacyNpwp);
  const nib = identifier('nib', 'nib', input.nib);

  const next = {
    legal_name: input.legalName === undefined ? undefined : input.legalName?.trim() || null,
    npwp,
    legacy_npwp: legacy,
    nib,
    pkp: input.pkp,
    pkp_effective_date: input.pkpEffectiveDate,
    base_currency: input.baseCurrency,
    locale: input.locale,
    timezone: input.timezone,
    fiscal_year_start_month: input.fiscalYearStartMonth,
    bu_mandatory: input.buMandatory,
  };
  // PKP status and its effective date go together (PRD §12.6).
  const pkp = next.pkp ?? c.pkp;
  if (!pkp) next.pkp_effective_date = null;
  else if (
    (next.pkp_effective_date === undefined ? c.pkp_effective_date : next.pkp_effective_date) ===
    null
  ) {
    throw fail('VALIDATION_FAILED', 'pkpEffectiveDate', 'required');
  }
  const changes = diff(c, next);

  if (changes.base_currency !== undefined) {
    if (!isSupportedCurrency(changes.base_currency)) {
      throw fail('VALIDATION_FAILED', 'baseCurrency', 'invalid_value');
    }
    if (c.first_posted_at !== null) throw new AppError('BASE_CURRENCY_LOCKED');
  }
  // 05: the BU-mandatory flag is a company setting under tenant.settings.manage.
  if (
    changes.bu_mandatory !== undefined &&
    !caller.authz.holds('tenant.settings.manage', { companyId })
  ) {
    throw new AppError('FORBIDDEN');
  }
  // FR-L10N-07: every Tax Business Location must stay consistent with the company NPWP.
  if (changes.npwp !== undefined) {
    const locations = await tx
      .selectFrom('tenancy.tax_business_locations')
      .select('nitku')
      .where('company_id', '=', companyId)
      .execute();
    const npwpNext = changes.npwp;
    if (locations.some((l) => npwpNext === null || !nitkuMatchesNpwp(l.nitku, npwpNext))) {
      throw fail('NPWP_NITKU_MISMATCH', 'npwp', 'npwp_mismatch');
    }
  }

  if (Object.keys(changes).length === 0) {
    return settingsView(c, await hasHeadOfficeTaxLocation(tx, companyId), now);
  }
  const row = await tx
    .updateTable('tenancy.companies')
    .set({ ...changes, version: c.version + 1, updated_at: sql`now()` })
    .where('id', '=', companyId)
    .where('version', '=', c.version)
    .returningAll()
    .executeTakeFirstOrThrow();
  const keys = Object.keys(changes) as (keyof Company)[];
  await audit(
    tx,
    caller,
    companyAuditPolicy,
    'tenancy.company.settings_updated',
    companyId,
    companyId,
    pick(c, keys),
    pick(row, keys),
  );
  return settingsView(row, await hasHeadOfficeTaxLocation(tx, companyId), now);
}

// ---- Numbering (SD-04) ---------------------------------------------------------------------

export async function readNumbering(tx: Tx, authz: Authorizer, companyId: string) {
  if (!authz.covers({ companyId })) return null;
  const s = await tx
    .selectFrom('tenancy.numbering_settings')
    .selectAll()
    .where('company_id', '=', companyId)
    .executeTakeFirst();
  if (!s) return null;
  return numberingView(tx, s);
}

async function numberingView(
  tx: Tx,
  s: { company_id: string; branch_segment: boolean; version: number; updated_at: Date },
) {
  const rows = await tx
    .selectFrom('tenancy.document_prefixes')
    .select(['document_type', 'prefix'])
    .where('company_id', '=', s.company_id)
    .execute();
  const prefixes = Object.fromEntries(
    DOCUMENT_TYPE_CODES.map((t) => [t, rows.find((r) => r.document_type === t)?.prefix ?? null]),
  ) as Record<DocumentType, string | null>;
  return {
    companyId: s.company_id,
    branchSegment: s.branch_segment,
    prefixes,
    version: s.version,
    updatedAt: iso(s.updated_at),
  };
}

export async function updateNumbering(
  tx: Tx,
  caller: Caller,
  companyId: string,
  input: {
    version: number;
    branchSegment?: boolean;
    prefixes?: Partial<Record<DocumentType, string>>;
  },
) {
  const s = await tx
    .selectFrom('tenancy.numbering_settings')
    .selectAll()
    .where('company_id', '=', companyId)
    .forUpdate()
    .executeTakeFirst();
  if (!s) throw new TargetNotFound('company', companyId);
  authorize(caller, 'company', companyId, { companyId }, 'tenant.numbering.manage');
  checkVersion(s, input.version);

  const current = await numberingView(tx, s);
  const prefixChanges = Object.entries(input.prefixes ?? {}).filter(
    ([t, p]) => current.prefixes[t as DocumentType] !== p,
  ) as [DocumentType, string][];
  // Two document types with one prefix would produce identical numbers.
  const final = { ...current.prefixes, ...Object.fromEntries(prefixChanges) };
  const values = Object.values(final).filter((p): p is string => p !== null);
  if (new Set(values).size !== values.length) {
    const dup = prefixChanges.find(([t, p]) =>
      Object.entries(final).some(([o, q]) => o !== t && q === p),
    );
    throw fail('VALIDATION_FAILED', `prefixes.${dup?.[0] ?? ''}`, 'duplicate');
  }
  const segmentChanged =
    input.branchSegment !== undefined && input.branchSegment !== s.branch_segment;
  if (!segmentChanged && prefixChanges.length === 0) return current;

  for (const [t, p] of prefixChanges) {
    await tx
      .updateTable('tenancy.document_prefixes')
      .set({ prefix: p, updated_at: sql`now()` })
      .where('company_id', '=', companyId)
      .where('document_type', '=', t)
      .execute();
  }
  const row = await tx
    .updateTable('tenancy.numbering_settings')
    .set({
      ...(segmentChanged ? { branch_segment: input.branchSegment } : {}),
      version: s.version + 1,
      updated_at: sql`now()`,
    })
    .where('company_id', '=', companyId)
    .where('version', '=', s.version)
    .returningAll()
    .executeTakeFirstOrThrow();

  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  if (segmentChanged) {
    before.branch_segment = s.branch_segment;
    after.branch_segment = input.branchSegment;
  }
  for (const [t, p] of prefixChanges) {
    before[`prefix_${t.toLowerCase()}`] = current.prefixes[t];
    after[`prefix_${t.toLowerCase()}`] = p;
  }
  await audit(
    tx,
    caller,
    numberingAuditPolicy,
    'tenancy.numbering_settings.updated',
    companyId,
    companyId,
    before,
    after,
  );
  return numberingView(tx, row);
}

// ---- Parents and links ------------------------------------------------------------------------

async function activeCompanyFor(tx: Tx, caller: Caller, companyId: string) {
  if (!(await getCompany(tx, companyId))) throw new TargetNotFound('company', companyId);
  authorize(caller, 'company', companyId, { companyId });
  const c = await lockCompany(tx, companyId, 'share');
  if (c.status !== 'ACTIVE') throw fail('INACTIVE_MASTER_RECORD', 'companyId', 'parent_inactive');
  return c;
}

/** A branch's Tax Business Location: same company (PRD §4.2a), active. */
async function checkTaxLocationLink(tx: Tx, companyId: string, id: string | null | undefined) {
  if (id === undefined || id === null) return;
  const l = await getTaxLocation(tx, id);
  if (!l) throw fail('VALIDATION_FAILED', 'taxLocationId', 'invalid_value');
  if (l.company_id !== companyId)
    throw fail('CROSS_COMPANY_REFERENCE', 'taxLocationId', 'invalid_value');
  if (l.status !== 'ACTIVE')
    throw fail('INACTIVE_MASTER_RECORD', 'taxLocationId', 'parent_inactive');
}

// ---- Branches -------------------------------------------------------------------------------

export interface BranchInput {
  companyId: string;
  code: string;
  name: string;
  address?: string | null;
  timezoneOverride?: SupportedTimezone | null;
  taxLocationId?: string | null;
}

export async function createBranchCommand(tx: Tx, caller: Caller, input: BranchInput) {
  const c = await activeCompanyFor(tx, caller, input.companyId);
  await checkTaxLocationLink(tx, c.id, input.taxLocationId);
  const id = await createBranch(tx, caller.actor, caller.ctx, c.id, input);
  return branchView((await getBranch(tx, id))!, c.timezone);
}

export async function updateBranch(
  tx: Tx,
  caller: Caller,
  id: string,
  input: UnitFields & {
    version: number;
    timezoneOverride?: SupportedTimezone | null;
    taxLocationId?: string | null;
  },
) {
  const found = await getBranch(tx, id);
  if (!found) throw new TargetNotFound('branch', id);
  authorize(caller, 'branch', id, { companyId: found.company_id, branchId: id });
  // The tax location link depends on the location's state: company lock first.
  if (input.taxLocationId !== undefined) await lockCompany(tx, found.company_id, 'share');
  const b = (await getBranch(tx, id, true))!;
  checkVersion(b, input.version);
  const changes = diff(b, {
    code: input.code,
    name: input.name,
    address: input.address,
    timezone_override: input.timezoneOverride,
    tax_location_id: input.taxLocationId,
  });
  if (changes.tax_location_id !== undefined) {
    await checkTaxLocationLink(tx, b.company_id, changes.tax_location_id);
  }
  const tz = await companyTimezone(tx, b.company_id);
  if (Object.keys(changes).length === 0) return branchView(b, tz);
  const row = await tx
    .updateTable('tenancy.branches')
    .set({ ...changes, version: b.version + 1, updated_at: sql`now()` })
    .where('id', '=', id)
    .where('version', '=', b.version)
    .returningAll()
    .executeTakeFirstOrThrow();
  const keys = Object.keys(changes) as (keyof Branch)[];
  await audit(
    tx,
    caller,
    branchAuditPolicy,
    'tenancy.branch.updated',
    id,
    b.company_id,
    pick(b, keys),
    pick(row, keys),
  );
  return branchView(row, tz);
}

// ---- Business units ------------------------------------------------------------------------

export async function createBusinessUnitCommand(
  tx: Tx,
  caller: Caller,
  input: { companyId: string; code: string; name: string; address?: string | null },
) {
  const c = await activeCompanyFor(tx, caller, input.companyId);
  const id = await createBusinessUnit(tx, caller.actor, caller.ctx, c.id, input);
  return businessUnitView((await getBusinessUnit(tx, id))!);
}

export async function updateBusinessUnit(
  tx: Tx,
  caller: Caller,
  id: string,
  input: UnitFields & { version: number },
) {
  const u = await getBusinessUnit(tx, id, true);
  if (!u) throw new TargetNotFound('business_unit', id);
  authorize(caller, 'business_unit', id, { companyId: u.company_id });
  checkVersion(u, input.version);
  const changes = diff(u, { code: input.code, name: input.name, address: input.address });
  if (Object.keys(changes).length === 0) return businessUnitView(u);
  const row = await tx
    .updateTable('tenancy.business_units')
    .set({ ...changes, version: u.version + 1, updated_at: sql`now()` })
    .where('id', '=', id)
    .where('version', '=', u.version)
    .returningAll()
    .executeTakeFirstOrThrow();
  const keys = Object.keys(changes) as (keyof BusinessUnit)[];
  await audit(
    tx,
    caller,
    businessUnitAuditPolicy,
    'tenancy.business_unit.updated',
    id,
    u.company_id,
    pick(u, keys),
    pick(row, keys),
  );
  return businessUnitView(row);
}

// ---- Warehouses ---------------------------------------------------------------------------

export async function createWarehouseCommand(
  tx: Tx,
  caller: Caller,
  input: {
    branchId: string;
    code: string;
    name: string;
    address?: string | null;
    sellable?: boolean;
  },
) {
  const found = await getBranch(tx, input.branchId);
  if (!found) throw new TargetNotFound('branch', input.branchId);
  authorize(caller, 'branch', found.id, { companyId: found.company_id, branchId: found.id });
  // Branch status changes hold the company lock FOR UPDATE, so the branch stays active.
  await lockCompany(tx, found.company_id, 'share');
  const b = (await getBranch(tx, found.id))!;
  if (b.status !== 'ACTIVE') throw fail('INACTIVE_MASTER_RECORD', 'branchId', 'parent_inactive');
  const id = await createWarehouse(tx, caller.actor, caller.ctx, b.id, input);
  return warehouseView((await getWarehouse(tx, id))!);
}

export async function updateWarehouse(
  tx: Tx,
  caller: Caller,
  id: string,
  input: UnitFields & { version: number; sellable?: boolean },
) {
  const w = await getWarehouse(tx, id, true);
  if (!w) throw new TargetNotFound('warehouse', id);
  authorize(caller, 'warehouse', id, {
    companyId: w.company_id,
    branchId: w.branch_id,
    warehouseId: id,
  });
  checkVersion(w, input.version);
  const changes = diff(w, {
    code: input.code,
    name: input.name,
    address: input.address,
    sellable: input.sellable,
  });
  if (Object.keys(changes).length === 0) return warehouseView(w);
  const row = await tx
    .updateTable('tenancy.warehouses')
    .set({ ...changes, version: w.version + 1, updated_at: sql`now()` })
    .where('id', '=', id)
    .where('version', '=', w.version)
    .returningAll()
    .executeTakeFirstOrThrow();
  const keys = Object.keys(changes) as (keyof Warehouse)[];
  await audit(
    tx,
    caller,
    warehouseAuditPolicy,
    'tenancy.warehouse.updated',
    id,
    w.company_id,
    pick(w, keys),
    pick(row, keys),
  );
  return warehouseView(row);
}

// ---- Tax Business Locations (PRD §4.2a; FR-L10N-07) ---------------------------------------

function nitkuFor(company: Company, raw: string): string {
  const v = identifier('nitku', 'nitku', raw);
  if (v === null || v === undefined) throw fail('VALIDATION_FAILED', 'nitku', 'required');
  if (company.npwp === null) throw fail('VALIDATION_FAILED', 'nitku', 'npwp_required');
  if (!nitkuMatchesNpwp(v, company.npwp))
    throw fail('NPWP_NITKU_MISMATCH', 'nitku', 'npwp_mismatch');
  return v;
}

export async function createTaxLocation(
  tx: Tx,
  caller: Caller,
  input: {
    companyId: string;
    code: string;
    name: string;
    nitku: string;
    address?: string | null;
    isHeadOffice?: boolean;
  },
) {
  const c = await activeCompanyFor(tx, caller, input.companyId);
  const nitku = nitkuFor(c, input.nitku);
  if (input.isHeadOffice && (await hasHeadOfficeTaxLocation(tx, c.id))) {
    throw fail('VALIDATION_FAILED', 'isHeadOffice', 'duplicate');
  }
  const row = await tx
    .insertInto('tenancy.tax_business_locations')
    .values({
      company_id: c.id,
      code: input.code,
      name: input.name,
      nitku,
      address: input.address ?? null,
      is_head_office: input.isHeadOffice ?? false,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await audit(
    tx,
    caller,
    taxLocationAuditPolicy,
    'tenancy.tax_business_location.created',
    row.id,
    c.id,
    undefined,
    {
      code: row.code,
      name: row.name,
      nitku: row.nitku,
      status: row.status,
      address: row.address,
      company_id: row.company_id,
      is_head_office: row.is_head_office,
    },
  );
  return taxLocationView(row);
}

export async function updateTaxLocation(
  tx: Tx,
  caller: Caller,
  id: string,
  input: UnitFields & { version: number; nitku?: string },
) {
  const found = await getTaxLocation(tx, id);
  if (!found) throw new TargetNotFound('tax_location', id);
  authorize(caller, 'tax_location', id, { companyId: found.company_id });
  // The NITKU must match the NPWP, which a settings update changes under FOR UPDATE.
  const c = await lockCompany(tx, found.company_id, 'share');
  const l = (await getTaxLocation(tx, id, true))!;
  checkVersion(l, input.version);
  const changes = diff(l, {
    code: input.code,
    name: input.name,
    address: input.address,
    nitku: input.nitku === undefined ? undefined : nitkuFor(c, input.nitku),
  });
  if (Object.keys(changes).length === 0) return taxLocationView(l);
  const row = await tx
    .updateTable('tenancy.tax_business_locations')
    .set({ ...changes, version: l.version + 1, updated_at: sql`now()` })
    .where('id', '=', id)
    .where('version', '=', l.version)
    .returningAll()
    .executeTakeFirstOrThrow();
  const keys = Object.keys(changes) as (keyof TaxLocation)[];
  await audit(
    tx,
    caller,
    taxLocationAuditPolicy,
    'tenancy.tax_business_location.updated',
    id,
    l.company_id,
    pick(l, keys),
    pick(row, keys),
  );
  return taxLocationView(row);
}

// ---- Deactivation and reactivation (FR-ORG-02) --------------------------------------------

const blocked = (field: string, code: string) => fail('DEACTIVATION_BLOCKED', field, code);

async function countActive(
  tx: Tx,
  table:
    | 'tenancy.branches'
    | 'tenancy.business_units'
    | 'tenancy.warehouses'
    | 'tenancy.tax_business_locations',
  column: 'company_id' | 'branch_id' | 'tax_location_id',
  value: string,
): Promise<number> {
  const r = await tx
    .selectFrom(table)
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where(sql.ref(column), '=', value)
    .where('status', '=', 'ACTIVE')
    .executeTakeFirstOrThrow();
  return Number(r.n);
}

const TABLE = {
  company: 'tenancy.companies',
  branch: 'tenancy.branches',
  business_unit: 'tenancy.business_units',
  warehouse: 'tenancy.warehouses',
  tax_location: 'tenancy.tax_business_locations',
} as const;

const POLICY: Record<UnitKind, AuditPolicy> = {
  company: companyAuditPolicy,
  branch: branchAuditPolicy,
  business_unit: businessUnitAuditPolicy,
  warehouse: warehouseAuditPolicy,
  tax_location: taxLocationAuditPolicy,
};

const ACTION_ENTITY: Record<UnitKind, string> = {
  company: 'tenancy.company',
  branch: 'tenancy.branch',
  business_unit: 'tenancy.business_unit',
  warehouse: 'tenancy.warehouse',
  tax_location: 'tenancy.tax_business_location',
};

interface StatusRow {
  id: string;
  status: OrgUnitStatus;
  version: number;
  company_id: string;
}

async function setStatus(
  tx: Tx,
  caller: Caller,
  kind: UnitKind,
  row: StatusRow,
  status: OrgUnitStatus,
  reason?: string,
) {
  const r = await tx
    .updateTable(TABLE[kind])
    .set({ status, version: row.version + 1, updated_at: sql`now()` })
    .where('id', '=', row.id)
    .where('version', '=', row.version)
    .executeTakeFirstOrThrow();
  // The row is locked and its version checked; a miss here means a rule above is wrong.
  if (r.numUpdatedRows !== 1n) throw new AppError('STALE_VERSION');
  const verb = status === 'ACTIVE' ? 'reactivated' : 'deactivated';
  await audit(
    tx,
    caller,
    POLICY[kind],
    `${ACTION_ENTITY[kind]}.${verb}`,
    row.id,
    row.company_id,
    { status: row.status },
    { status },
    reason ? { reason } : undefined,
  );
}

/**
 * Loads, scopes and authorizes the target of a status command, with the company row locked
 * FOR UPDATE first (see lockCompany), then the unit. Returns the unit, its company and whether
 * its parent is active.
 */
async function statusTarget(tx: Tx, caller: Caller, kind: UnitKind, id: string) {
  const found = await (
    {
      company: getCompany,
      branch: getBranch,
      business_unit: getBusinessUnit,
      warehouse: getWarehouse,
      tax_location: getTaxLocation,
    } as const
  )[kind](tx, id);
  if (!found) throw new TargetNotFound(kind, id);
  const companyId = 'company_id' in found ? found.company_id : found.id;
  const target: ScopeTarget =
    kind === 'warehouse'
      ? {
          companyId,
          branchId: (found as Warehouse).branch_id,
          warehouseId: id,
        }
      : kind === 'branch'
        ? { companyId, branchId: id }
        : { companyId };
  authorize(caller, kind, id, target);
  const company = await lockCompany(tx, companyId, 'update');
  switch (kind) {
    case 'company':
      return { row: { ...company, company_id: company.id }, company, parentActive: true };
    case 'branch':
      return {
        row: (await getBranch(tx, id, true))!,
        company,
        parentActive: company.status === 'ACTIVE',
      };
    case 'business_unit':
      return {
        row: (await getBusinessUnit(tx, id, true))!,
        company,
        parentActive: company.status === 'ACTIVE',
      };
    case 'tax_location':
      return {
        row: (await getTaxLocation(tx, id, true))!,
        company,
        parentActive: company.status === 'ACTIVE',
      };
    case 'warehouse': {
      const w = (await getWarehouse(tx, id, true))!;
      const b = (await getBranch(tx, w.branch_id))!;
      return { row: w, company, parentActive: b.status === 'ACTIVE' };
    }
  }
}

export async function deactivate(
  tx: Tx,
  caller: Caller,
  kind: UnitKind,
  id: string,
  version: number,
) {
  const { row, company } = await statusTarget(tx, caller, kind, id);
  checkVersion(row, version);
  if (row.status !== 'ACTIVE') throw new AppError('INVALID_STATUS_TRANSITION');

  if (kind === 'branch') {
    if ((await countActive(tx, 'tenancy.warehouses', 'branch_id', id)) > 0) {
      throw blocked('warehouses', 'active_children');
    }
    if ((await countActive(tx, 'tenancy.branches', 'company_id', row.company_id)) <= 1) {
      throw blocked('branches', 'last_active_branch'); // b-1
    }
  }
  if (kind === 'tax_location') {
    const l = row as TaxLocation;
    if ((await countActive(tx, 'tenancy.branches', 'tax_location_id', id)) > 0) {
      throw blocked('branches', 'in_use');
    }
    if (l.is_head_office && company.npwp !== null)
      throw blocked('isHeadOffice', 'head_office_tax_location');
  }
  if (kind === 'company') {
    // Children first; the company's last active branch goes with it (a company keeps ≥ 1
    // active branch while it is active, so the last one cannot be deactivated on its own).
    for (const [table, field] of [
      ['tenancy.warehouses', 'warehouses'],
      ['tenancy.business_units', 'businessUnits'],
    ] as const) {
      if ((await countActive(tx, table, 'company_id', id)) > 0)
        throw blocked(field, 'active_children');
    }
    // The head-office tax location cannot be deactivated on its own while the company has an
    // NPWP, so it goes with the company (09 DB-25); other locations must be deactivated first.
    const locations = await tx
      .selectFrom('tenancy.tax_business_locations')
      .selectAll()
      .where('company_id', '=', id)
      .where('status', '=', 'ACTIVE')
      .forUpdate()
      .execute();
    const cascaded = locations.filter((l) => l.is_head_office && company.npwp !== null);
    if (locations.length > cascaded.length) throw blocked('taxLocations', 'active_children');
    const branches = await tx
      .selectFrom('tenancy.branches')
      .selectAll()
      .where('company_id', '=', id)
      .where('status', '=', 'ACTIVE')
      .forUpdate()
      .execute();
    if (branches.length > 1) throw blocked('branches', 'active_children');
    for (const b of branches)
      await setStatus(tx, caller, 'branch', b, 'INACTIVE', 'company_deactivated');
    for (const l of cascaded)
      await setStatus(tx, caller, 'tax_location', l, 'INACTIVE', 'company_deactivated');
  }
  await setStatus(tx, caller, kind, row, 'INACTIVE');
  return (await readUnit(tx, caller.authz, kind, id))!;
}

export async function reactivate(
  tx: Tx,
  caller: Caller,
  kind: UnitKind,
  id: string,
  version: number,
) {
  const { row, company, parentActive } = await statusTarget(tx, caller, kind, id);
  checkVersion(row, version);
  if (row.status !== 'INACTIVE') throw new AppError('INVALID_STATUS_TRANSITION');
  if (!parentActive) {
    throw fail(
      'INACTIVE_MASTER_RECORD',
      kind === 'warehouse' ? 'branchId' : 'companyId',
      'parent_inactive',
    );
  }
  await setStatus(tx, caller, kind, row, 'ACTIVE');
  if (kind === 'company' && (await countActive(tx, 'tenancy.branches', 'company_id', id)) === 0) {
    // An active company has at least one active branch: its Head Office returns with it.
    const ho = await tx
      .selectFrom('tenancy.branches')
      .selectAll()
      .where('company_id', '=', id)
      .where('is_head_office', '=', true)
      .forUpdate()
      .executeTakeFirstOrThrow();
    await setStatus(tx, caller, 'branch', ho, 'ACTIVE', 'company_reactivated');
  }
  if (kind === 'company' && company.npwp !== null) {
    const location = await tx
      .selectFrom('tenancy.tax_business_locations')
      .selectAll()
      .where('company_id', '=', id)
      .where('is_head_office', '=', true)
      .where('status', '=', 'INACTIVE')
      .forUpdate()
      .executeTakeFirst();
    if (location) {
      await setStatus(tx, caller, 'tax_location', location, 'ACTIVE', 'company_reactivated');
    }
  }
  return (await readUnit(tx, caller.authz, kind, id))!;
}

// ---- Lists (API-03 cursor pagination) ------------------------------------------------------

export interface ListQuery {
  limit: number;
  cursor?: string;
  status?: OrgUnitStatus;
  companyId?: string;
  branchId?: string;
}

const CURSOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Opaque cursor: base64url of `[code, id]` of the last item (order: code, then id). */
export function encodeCursor(code: string, id: string): string {
  return Buffer.from(JSON.stringify([code, id])).toString('base64url');
}

export function decodeCursor(cursor: string): [string, string] {
  try {
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (
      Array.isArray(v) &&
      v.length === 2 &&
      typeof v[0] === 'string' &&
      typeof v[1] === 'string' &&
      CURSOR_ID.test(v[1])
    ) {
      return [v[0], v[1]];
    }
  } catch {
    // fall through
  }
  throw fail('REQUEST_ERROR', 'cursor', 'invalid_format');
}

type ListTable =
  | 'tenancy.companies'
  | 'tenancy.branches'
  | 'tenancy.business_units'
  | 'tenancy.warehouses'
  | 'tenancy.tax_business_locations';

/**
 * Visibility predicates per list (API-01): a unit is listed when an assignment covers it.
 * Ancestors shown as references in the tree are not listed.
 */
function visible(kind: UnitKind, authz: Authorizer) {
  const v = authz.visibility();
  return (eb: ExpressionBuilder<Database, ListTable>): Expression<SqlBool> => {
    if (v.tenantWide) return sql<SqlBool>`true`;
    const ors: Expression<SqlBool>[] = [];
    const col = (c: string) => sql.ref(c);
    if (kind === 'company') {
      if (v.companyIds.length) ors.push(eb(col('id'), 'in', v.companyIds));
    } else {
      if (v.companyIds.length) ors.push(eb(col('company_id'), 'in', v.companyIds));
      if (kind === 'branch' && v.branchIds.length) ors.push(eb(col('id'), 'in', v.branchIds));
      if (kind === 'warehouse') {
        if (v.branchIds.length) ors.push(eb(col('branch_id'), 'in', v.branchIds));
        if (v.warehouseIds.length) ors.push(eb(col('id'), 'in', v.warehouseIds));
      }
    }
    return ors.length ? eb.or(ors) : sql<SqlBool>`false`;
  };
}

export async function listUnits(tx: Tx, authz: Authorizer, kind: UnitKind, q: ListQuery) {
  const table = TABLE[kind];
  let query = tx
    .selectFrom(table)
    .selectAll()
    .where(visible(kind, authz))
    .orderBy('code')
    .orderBy('id')
    .limit(q.limit + 1);
  if (q.status) query = query.where('status', '=', q.status);
  if (q.companyId && kind !== 'company')
    query = query.where(sql.ref('company_id'), '=', q.companyId);
  if (q.branchId && kind === 'warehouse')
    query = query.where(sql.ref('branch_id'), '=', q.branchId);
  if (q.cursor) {
    const [code, id] = decodeCursor(q.cursor);
    query = query.where(sql<SqlBool>`(code, id) > (${code}, ${id}::uuid)`);
  }
  const rows = (await query.execute()) as unknown as Record<string, unknown>[];
  const page = rows.slice(0, q.limit);
  const last = page.at(-1) as { code: string; id: string } | undefined;
  const nextCursor = rows.length > q.limit && last ? encodeCursor(last.code, last.id) : null;

  let items: unknown[];
  switch (kind) {
    case 'company':
      items = (page as Company[]).map(companyView);
      break;
    case 'branch': {
      const zones = new Map<string, SupportedTimezone>();
      items = [];
      for (const b of page as Branch[]) {
        if (!zones.has(b.company_id))
          zones.set(b.company_id, await companyTimezone(tx, b.company_id));
        items.push(branchView(b, zones.get(b.company_id)!));
      }
      break;
    }
    case 'business_unit':
      items = (page as BusinessUnit[]).map(businessUnitView);
      break;
    case 'warehouse':
      items = (page as Warehouse[]).map(warehouseView);
      break;
    case 'tax_location':
      items = (page as TaxLocation[]).map(taxLocationView);
      break;
  }
  return { items, nextCursor };
}
