import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Authorizer, covers, type RoleAssignment } from '../src/iam/authorization.js';
import {
  ASSIGNABLE_SCOPES,
  grantOf,
  MATRIX_COLUMNS,
  matrixRow,
  minScope,
  PERMISSION_CODES,
  rolePermissions,
  TENANT_ROLES,
  type PermissionCode,
} from '../src/iam/permissions.js';
import { CATALOGS } from '../src/i18n/index.js';

/**
 * API-04: the code-defined catalog equals 05 cell by cell. The test reads the approved
 * document itself, so a change to either side without the other fails CI.
 */

const DOC = readFileSync(
  new URL('../../../docs/05-role-permission-matrix.md', import.meta.url),
  'utf8',
);

/** Text between "## <n>." and the next "## " heading. */
function section(n: number): string {
  const start = DOC.indexOf(`\n## ${n}. `);
  const end = DOC.indexOf('\n## ', start + 5);
  return DOC.slice(start, end);
}

const cells = (line: string) =>
  line
    .split('|')
    .slice(1, -1)
    .map((c) => c.trim());

/** 05 §4 rows: permission code → the ten cells PSA … SYS. */
function matrixFromDoc(): Map<string, string[]> {
  const rows = new Map<string, string[]>();
  let header: string[] | null = null;
  for (const line of section(4).split('\n')) {
    if (!line.startsWith('|')) continue;
    const c = cells(line);
    if (c[0] === 'Permission') {
      header = c.slice(1);
      expect(header).toEqual([...MATRIX_COLUMNS]);
      continue;
    }
    const code = /^`([^`]+)`$/.exec(c[0] ?? '')?.[1];
    if (!code || !header) continue; // separator rows and "Tenant business data (any)"
    rows.set(code, c.slice(1));
  }
  return rows;
}

/** Normalizes one document cell to the code's marker. */
function marker(cell: string): string {
  if (cell.startsWith('●')) return 'G'; // footnoted grants (● ¹ … ● ⁶) are grants
  if (cell === 'A') return 'A';
  if (cell === 'AUDX') return 'X';
  if (cell === '—' || cell === '') return '.';
  throw new Error(`unknown matrix cell ${JSON.stringify(cell)}`);
}

describe('05 role × permission matrix in code (API-04)', () => {
  const doc = matrixFromDoc();

  it('has exactly the permission codes of 05 §4', () => {
    expect([...doc.keys()].sort()).toEqual([...PERMISSION_CODES].sort());
  });

  it.each([...matrixFromDoc().keys()])('%s: every cell matches', (code) => {
    const expected = doc.get(code)!.map(marker).join('');
    expect(matrixRow(code as PermissionCode)).toBe(expected);
  });

  it('min scopes match the 05 §3 catalog', () => {
    const scopes = new Map<string, string>();
    for (const line of section(3).split('\n')) {
      const c = cells(line);
      const code = /^`([^`]+)`$/.exec(c[0] ?? '')?.[1];
      if (code) scopes.set(code, c[2] ?? '');
    }
    for (const code of PERMISSION_CODES) {
      expect(scopes.has(code), code).toBe(true);
      // `system.job.execute` has no min scope in 05 §3; the service identity is platform-level.
      const doc = scopes.get(code) || 'P';
      expect(minScope(code), code).toBe(doc);
    }
  });

  it('assignable scopes match the 05 §2 role table', () => {
    for (const line of section(2).split('\n')) {
      const c = cells(line);
      const role = /^`([^`]+)`$/.exec(c[0] ?? '')?.[1];
      if (!role || role === 'PSA' || role === 'SYS') continue;
      const scopes = (c[2] ?? '').split(',').map((s) => s.trim().split(' ')[0]);
      expect([...ASSIGNABLE_SCOPES[role as (typeof TENANT_ROLES)[number]]], role).toEqual(scopes);
    }
  });

  it('AUDX is AUD plus data.export and audit.export (05 §2)', () => {
    const aud = rolePermissions('AUD').map((p) => p.code);
    const audx = rolePermissions('AUDX').map((p) => p.code);
    expect(audx.filter((c) => !aud.includes(c)).sort()).toEqual(['audit.export', 'data.export']);
    expect(aud.every((c) => audx.includes(c))).toBe(true);
    expect(grantOf('AUD', 'data.export')).toBeNull();
  });

  it('no tenant role holds a platform permission, and no audit-write permission exists (FR-AUD-03)', () => {
    for (const role of TENANT_ROLES) {
      expect(rolePermissions(role).filter((p) => p.code.startsWith('platform.'))).toEqual([]);
    }
    expect(PERMISSION_CODES.filter((c) => /^audit\.(?!view$|export$)/.test(c))).toEqual([]);
  });

  it('every role has an English and an Indonesian name (API-05)', () => {
    for (const role of TENANT_ROLES) {
      expect(CATALOGS.en.roles[role]).toBeTruthy();
      expect(CATALOGS.id.roles[role]).toBeTruthy();
      expect(CATALOGS.id.roles[role]).not.toBe(CATALOGS.en.roles[role]);
    }
  });
});

describe('policy engine (05 §1; 08 §12.4)', () => {
  const C1 = 'c1000000-0000-4000-8000-000000000001';
  const C2 = 'c2000000-0000-4000-8000-000000000002';
  const B1 = 'b1000000-0000-4000-8000-000000000001';
  const B2 = 'b2000000-0000-4000-8000-000000000002';
  const W1 = 'a1000000-0000-4000-8000-000000000001';
  const W2 = 'a2000000-0000-4000-8000-000000000002';
  const a = (
    p: Partial<RoleAssignment> & Pick<RoleAssignment, 'role' | 'level'>,
  ): RoleAssignment => ({
    id: 'x',
    companyId: null,
    branchId: null,
    warehouseId: null,
    ...p,
  });
  const w1 = { companyId: C1, branchId: B1, warehouseId: W1 };
  const w2 = { companyId: C1, branchId: B2, warehouseId: W2 };

  it('a scope covers its unit and everything below it, nothing beside or above it', () => {
    const tenant = a({ role: 'AUD', level: 'T' });
    const company = a({ role: 'CM', level: 'C', companyId: C1 });
    const branch = a({ role: 'CM', level: 'B', companyId: C1, branchId: B1 });
    const wh = a({ role: 'WH', level: 'W', companyId: C1, branchId: B1, warehouseId: W1 });
    expect(covers(tenant, {})).toBe(true);
    expect(covers(company, w1)).toBe(true);
    expect(covers(company, { companyId: C2 })).toBe(false);
    expect(covers(company, {})).toBe(false); // tenant-level target needs tenant scope
    expect(covers(branch, w1)).toBe(true);
    expect(covers(branch, w2)).toBe(false);
    expect(covers(branch, { companyId: C1 })).toBe(false); // ancestor is not covered
    expect(covers(wh, w1)).toBe(true);
    expect(covers(wh, w2)).toBe(false);
    expect(covers(wh, { companyId: C1, branchId: B1 })).toBe(false);
    // A branch id with a different company never matches (ids come from stored records).
    expect(covers(branch, { companyId: C2, branchId: B1 })).toBe(false);
  });

  it('deny by default; permission ∩ scope; approval-matrix grants never satisfy holds()', () => {
    const none = new Authorizer([]);
    expect(none.holds('inventory.view', w1)).toBe(false);
    expect(none.summary()).toEqual([]);

    const wh = new Authorizer([
      a({ role: 'WH', level: 'W', companyId: C1, branchId: B1, warehouseId: W1 }),
    ]);
    expect(wh.holds('inventory.view', w1)).toBe(true);
    expect(wh.holds('inventory.view', w2)).toBe(false);
    expect(wh.holds('tenant.org.manage')).toBe(false);

    const cm = new Authorizer([a({ role: 'CM', level: 'C', companyId: C1 })]);
    expect(grantOf('CM', 'purchase_order.approve')).toBe('approval');
    expect(cm.holds('purchase_order.approve', w1)).toBe(false);
    const po = cm.summary().find((p) => p.code === 'purchase_order.approve');
    expect(po).toMatchObject({ approvalMatrixOnly: true, companyIds: [C1] });
  });

  it('effective rights are the union of assignments (AZ-03), and a tenant grant absorbs the rest', () => {
    const authz = new Authorizer([
      a({ role: 'WH', level: 'W', companyId: C1, branchId: B1, warehouseId: W1 }),
      a({ role: 'WH', level: 'B', companyId: C1, branchId: B2 }),
    ]);
    expect(authz.scopeFilter('inventory.view')).toEqual({
      tenantWide: false,
      companyIds: [],
      branchIds: [B2],
      warehouseIds: [W1],
    });
    expect(authz.holds('inventory.view', w2)).toBe(true);

    const withTenant = new Authorizer([...authz.assignments, a({ role: 'AUD', level: 'T' })]);
    expect(withTenant.scopeFilter('inventory.view')).toEqual({
      tenantWide: true,
      companyIds: [],
      branchIds: [],
      warehouseIds: [],
    });
    expect(withTenant.scopeFilter('inventory.receipt.post').tenantWide).toBe(false);
  });

  it('TO and TA count as tenant administrators (IAM-06); others do not', () => {
    expect(new Authorizer([a({ role: 'TA', level: 'T' })]).isTenantAdministrator).toBe(true);
    expect(new Authorizer([a({ role: 'AUD', level: 'T' })]).isTenantAdministrator).toBe(false);
  });
});
