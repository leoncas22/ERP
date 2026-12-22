import type { Transaction } from 'kysely';
import {
  branchAuditPolicy,
  businessUnitAuditPolicy,
  companyAuditPolicy,
  numberingAuditPolicy,
  warehouseAuditPolicy,
} from '../audit/catalog.js';
import { recordAudit, type AuditRequestContext } from '../audit/writer.js';
import type { Database, OrgUnitStatus, SupportedTimezone } from '../db/schema.js';
import type { Actor } from '../kernel/identity.js';
import type { Authorizer } from '../iam/authorization.js';
import { DOCUMENT_TYPES } from './settings.js';

/**
 * Organization units (FR-ORG-02/07, DC-05; 09 §5.10; 10 §3.3).
 *
 * P0.5a creates units only through this service (development seed and tests); the management
 * commands arrive in P0.5b. Every function takes the caller's tenant transaction: the tenant
 * comes from its context, never from input, and RLS limits every read to that tenant.
 */

type Tx = Transaction<Database>;

export const HEAD_OFFICE = { code: 'HO', name: 'Head Office' } as const;

export interface UnitInput {
  code: string;
  name: string;
  address?: string | null;
}

/** Creates a company and its Head Office branch in the same transaction (FR-ORG-07). */
export async function createCompany(
  tx: Tx,
  actor: Actor,
  ctx: AuditRequestContext,
  input: UnitInput,
): Promise<{ companyId: string; headOfficeBranchId: string }> {
  const company = await tx
    .insertInto('tenancy.companies')
    .values({ code: input.code, name: input.name, address: input.address ?? null })
    .returning(['id', 'code', 'name', 'status', 'address'])
    .executeTakeFirstOrThrow();
  await recordAudit(tx, companyAuditPolicy, actor, ctx, {
    action: 'tenancy.company.created',
    targetId: company.id,
    companyId: company.id,
    after: {
      code: company.code,
      name: company.name,
      status: company.status,
      address: company.address,
    },
  });
  const ho = await createBranch(tx, actor, ctx, company.id, { ...HEAD_OFFICE }, true);
  await createNumberingDefaults(tx, actor, ctx, company.id);
  return { companyId: company.id, headOfficeBranchId: ho };
}

/** Numbering settings with the SD-04 default prefixes, created with every company. */
async function createNumberingDefaults(
  tx: Tx,
  actor: Actor,
  ctx: AuditRequestContext,
  companyId: string,
): Promise<void> {
  await tx.insertInto('tenancy.numbering_settings').values({ company_id: companyId }).execute();
  await tx
    .insertInto('tenancy.document_prefixes')
    .values(
      DOCUMENT_TYPES.map(([t, prefix]) => ({ company_id: companyId, document_type: t, prefix })),
    )
    .execute();
  await recordAudit(tx, numberingAuditPolicy, actor, ctx, {
    action: 'tenancy.numbering_settings.created',
    targetId: companyId,
    companyId,
    after: {
      branch_segment: false,
      ...Object.fromEntries(DOCUMENT_TYPES.map(([t, p]) => [`prefix_${t.toLowerCase()}`, p])),
    },
  });
}

export async function createBranch(
  tx: Tx,
  actor: Actor,
  ctx: AuditRequestContext,
  companyId: string,
  input: UnitInput & {
    timezoneOverride?: SupportedTimezone | null;
    taxLocationId?: string | null;
  },
  isHeadOffice = false,
): Promise<string> {
  const b = await tx
    .insertInto('tenancy.branches')
    .values({
      company_id: companyId,
      code: input.code,
      name: input.name,
      address: input.address ?? null,
      is_head_office: isHeadOffice,
      timezone_override: input.timezoneOverride ?? null,
      tax_location_id: input.taxLocationId ?? null,
    })
    .returning([
      'id',
      'code',
      'name',
      'status',
      'address',
      'is_head_office',
      'timezone_override',
      'tax_location_id',
    ])
    .executeTakeFirstOrThrow();
  await recordAudit(tx, branchAuditPolicy, actor, ctx, {
    action: 'tenancy.branch.created',
    targetId: b.id,
    companyId,
    after: {
      code: b.code,
      name: b.name,
      status: b.status,
      address: b.address,
      company_id: companyId,
      is_head_office: b.is_head_office,
      timezone_override: b.timezone_override,
      tax_location_id: b.tax_location_id,
    },
  });
  return b.id;
}

export async function createBusinessUnit(
  tx: Tx,
  actor: Actor,
  ctx: AuditRequestContext,
  companyId: string,
  input: UnitInput,
): Promise<string> {
  const u = await tx
    .insertInto('tenancy.business_units')
    .values({
      company_id: companyId,
      code: input.code,
      name: input.name,
      address: input.address ?? null,
    })
    .returning(['id', 'code', 'name', 'status', 'address'])
    .executeTakeFirstOrThrow();
  await recordAudit(tx, businessUnitAuditPolicy, actor, ctx, {
    action: 'tenancy.business_unit.created',
    targetId: u.id,
    companyId,
    after: {
      code: u.code,
      name: u.name,
      status: u.status,
      address: u.address,
      company_id: companyId,
    },
  });
  return u.id;
}

/** The branch's company is read from the branch, so a warehouse cannot cross companies. */
export async function createWarehouse(
  tx: Tx,
  actor: Actor,
  ctx: AuditRequestContext,
  branchId: string,
  input: UnitInput & { sellable?: boolean },
): Promise<string> {
  const branch = await tx
    .selectFrom('tenancy.branches')
    .select(['company_id'])
    .where('id', '=', branchId)
    .executeTakeFirstOrThrow();
  const w = await tx
    .insertInto('tenancy.warehouses')
    .values({
      company_id: branch.company_id,
      branch_id: branchId,
      code: input.code,
      name: input.name,
      address: input.address ?? null,
      sellable: input.sellable ?? true,
    })
    .returning(['id', 'code', 'name', 'status', 'address', 'sellable'])
    .executeTakeFirstOrThrow();
  await recordAudit(tx, warehouseAuditPolicy, actor, ctx, {
    action: 'tenancy.warehouse.created',
    targetId: w.id,
    companyId: branch.company_id,
    after: {
      code: w.code,
      name: w.name,
      status: w.status,
      address: w.address,
      company_id: branch.company_id,
      branch_id: branchId,
      sellable: w.sellable,
    },
  });
  return w.id;
}

// ---- reads (10 §3.3) ---------------------------------------------------------------------

/** `scoped`: an assignment covers the unit. `reference`: shown only as an ancestor. */
export type UnitAccess = 'scoped' | 'reference';

interface UnitBase {
  id: string;
  code: string;
  name: string;
  status: OrgUnitStatus;
}

export interface WarehouseNode extends UnitBase {
  sellable: boolean;
  access: UnitAccess;
}
export interface BranchNode extends UnitBase {
  isHeadOffice: boolean;
  access: UnitAccess;
  warehouses: WarehouseNode[];
}
export interface CompanyNode extends UnitBase {
  access: UnitAccess;
  businessUnits: UnitBase[];
  branches: BranchNode[];
}

// Code-point order: codes are [A-Z0-9-], so the order is the same on every server locale.
const byCode = <T extends { code: string }>(a: T, b: T) =>
  a.code < b.code ? -1 : a.code > b.code ? 1 : 0;

/**
 * The visible organization tree (API-01): units covered by an assignment, plus their ancestors
 * as references. Business units are listed under companies the caller covers.
 */
export async function organizationTree(tx: Tx, authz: Authorizer): Promise<CompanyNode[]> {
  const [companies, branches, units, warehouses] = await Promise.all([
    tx.selectFrom('tenancy.companies').select(['id', 'code', 'name', 'status']).execute(),
    tx
      .selectFrom('tenancy.branches')
      .select(['id', 'code', 'name', 'status', 'company_id', 'is_head_office'])
      .execute(),
    tx
      .selectFrom('tenancy.business_units')
      .select(['id', 'code', 'name', 'status', 'company_id'])
      .execute(),
    tx
      .selectFrom('tenancy.warehouses')
      .select(['id', 'code', 'name', 'status', 'company_id', 'branch_id', 'sellable'])
      .execute(),
  ]);

  const out: CompanyNode[] = [];
  for (const c of companies) {
    const companyScoped = authz.covers({ companyId: c.id });
    const branchNodes: BranchNode[] = [];
    for (const b of branches.filter((x) => x.company_id === c.id)) {
      const branchScoped = authz.covers({ companyId: c.id, branchId: b.id });
      const whNodes: WarehouseNode[] = warehouses
        .filter((w) => w.branch_id === b.id)
        .filter((w) => authz.covers({ companyId: c.id, branchId: b.id, warehouseId: w.id }))
        .map((w) => ({
          id: w.id,
          code: w.code,
          name: w.name,
          status: w.status,
          sellable: w.sellable,
          access: 'scoped' as const,
        }))
        .sort(byCode);
      if (!branchScoped && whNodes.length === 0) continue;
      branchNodes.push({
        id: b.id,
        code: b.code,
        name: b.name,
        status: b.status,
        isHeadOffice: b.is_head_office,
        access: branchScoped ? 'scoped' : 'reference',
        warehouses: whNodes,
      });
    }
    if (!companyScoped && branchNodes.length === 0) continue;
    out.push({
      id: c.id,
      code: c.code,
      name: c.name,
      status: c.status,
      access: companyScoped ? 'scoped' : 'reference',
      businessUnits: companyScoped
        ? units
            .filter((u) => u.company_id === c.id)
            .map((u) => ({ id: u.id, code: u.code, name: u.name, status: u.status }))
            .sort(byCode)
        : [],
      branches: branchNodes.sort(byCode),
    });
  }
  return out.sort(byCode);
}

/** One company, or null when it does not exist in this tenant or is out of scope (AZ-05). */
export async function readCompany(tx: Tx, authz: Authorizer, id: string) {
  const c = await tx
    .selectFrom('tenancy.companies')
    .select(['id', 'code', 'name', 'status', 'address', 'created_at', 'updated_at'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!c || !authz.covers({ companyId: c.id })) return null;
  return {
    id: c.id,
    code: c.code,
    name: c.name,
    status: c.status,
    address: c.address,
    createdAt: c.created_at.toISOString(),
    updatedAt: c.updated_at.toISOString(),
  };
}

export async function readBranch(tx: Tx, authz: Authorizer, id: string) {
  const b = await tx
    .selectFrom('tenancy.branches')
    .select([
      'id',
      'company_id',
      'code',
      'name',
      'status',
      'is_head_office',
      'address',
      'created_at',
      'updated_at',
    ])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!b || !authz.covers({ companyId: b.company_id, branchId: b.id })) return null;
  return {
    id: b.id,
    companyId: b.company_id,
    code: b.code,
    name: b.name,
    status: b.status,
    isHeadOffice: b.is_head_office,
    address: b.address,
    createdAt: b.created_at.toISOString(),
    updatedAt: b.updated_at.toISOString(),
  };
}

export async function readWarehouse(tx: Tx, authz: Authorizer, id: string) {
  const w = await tx
    .selectFrom('tenancy.warehouses')
    .select([
      'id',
      'company_id',
      'branch_id',
      'code',
      'name',
      'status',
      'sellable',
      'address',
      'created_at',
      'updated_at',
    ])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!w || !authz.covers({ companyId: w.company_id, branchId: w.branch_id, warehouseId: w.id })) {
    return null;
  }
  return {
    id: w.id,
    companyId: w.company_id,
    branchId: w.branch_id,
    code: w.code,
    name: w.name,
    status: w.status,
    sellable: w.sellable,
    address: w.address,
    createdAt: w.created_at.toISOString(),
    updatedAt: w.updated_at.toISOString(),
  };
}
