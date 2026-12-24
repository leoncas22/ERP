/**
 * Shapes of the P0.5a read endpoints (10 §3.1, §3.3) and the small pure helpers the
 * Organization page needs. What a user may do is always decided by the API; the page only
 * shows what the API returned.
 */

export type ScopeLevel = 'T' | 'C' | 'B' | 'W';
export const ROLE_CODES = ['TO', 'TA', 'CM', 'PUR', 'WH', 'SAL', 'FIN', 'AUD', 'AUDX'] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

export interface Assignment {
  id: string;
  role: RoleCode;
  scope: { level: ScopeLevel; companyId?: string; branchId?: string; warehouseId?: string };
}

export interface MyPermissions {
  tenantId: string;
  assignments: Assignment[];
}

type Access = 'scoped' | 'reference';
interface Unit {
  id: string;
  code: string;
  name: string;
  status: 'ACTIVE' | 'INACTIVE';
}
export interface WarehouseNode extends Unit {
  sellable: boolean;
  access: Access;
}
export interface BranchNode extends Unit {
  isHeadOffice: boolean;
  access: Access;
  warehouses: WarehouseNode[];
}
export interface CompanyNode extends Unit {
  access: Access;
  businessUnits: Unit[];
  branches: BranchNode[];
}
export interface OrgUnits {
  companies: CompanyNode[];
}

/** "CODE · Name" of the unit an assignment points at, or null for a tenant-wide one. */
export function scopeUnit(a: Pick<Assignment, 'scope'>, tree: OrgUnits): string | null {
  const label = (u: Unit) => `${u.code} · ${u.name}`;
  const { scope } = a;
  if (scope.level === 'T') return null;
  for (const c of tree.companies) {
    if (scope.level === 'C' && c.id === scope.companyId) return label(c);
    for (const b of c.branches) {
      if (scope.level === 'B' && b.id === scope.branchId) return label(b);
      for (const w of b.warehouses) {
        if (scope.level === 'W' && w.id === scope.warehouseId) return label(w);
      }
    }
  }
  // An assignment always covers its own unit, so this only happens on a stale read.
  return '—';
}

/** Roles in catalog order, then by unit label, so the list reads the same on every load. */
export function sortAssignments(list: Assignment[], tree: OrgUnits): Assignment[] {
  const rank = (r: RoleCode) => ROLE_CODES.indexOf(r);
  return [...list].sort(
    (x, y) =>
      rank(x.role) - rank(y.role) ||
      (scopeUnit(x, tree) ?? '').localeCompare(scopeUnit(y, tree) ?? ''),
  );
}

/** Whether any unit is shown only as context (an ancestor of an assigned unit). */
export function hasReference(tree: OrgUnits): boolean {
  return tree.companies.some(
    (c) => c.access === 'reference' || c.branches.some((b) => b.access === 'reference'),
  );
}
