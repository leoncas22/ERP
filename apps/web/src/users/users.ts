import type { Assignment, OrgUnits, RoleCode, ScopeLevel } from '../org/model';

/**
 * User administration (P0.5c; 10 §5): shapes of the endpoints and the pure helpers of the
 * screens. The API decides every rule; the limits here only keep the forms from offering what
 * it would refuse.
 */

/** One role at one scope, as sent and returned by the API. */
export type ScopedRole = Pick<Assignment, 'role' | 'scope'>;

export interface Member {
  id: string;
  email: string;
  displayName: string;
  status: 'ACTIVE' | 'DISABLED';
  isSelf: boolean;
  roles: ScopedRole[];
  version: number;
  createdAt: string;
}

export const INVITATION_STATUSES = ['INVITED', 'EXPIRED', 'ACCEPTED', 'REVOKED'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];
export interface Invitation {
  id: string;
  email: string;
  message: string | null;
  status: InvitationStatus;
  roles: ScopedRole[];
  invitedBy: string;
  expiresAt: string;
  lastSentAt: string | null;
  version: number;
  createdAt: string;
}

export interface TenantSecurity {
  mfaRequiredForAll: boolean;
  version: number;
}

/** Scope levels each role can have (05 §2; apps/api/src/iam/permissions.ts). */
export const ASSIGNABLE_LEVELS: Readonly<Record<RoleCode, readonly ScopeLevel[]>> = {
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

const UNIT_KEY = { C: 'companyId', B: 'branchId', W: 'warehouseId' } as const;

/** One line of the role editor. `unitId` is empty for the whole organization. */
export interface RoleRow {
  role: RoleCode;
  level: ScopeLevel;
  unitId: string;
}

export const toRow = ({ role, scope }: ScopedRole): RoleRow => ({
  role,
  level: scope.level,
  unitId: scope.level === 'T' ? '' : (scope[UNIT_KEY[scope.level]] ?? ''),
});

export const fromRow = ({ role, level, unitId }: RoleRow): ScopedRole => ({
  role,
  scope: level === 'T' ? { level } : { level, [UNIT_KEY[level]]: unitId },
});

export interface UnitOption {
  value: string;
  label: string;
  inactive: boolean;
}

/** The units of one level, labelled with their parents: "CO / HO / WH-1 · Main". */
export function unitOptions(tree: OrgUnits, level: ScopeLevel): UnitOption[] {
  const option = (
    path: string[],
    u: { id: string; code: string; name: string; status: string },
  ): UnitOption => ({
    value: u.id,
    label: `${[...path, u.code].join(' / ')} · ${u.name}`,
    inactive: u.status === 'INACTIVE',
  });
  if (level === 'T') return [];
  return tree.companies.flatMap((c) => {
    if (level === 'C') return [option([], c)];
    return c.branches.flatMap((b) =>
      level === 'B' ? [option([c.code], b)] : b.warehouses.map((w) => option([c.code, b.code], w)),
    );
  });
}

/** A changed role or level keeps what still fits and otherwise takes the first valid choice. */
export function adjustRow(row: RoleRow, tree: OrgUnits): RoleRow {
  const levels = ASSIGNABLE_LEVELS[row.role];
  const level = levels.includes(row.level) ? row.level : levels[0]!;
  const options = unitOptions(tree, level);
  const unitId = options.some((o) => o.value === row.unitId)
    ? row.unitId
    : ((options.find((o) => !o.inactive) ?? options[0])?.value ?? '');
  return { role: row.role, level, unitId };
}

/** What the caller may do with a user (05 footnote 3). A hint only: the API checks again. */
export function memberActions(m: Pick<Member, 'isSelf' | 'status' | 'roles'>, isOwner: boolean) {
  const has = (r: RoleCode) => m.roles.some((x) => x.role === r);
  return {
    roles: !m.isSelf && m.status === 'ACTIVE' && (isOwner || !has('TO')),
    /** The other roles of an Administrator can change; the Administrator role itself stays. */
    keepsAdmin: !isOwner && has('TA'),
    status: !m.isSelf && (isOwner || !(has('TO') || has('TA'))),
  };
}

/**
 * The token of an invitation link (`/invitation#<token>`), removed from the address bar and
 * the browser history at once. It is kept in memory only.
 */
export function takeInvitationToken(
  location: Pick<Location, 'pathname' | 'hash'>,
  history: Pick<History, 'replaceState'>,
): string | null {
  if (location.pathname !== '/invitation') return null;
  const token = location.hash.slice(1);
  history.replaceState(null, '', '/');
  return token;
}
