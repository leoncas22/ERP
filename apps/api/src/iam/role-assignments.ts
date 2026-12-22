import type { Transaction } from 'kysely';
import { roleAssignmentAuditPolicy } from '../audit/catalog.js';
import { recordAudit, type AuditRequestContext } from '../audit/writer.js';
import type { Database } from '../db/schema.js';
import { AppError } from '../kernel/errors.js';
import type { Actor } from '../kernel/identity.js';
import { ASSIGNABLE_SCOPES, type ScopeLevel, type TenantRole } from './permissions.js';

/**
 * Creating role assignments (FR-IAM-03 data, 09 §5.11). In P0.5a this is used by the
 * development seed and the tests only; the role-administration commands, with AZ-10
 * (no self-assignment) and LAST_OWNER, arrive in P0.5c.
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
}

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

export async function assignRole(
  tx: Transaction<Database>,
  actor: Actor,
  ctx: AuditRequestContext,
  input: AssignRoleInput,
): Promise<string> {
  const level: ScopeLevel = input.scope.level;
  if (!ASSIGNABLE_SCOPES[input.role].includes(level)) {
    throw new AppError('VALIDATION_FAILED', {
      fields: [{ field: 'scope.level', code: 'scope_not_allowed' }],
    });
  }
  const ids = await resolveScope(tx, input.scope);
  const row = await tx
    .insertInto('iam.role_assignments')
    .values({
      membership_id: input.membershipId,
      role_code: input.role,
      scope_level: level,
      ...ids,
      created_by: input.createdBy,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await recordAudit(tx, roleAssignmentAuditPolicy, actor, ctx, {
    action: 'iam.role_assignment.created',
    targetId: row.id,
    companyId: ids.company_id,
    after: {
      membership_id: input.membershipId,
      role_code: input.role,
      scope_level: level,
      ...ids,
    },
  });
  return row.id;
}
