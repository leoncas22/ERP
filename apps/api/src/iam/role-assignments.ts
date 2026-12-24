import type { Transaction } from 'kysely';
import { roleAssignmentAuditPolicy } from '../audit/catalog.js';
import { recordAudit, type AuditRequestContext } from '../audit/writer.js';
import type { Database } from '../db/schema.js';
import { AppError } from '../kernel/errors.js';
import type { Actor } from '../kernel/identity.js';
import {
  ASSIGNABLE_SCOPES,
  MFA_REQUIRED_ROLES,
  type ScopeLevel,
  type TenantRole,
} from './permissions.js';

/**
 * Role assignments (FR-IAM-03; 09 §5.11): resolving a requested scope, adding and removing.
 * Who may do it, AZ-10 and LAST_OWNER are decided by the commands (members.ts, invitations.ts).
 *
 * The scope is given as one unit id; its parents are read from the stored unit, so a scope can
 * never combine a branch with a company it does not belong to.
 */

export type ScopeRef =
  | { level: 'T' }
  | { level: 'C'; companyId: string }
  | { level: 'B'; branchId: string }
  | { level: 'W'; warehouseId: string };

export interface AssignRoleInput {
  membershipId: string;
  role: TenantRole;
  scope: ScopeRef;
  /** The identity making the assignment; null only for system actors (seed). */
  createdBy: string | null;
  /** Why, when it is not a direct command (`invitation_accepted`). */
  reason?: string;
}

/** A role with its stored scope columns. */
export interface ScopedRole {
  role_code: TenantRole;
  scope_level: ScopeLevel;
  company_id: string | null;
  branch_id: string | null;
  warehouse_id: string | null;
}

/** Identity of an assignment: two equal keys are the same role at the same place. */
export const scopedRoleKey = (r: ScopedRole): string =>
  [r.role_code, r.scope_level, r.warehouse_id ?? r.branch_id ?? r.company_id ?? ''].join(':');

/** API shape of a role and its scope (10 §3.1). */
export const scopedRoleView = (r: ScopedRole) => ({
  role: r.role_code,
  scope: {
    level: r.scope_level,
    ...(r.company_id ? { companyId: r.company_id } : {}),
    ...(r.branch_id ? { branchId: r.branch_id } : {}),
    ...(r.warehouse_id ? { warehouseId: r.warehouse_id } : {}),
  },
});

async function resolveScope(tx: Transaction<Database>, scope: ScopeRef) {
  switch (scope.level) {
    case 'T':
      return { company_id: null, branch_id: null, warehouse_id: null };
    case 'C': {
      const c = await tx
        .selectFrom('tenancy.companies')
        .select('id')
        .where('id', '=', scope.companyId)
        .executeTakeFirst();
      if (!c) throw new AppError('NOT_FOUND');
      return { company_id: c.id, branch_id: null, warehouse_id: null };
    }
    case 'B': {
      const b = await tx
        .selectFrom('tenancy.branches')
        .select(['id', 'company_id'])
        .where('id', '=', scope.branchId)
        .executeTakeFirst();
      if (!b) throw new AppError('NOT_FOUND');
      return { company_id: b.company_id, branch_id: b.id, warehouse_id: null };
    }
    case 'W': {
      const w = await tx
        .selectFrom('tenancy.warehouses')
        .select(['id', 'company_id', 'branch_id'])
        .where('id', '=', scope.warehouseId)
        .executeTakeFirst();
      if (!w) throw new AppError('NOT_FOUND');
      return { company_id: w.company_id, branch_id: w.branch_id, warehouse_id: w.id };
    }
  }
}

/** Checks a requested role and scope (05 §2) and completes it with the unit's parents. */
export async function resolveRole(
  tx: Transaction<Database>,
  role: TenantRole,
  scope: ScopeRef,
  field = 'scope.level',
): Promise<ScopedRole> {
  if (!ASSIGNABLE_SCOPES[role].includes(scope.level)) {
    throw new AppError('VALIDATION_FAILED', { fields: [{ field, code: 'scope_not_allowed' }] });
  }
  return { role_code: role, scope_level: scope.level, ...(await resolveScope(tx, scope)) };
}

/** Resolves a requested list, dropping exact duplicates. */
export async function resolveRoles(
  tx: Transaction<Database>,
  roles: readonly { role: TenantRole; scope: ScopeRef }[],
): Promise<ScopedRole[]> {
  const out = new Map<string, ScopedRole>();
  for (const [i, r] of roles.entries()) {
    const resolved = await resolveRole(tx, r.role, r.scope, `roles.${i}.scope.level`);
    out.set(scopedRoleKey(resolved), resolved);
  }
  return [...out.values()];
}

/** Adds an already resolved role to a membership, with its audit record. */
export async function addAssignment(
  tx: Transaction<Database>,
  actor: Actor,
  ctx: AuditRequestContext,
  input: { membershipId: string; role: ScopedRole; createdBy: string | null; reason?: string },
): Promise<string> {
  const { role_code, scope_level, company_id, branch_id, warehouse_id } = input.role;
  const values = {
    membership_id: input.membershipId,
    role_code,
    scope_level,
    company_id,
    branch_id,
    warehouse_id,
  };
  const row = await tx
    .insertInto('iam.role_assignments')
    .values({ ...values, created_by: input.createdBy })
    .returning('id')
    .executeTakeFirstOrThrow();
  await recordAudit(tx, roleAssignmentAuditPolicy, actor, ctx, {
    action: 'iam.role_assignment.created',
    targetId: row.id,
    companyId: company_id,
    after: values,
    ...(input.reason ? { metadata: { reason: input.reason } } : {}),
  });
  return row.id;
}

/** Removes an assignment; its last state stays in the audit trail. */
export async function removeAssignment(
  tx: Transaction<Database>,
  actor: Actor,
  ctx: AuditRequestContext,
  row: ScopedRole & { id: string; membership_id: string },
): Promise<void> {
  await tx.deleteFrom('iam.role_assignments').where('id', '=', row.id).execute();
  const { id, membership_id, role_code, scope_level, company_id, branch_id, warehouse_id } = row;
  await recordAudit(tx, roleAssignmentAuditPolicy, actor, ctx, {
    action: 'iam.role_assignment.removed',
    targetId: id,
    companyId: company_id,
    before: { membership_id, role_code, scope_level, company_id, branch_id, warehouse_id },
  });
}

export async function assignRole(
  tx: Transaction<Database>,
  actor: Actor,
  ctx: AuditRequestContext,
  input: AssignRoleInput,
): Promise<string> {
  return addAssignment(tx, actor, ctx, {
    membershipId: input.membershipId,
    role: await resolveRole(tx, input.role, input.scope),
    createdBy: input.createdBy,
    ...(input.reason ? { reason: input.reason } : {}),
  });
}

/**
 * Whether the person is Owner or Administrator in any tenant (an ACTIVE membership with TO or
 * TA). Call inside withIdentityTransaction: RLS shows only their own memberships and roles.
 */
export async function holdsPrivilegedRole(tx: Transaction<Database>): Promise<boolean> {
  const r = await tx
    .selectFrom('iam.role_assignments as r')
    .innerJoin('iam.memberships as m', (j) =>
      j.onRef('m.tenant_id', '=', 'r.tenant_id').onRef('m.id', '=', 'r.membership_id'),
    )
    .select('r.id')
    .where('m.status', '=', 'ACTIVE')
    .where('r.role_code', 'in', [...MFA_REQUIRED_ROLES])
    .executeTakeFirst();
  return r !== undefined;
}
