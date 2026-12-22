import type { Transaction } from 'kysely';
import type { Database } from '../db/schema.js';
import {
  grantOf,
  type GrantKind,
  PERMISSION_CODES,
  type PermissionCode,
  type ScopeLevel,
  TENANT_ROLES,
  type TenantRole,
} from './permissions.js';

/**
 * Policy engine (08 §12.4; 05 §1; AZ-01…AZ-05; ADR-003).
 *
 * Loaded per request inside the tenant transaction from the caller's role assignments; nothing
 * is cached across requests, so a role change applies on the next request (FR-IAM-03).
 * Access = permission ∩ scope: an assignment covers its unit and everything below it
 * (Tenant ⊃ Company ⊃ Branch ⊃ Warehouse). Business units are never a scope.
 */

export interface RoleAssignment {
  id: string;
  role: TenantRole;
  level: ScopeLevel;
  companyId: string | null;
  branchId: string | null;
  warehouseId: string | null;
}

/**
 * The organizational position of a target record. A tenant-level target has no ids; a
 * company record has `companyId`; a branch record adds `branchId`; a warehouse adds
 * `warehouseId`. The ids always come from the stored record, never from the request (AZ-05).
 */
export interface ScopeTarget {
  companyId?: string;
  branchId?: string;
  warehouseId?: string;
}

export interface ScopeSet {
  tenantWide: boolean;
  companyIds: string[];
  branchIds: string[];
  warehouseIds: string[];
}

export interface PermissionSummary extends ScopeSet {
  code: PermissionCode;
  approvalMatrixOnly: boolean;
}

/** Whether one assignment's scope covers a target (05 §1.2 inheritance). */
export function covers(a: RoleAssignment, t: ScopeTarget): boolean {
  switch (a.level) {
    case 'T':
      return true;
    case 'C':
      return t.companyId !== undefined && t.companyId === a.companyId;
    case 'B':
      return (
        t.companyId !== undefined &&
        t.companyId === a.companyId &&
        t.branchId !== undefined &&
        t.branchId === a.branchId
      );
    case 'W':
      return (
        t.companyId !== undefined &&
        t.companyId === a.companyId &&
        t.branchId !== undefined &&
        t.branchId === a.branchId &&
        t.warehouseId !== undefined &&
        t.warehouseId === a.warehouseId
      );
  }
}

function addScope(set: ScopeSet, a: RoleAssignment): void {
  if (set.tenantWide) return;
  if (a.level === 'T') {
    set.tenantWide = true;
    set.companyIds = [];
    set.branchIds = [];
    set.warehouseIds = [];
    return;
  }
  const push = (list: string[], id: string | null) => {
    if (id !== null && !list.includes(id)) list.push(id);
  };
  if (a.level === 'C') push(set.companyIds, a.companyId);
  if (a.level === 'B') push(set.branchIds, a.branchId);
  if (a.level === 'W') push(set.warehouseIds, a.warehouseId);
}

const emptyScope = (): ScopeSet => ({
  tenantWide: false,
  companyIds: [],
  branchIds: [],
  warehouseIds: [],
});

export class Authorizer {
  constructor(readonly assignments: readonly RoleAssignment[]) {}

  /**
   * Deny by default (AZ-01): true only when an assignment covering the target grants the
   * permission outright. Approval-matrix grants (A) are decided by the approval engine (P1.6)
   * and never satisfy this check.
   */
  holds(permission: PermissionCode, target: ScopeTarget = {}): boolean {
    return this.assignments.some(
      (a) => grantOf(a.role, permission) === 'grant' && covers(a, target),
    );
  }

  /** Whether any assignment covers the target, whatever its role (organization visibility). */
  covers(target: ScopeTarget): boolean {
    return this.assignments.some((a) => covers(a, target));
  }

  /**
   * Units the caller can see at all (API-01 visibility, any role), as query predicates for
   * scoped lists. Ancestors shown only as references are not included.
   */
  visibility(): ScopeSet {
    const set = emptyScope();
    for (const a of this.assignments) addScope(set, a);
    return set;
  }

  /** Units where the permission is held outright, as query predicates (08 §12.4 scopeFilter). */
  scopeFilter(permission: PermissionCode): ScopeSet {
    const set = emptyScope();
    for (const a of this.assignments) {
      if (grantOf(a.role, permission) === 'grant') addScope(set, a);
    }
    return set;
  }

  /** Effective permissions for the UI (a hint only; the server never trusts it back). */
  summary(): PermissionSummary[] {
    const out: PermissionSummary[] = [];
    for (const code of PERMISSION_CODES) {
      const set = emptyScope();
      const kinds = new Set<GrantKind>();
      for (const a of this.assignments) {
        const kind = grantOf(a.role, code);
        if (!kind) continue;
        kinds.add(kind);
        addScope(set, a);
      }
      if (kinds.size === 0) continue;
      out.push({ code, ...set, approvalMatrixOnly: !kinds.has('grant') });
    }
    return out.sort((x, y) => (x.code < y.code ? -1 : x.code > y.code ? 1 : 0)); // code-point order
  }

  /** IAM-06: TO or TA anywhere in this tenant. */
  get isTenantAdministrator(): boolean {
    return this.assignments.some((a) => a.role === 'TO' || a.role === 'TA');
  }
}

/**
 * The caller's assignments in the transaction's tenant. Must run inside withTenantTransaction:
 * RLS limits the rows to that tenant, and only an ACTIVE membership of the identity counts.
 */
export async function loadAuthorizer(
  tx: Transaction<Database>,
  identityId: string,
): Promise<Authorizer> {
  const rows = await tx
    .selectFrom('iam.role_assignments as r')
    .innerJoin('iam.memberships as m', (j) =>
      j.onRef('m.tenant_id', '=', 'r.tenant_id').onRef('m.id', '=', 'r.membership_id'),
    )
    .select([
      'r.id',
      'r.role_code',
      'r.scope_level',
      'r.company_id',
      'r.branch_id',
      'r.warehouse_id',
    ])
    .where('m.identity_id', '=', identityId)
    .where('m.status', '=', 'ACTIVE')
    .orderBy('r.created_at')
    .orderBy('r.id')
    .execute();
  // Stable, readable order for every consumer: catalog role order, then broadest scope first
  // (assignments made in one transaction share created_at, so the SQL order alone is random).
  const rank = (r: (typeof rows)[number]) =>
    TENANT_ROLES.indexOf(r.role_code) * 4 + 'TCBW'.indexOf(r.scope_level);
  rows.sort((a, b) => rank(a) - rank(b));
  return new Authorizer(
    rows.map((r) => ({
      id: r.id,
      role: r.role_code,
      level: r.scope_level,
      companyId: r.company_id,
      branchId: r.branch_id,
      warehouseId: r.warehouse_id,
    })),
  );
}
