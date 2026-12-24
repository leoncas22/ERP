/**
 * Role and permission catalog (05 §2–§4; FR-IAM-04; AZ-06; API-04).
 *
 * Roles are predefined and code-defined: there is no table and no command to create or edit a
 * role. The matrix below is a transcription of 05 §4, checked cell by cell against the
 * document by `permissions.test.ts`, so the two cannot drift apart.
 *
 * Row strings list the columns of 05 §4 in order: PSA TO TA CM PUR WH SAL FIN AUD SYS.
 *   G  granted (●, including footnoted grants whose extra rule is enforced by its feature)
 *   A  granted only where the approval matrix assigns a level to the role (enforced from P1.6)
 *   X  AUD column "AUDX": granted to the AUDX variant only
 *   .  not granted (deny by default, AZ-01)
 */

export const MATRIX_COLUMNS = [
  'PSA',
  'TO',
  'TA',
  'CM',
  'PUR',
  'WH',
  'SAL',
  'FIN',
  'AUD',
  'SYS',
] as const;
export type MatrixColumn = (typeof MATRIX_COLUMNS)[number];

/** Scope levels (05 §1.2). P is the platform, outside the tenant hierarchy. */
export type ScopeLevel = 'T' | 'C' | 'B' | 'W';
export type MinScope = ScopeLevel | 'P';

const ROWS = {
  // 4.1 Platform
  'platform.tenant.view': ['P', 'G.........'],
  'platform.tenant.provision': ['P', 'G.........'],
  'platform.tenant.configure': ['P', 'G.........'],
  'platform.tenant.suspend': ['P', 'G.........'],
  'platform.support_access.request': ['P', 'G.........'],
  'platform.mfa_reset.initiate': ['P', 'G.........'],
  'platform.mfa_reset.approve': ['P', 'G.........'],
  'platform.identity.email_change': ['P', 'G.........'],
  'platform.audit.view': ['P', 'G.........'],
  'platform.integrity.view': ['P', 'G.........'],
  // 4.2 Tenant administration and identity
  'tenant.settings.manage': ['T', '.GG.......'],
  'tenant.approval_matrix.manage': ['T', '.GG.......'],
  'tenant.org.manage': ['T', '.GG.......'],
  'warehouse.bin.manage': ['W', '.GGG......'],
  'tenant.numbering.manage': ['C', '.GG.......'],
  'tenant.user.invite': ['T', '.GG.......'],
  'tenant.user.role_assign': ['T', '.GG.......'],
  'tenant.user.disable': ['T', '.GG.......'],
  'tenant.owner.manage': ['T', '.G........'],
  'tenant.mfa.policy.manage': ['T', '.GG.......'],
  'tenant.mfa_reset.execute': ['T', '.GG.......'],
  'tenant.support_access.approve': ['T', '.G........'],
  'tenant.data_export': ['T', '.GG.......'],
  'restricted_data.reveal': ['C', '.GG....G..'],
  // 4.3 Master data
  'item.view': ['C', '.GGGGGGGG.'],
  'item.manage': ['T', '.GG.G.....'],
  'masterdata.import': ['T', '.GG.G.....'],
  'reference_data.manage': ['T', '.GG.......'],
  'tax.view': ['T', '.GGGG.GGG.'],
  'tax.manage': ['T', '.GG.......'],
  'tax.override': ['C', '.......G..'],
  'price_list.view': ['C', '.GGG..GGG.'],
  'price_list.manage': ['C', '.GGG......'],
  'supplier.view': ['C', '.GGGG..GG.'],
  'supplier.manage': ['T', '.GG.G.....'],
  'supplier.status.manage': ['C', '.GGG...G..'],
  'supplier.bank.manage': ['C', '.......G..'],
  'supplier.bank.confirm': ['C', '.G.G...G..'],
  'customer.view': ['C', '.GGG..GGG.'],
  'customer.manage': ['T', '.GG...G...'],
  'customer.credit_limit.manage': ['C', '.G.G...G..'],
  view_cost: ['C', '.GGG...GG.'],
  // 4.4 Inventory and warehouse
  'inventory.view': ['W', '.GGGGGGGG.'],
  'inventory.receipt.post': ['W', '.....G....'],
  'inventory.issue.create': ['W', '.....G....'],
  'inventory.issue.approve': ['W', '.A.A...A..'],
  'inventory.adjustment.create': ['W', '.....G....'],
  'inventory.adjustment.approve': ['W', '.A.A...A..'],
  'inventory.opening_stock.post': ['W', '.......G..'],
  'inventory.cost.enter': ['C', '...G...G..'],
  'inventory.opname.manage': ['W', '...G.G....'],
  'inventory.opname.count': ['W', '.....G....'],
  'inventory.opname.approve': ['W', '.A.A...A..'],
  'inventory.transfer.create': ['W', '.....G....'],
  'inventory.transfer.approve': ['W', '...A......'],
  'inventory.transfer.dispatch': ['W', '.....G....'],
  'inventory.transfer.receive': ['W', '.....G....'],
  'inventory.bin_move.post': ['W', '.....G....'],
  'inventory.reversal.post': ['W', '...G...G..'],
  'inventory.reorder.manage': ['W', '...GG.....'],
  'warehouse.pick.execute': ['W', '.....G....'],
  'warehouse.pack.execute': ['W', '.....G....'],
  'warehouse.shipment.post': ['W', '.....G....'],
  // 4.5 Purchasing
  'purchase_request.create': ['B', '...GGGG...'],
  'purchase_request.approve': ['B', '.A.A......'],
  'purchase_order.create': ['B', '....G.....'],
  'purchase_order.approve': ['B', '.A.A...A..'],
  'purchase_order.close': ['B', '...GG.....'],
  'purchase_return.create': ['B', '....G.....'],
  'purchase_return.approve': ['B', '...A......'],
  'purchase_return.ship': ['W', '.....G....'],
  // 4.6 Sales
  'sales_order.create': ['B', '......G...'],
  'sales_order.approve': ['B', '.A.A...A..'],
  'sales_order.backorder.allocate': ['B', '...G..G...'],
  'sales_return.create': ['B', '......G...'],
  'sales_return.approve': ['B', '...A......'],
  'sales_return.receive': ['W', '.....G....'],
  'sales_return.unreferenced': ['C', '...G......'],
  // 4.7 Finance
  'finance.view': ['C', '.GGG...GG.'],
  'supplier_invoice.create': ['C', '.......G..'],
  'supplier_invoice.override': ['C', '...A......'],
  'supplier_invoice.void': ['C', '.......G..'],
  'sales_invoice.create': ['C', '.......G..'],
  'sales_invoice.void': ['C', '.......G..'],
  'payment.create': ['C', '.......G..'],
  'payment.approve': ['C', '.A.A......'],
  'payment.post': ['C', '.......G..'],
  'payment.reverse': ['C', '.......G..'],
  'payment.duplicate_confirm': ['C', '...G...G..'],
  'credit_note.issue': ['C', '.......G..'],
  'debit_note.issue': ['C', '.......G..'],
  'note.approve': ['C', '.A.A......'],
  'refund.create': ['C', '.......G..'],
  'refund.approve': ['C', '.A.A......'],
  'write_off.create': ['C', '.......G..'],
  'write_off.approve': ['C', '...A......'],
  'period_lock.manage': ['C', '.G.....G..'],
  // 4.8 Reports, export, audit
  'report.inventory.view': ['W', '.GGGGGGGG.'],
  'report.purchasing.view': ['B', '.GGGG..GG.'],
  'report.sales.view': ['B', '.GGG..GGG.'],
  'report.finance.view': ['C', '.GGG...GG.'],
  'report.control.view': ['C', '.GGG...GG.'],
  'data.export': ['W', '.GGGG.GGX.'],
  'audit.view': ['W', '.GGG....G.'],
  'audit.export': ['C', '.GG.....X.'],
  'system.job.execute': ['P', '.........G'],
} as const satisfies Record<string, readonly [MinScope, string]>;

export type PermissionCode = keyof typeof ROWS;
export const PERMISSION_CODES = Object.keys(ROWS) as PermissionCode[];

/** Matrix cell markers, as transcribed (used by the conformance test). */
export function matrixRow(permission: PermissionCode): string {
  return ROWS[permission][1];
}

export function minScope(permission: PermissionCode): MinScope {
  return ROWS[permission][0];
}

export function isPermissionCode(value: string): value is PermissionCode {
  return Object.hasOwn(ROWS, value);
}

/** Roles a tenant membership can hold (05 §2). PSA and SYS belong to the platform. */
export const TENANT_ROLES = ['TO', 'TA', 'CM', 'PUR', 'WH', 'SAL', 'FIN', 'AUD', 'AUDX'] as const;
export type TenantRole = (typeof TENANT_ROLES)[number];

export function isTenantRole(value: string): value is TenantRole {
  return (TENANT_ROLES as readonly string[]).includes(value);
}

/** Assignable scopes per role (05 §2); mirrored by role_assignments_scope_allowed. */
export const ASSIGNABLE_SCOPES: Readonly<Record<TenantRole, readonly ScopeLevel[]>> = {
  TO: ['T'],
  TA: ['T'],
  CM: ['C', 'B'],
  PUR: ['C', 'B'],
  WH: ['B', 'W'],
  SAL: ['C', 'B'],
  FIN: ['C'],
  AUD: ['T', 'C', 'B', 'W'],
  AUDX: ['T', 'C', 'B', 'W'],
};

/** Tenant roles that make MFA mandatory (IAM-06). Platform operators always need it. */
export const MFA_REQUIRED_ROLES: readonly TenantRole[] = ['TO', 'TA'];

export type GrantKind = 'grant' | 'approval';

/**
 * How a role holds a permission, or null. AUDX is AUD plus `data.export` and `audit.export`
 * (05 §2, OI-05-1).
 */
export function grantOf(role: TenantRole, permission: PermissionCode): GrantKind | null {
  const column = role === 'AUDX' ? 'AUD' : role;
  const marker = ROWS[permission][1][MATRIX_COLUMNS.indexOf(column)];
  if (marker === 'G') return 'grant';
  if (marker === 'A') return 'approval';
  if (marker === 'X') return role === 'AUDX' ? 'grant' : null;
  return null;
}

/** Whether platform operators (PSA) hold a permission. They hold platform permissions only. */
export function operatorHolds(permission: PermissionCode): boolean {
  return ROWS[permission][1][MATRIX_COLUMNS.indexOf('PSA')] === 'G';
}

/** Every permission a role holds, in catalog order. */
export function rolePermissions(role: TenantRole): { code: PermissionCode; kind: GrantKind }[] {
  const out: { code: PermissionCode; kind: GrantKind }[] = [];
  for (const code of PERMISSION_CODES) {
    const kind = grantOf(role, code);
    if (kind) out.push({ code, kind });
  }
  return out;
}
