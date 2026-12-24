import { sql, type SqlBool, type Transaction } from 'kysely';
import { membershipAuditPolicy } from '../audit/catalog.js';
import { recordAudit } from '../audit/writer.js';
import type { Database, MembershipStatus } from '../db/schema.js';
import { AppError } from '../kernel/errors.js';
import {
  type Caller,
  checkVersion,
  decodeCursor,
  encodeCursor,
  TargetForbidden,
  TargetNotFound,
} from '../tenancy/management.js';
import { type Authorizer, loadAuthorizer } from './authorization.js';
import { notifyRoleChange } from './notification-job.js';
import { MFA_REQUIRED_ROLES, type PermissionCode, type TenantRole } from './permissions.js';
import {
  addAssignment,
  removeAssignment,
  resolveRoles,
  type ScopedRole,
  scopedRoleKey,
  scopedRoleView,
  type ScopeRef,
} from './role-assignments.js';
import { requireEnrollmentNow, revokeTenantSessions } from './sessions.js';
import { lockTenantSecurity } from './tenant-security.js';

/**
 * Users of a tenant (P0.5c; 10 §5; FR-IAM-03/05; 05 footnote 3, AZ-10).
 *
 * Every command takes the tenant's security lock first and reads the caller's own roles again
 * under it, so decisions about Owners never use a stale view.
 */

type Tx = Transaction<Database>;

export interface RoleRequest {
  role: TenantRole;
  scope: ScopeRef;
}

const ROLE_COLUMNS = [
  'id',
  'membership_id',
  'role_code',
  'scope_level',
  'company_id',
  'branch_id',
  'warehouse_id',
] as const;

const isPrivileged = (r: { role_code: TenantRole }) => MFA_REQUIRED_ROLES.includes(r.role_code);
const isOwnerRole = (r: { role_code: TenantRole }) => r.role_code === 'TO';

function need(authz: Authorizer, permission: PermissionCode): void {
  if (!authz.holds(permission)) throw new AppError('FORBIDDEN');
}

// ---- Reads -----------------------------------------------------------------------------------

export async function listMembers(
  tx: Tx,
  caller: { authz: Authorizer; identityId: string },
  q: { limit: number; cursor?: string; status?: MembershipStatus },
) {
  need(caller.authz, 'tenant.user.role_assign');
  let query = tx
    .selectFrom('iam.memberships as m')
    .innerJoin('iam.identities as i', 'i.id', 'm.identity_id')
    .select(['m.id', 'm.identity_id', 'm.status', 'm.version', 'm.created_at'])
    .select(['i.email', 'i.display_name'])
    .orderBy('i.email')
    .orderBy('m.id')
    .limit(q.limit + 1);
  if (q.status) query = query.where('m.status', '=', q.status);
  if (q.cursor) {
    const [email, id] = decodeCursor(q.cursor);
    query = query.where(sql<SqlBool>`(i.email, m.id) > (${email}, ${id}::uuid)`);
  }
  const rows = await query.execute();
  const page = rows.slice(0, q.limit);
  const roles = page.length
    ? await tx
        .selectFrom('iam.role_assignments')
        .select(ROLE_COLUMNS)
        .where(
          'membership_id',
          'in',
          page.map((m) => m.id),
        )
        .execute()
    : [];
  const last = page.at(-1);
  return {
    items: page.map((m) => ({
      id: m.id,
      email: m.email,
      displayName: m.display_name,
      status: m.status,
      isSelf: m.identity_id === caller.identityId,
      roles: roles.filter((r) => r.membership_id === m.id).map(scopedRoleView),
      version: m.version,
      createdAt: m.created_at.toISOString(),
    })),
    nextCursor: rows.length > q.limit && last ? encodeCursor(last.email, last.id) : null,
  };
}

async function memberView(tx: Tx, callerId: string, id: string) {
  const m = await tx
    .selectFrom('iam.memberships as m')
    .innerJoin('iam.identities as i', 'i.id', 'm.identity_id')
    .select(['m.id', 'm.identity_id', 'm.status', 'm.version', 'm.created_at'])
    .select(['i.email', 'i.display_name'])
    .where('m.id', '=', id)
    .executeTakeFirstOrThrow();
  return {
    id: m.id,
    email: m.email,
    displayName: m.display_name,
    status: m.status,
    isSelf: m.identity_id === callerId,
    roles: (await rolesOf(tx, id)).map(scopedRoleView),
    version: m.version,
    createdAt: m.created_at.toISOString(),
  };
}

const rolesOf = (tx: Tx, membershipId: string) =>
  tx
    .selectFrom('iam.role_assignments')
    .select(ROLE_COLUMNS)
    .where('membership_id', '=', membershipId)
    .execute();

// ---- Commands --------------------------------------------------------------------------------

/** Lock, fresh caller roles, target membership (404 when unknown) and version check. */
async function openTarget(
  tx: Tx,
  caller: Caller,
  id: string,
  permission: PermissionCode,
  version: number,
) {
  need(caller.authz, permission);
  await lockTenantSecurity(tx);
  const authz = await loadAuthorizer(tx, caller.actor.id);
  need(authz, permission);
  const target = await tx
    .selectFrom('iam.memberships')
    .select(['id', 'tenant_id', 'identity_id', 'status', 'version'])
    .where('id', '=', id)
    .forUpdate()
    .executeTakeFirst();
  if (!target) throw new TargetNotFound('membership', id);
  return {
    authz,
    target,
    roles: await rolesOf(tx, id),
    isSelf: target.identity_id === caller.actor.id,
    check: () => checkVersion(target, version),
  };
}

/** Whether an ACTIVE Owner other than this membership remains (call with the lock held). */
async function anotherOwnerExists(tx: Tx, membershipId: string): Promise<boolean> {
  const r = await tx
    .selectFrom('iam.role_assignments as r')
    .innerJoin('iam.memberships as m', 'm.id', 'r.membership_id')
    .select('m.id')
    .where('r.role_code', '=', 'TO')
    .where('m.status', '=', 'ACTIVE')
    .where('m.id', '<>', membershipId)
    .executeTakeFirst();
  return r !== undefined;
}

const bump = (tx: Tx, target: { id: string; version: number }, status?: MembershipStatus) =>
  tx
    .updateTable('iam.memberships')
    .set({
      version: target.version + 1,
      updated_at: sql<Date>`now()`,
      ...(status ? { status } : {}),
    })
    .where('id', '=', target.id)
    .execute();

/**
 * Replaces a user's role assignments (FR-IAM-03). Effective on that user's next request,
 * because nothing caches roles between requests.
 */
export async function setRoles(
  tx: Tx,
  caller: Caller,
  id: string,
  input: { version: number; roles: RoleRequest[] },
) {
  const { authz, target, roles, isSelf, check } = await openTarget(
    tx,
    caller,
    id,
    'tenant.user.role_assign',
    input.version,
  );
  if (isSelf) throw new AppError('SELF_ROLE_ASSIGNMENT_PROHIBITED'); // AZ-10, Owners included
  check();
  if (target.status !== 'ACTIVE') throw new AppError('INVALID_STATUS_TRANSITION');

  const wanted = await resolveRoles(tx, input.roles);
  const have = new Set(roles.map(scopedRoleKey));
  const keep = new Set(wanted.map(scopedRoleKey));
  const added = wanted.filter((r) => !have.has(scopedRoleKey(r)));
  const removed = roles.filter((r) => !keep.has(scopedRoleKey(r)));
  if (added.length === 0 && removed.length === 0) return memberView(tx, caller.actor.id, id);

  if (removed.some(isOwnerRole) && !(await anotherOwnerExists(tx, id))) {
    throw new AppError('LAST_OWNER');
  }
  // Only Owners take the Owner or Administrator role from someone (05 footnote 3). The refused
  // attempt is recorded.
  if (removed.some(isPrivileged) && !authz.holds('tenant.owner.manage')) {
    throw new TargetForbidden('membership', id, 'tenant.owner.manage');
  }
  if (added.some(isOwnerRole)) need(authz, 'tenant.owner.manage');

  for (const r of removed) await removeAssignment(tx, caller.actor, caller.ctx, r);
  for (const r of added) {
    await addAssignment(tx, caller.actor, caller.ctx, {
      membershipId: id,
      role: r,
      createdBy: caller.actor.id,
    });
  }
  await bump(tx, target);
  if (added.some(isPrivileged)) await requireEnrollmentNow(tx, target.identity_id);
  await notifyRoleChange(
    tx,
    { correlationId: caller.ctx.correlationId, actorId: caller.actor.id },
    id,
    [
      ...added.map((role: ScopedRole) => ({ role, change: 'added' as const })),
      ...removed.map((role: ScopedRole) => ({ role, change: 'removed' as const })),
    ],
  );
  return memberView(tx, caller.actor.id, id);
}

/** Only Owners disable or enable an Owner or an Administrator (05 footnote 3). */
function protectAdministrators(authz: Authorizer, roles: ScopedRole[], isSelf: boolean): void {
  if (!isSelf && roles.some(isPrivileged)) need(authz, 'tenant.owner.manage');
}

/** FR-IAM-05: the user's sessions in this tenant end now; other tenants are not affected. */
export async function disableMember(
  tx: Tx,
  caller: Caller,
  id: string,
  input: { version: number; reason: string },
) {
  const { authz, target, roles, isSelf, check } = await openTarget(
    tx,
    caller,
    id,
    'tenant.user.disable',
    input.version,
  );
  check();
  if (target.status !== 'ACTIVE') throw new AppError('INVALID_STATUS_TRANSITION');
  if (roles.some(isOwnerRole) && !(await anotherOwnerExists(tx, id))) {
    throw new AppError('LAST_OWNER');
  }
  protectAdministrators(authz, roles, isSelf);
  await bump(tx, target, 'DISABLED');
  const revoked = await revokeTenantSessions(
    tx,
    target.identity_id,
    target.tenant_id,
    'membership_disabled',
    new Date(),
  );
  await recordAudit(tx, membershipAuditPolicy, caller.actor, caller.ctx, {
    action: 'iam.membership.disabled',
    targetId: id,
    before: { status: 'ACTIVE' },
    after: { status: 'DISABLED' },
    metadata: { reason: input.reason, sessions_revoked: revoked },
  });
  return memberView(tx, caller.actor.id, id);
}

/** Enables a membership again with the roles it had. */
export async function enableMember(tx: Tx, caller: Caller, id: string, input: { version: number }) {
  const { authz, target, roles, isSelf, check } = await openTarget(
    tx,
    caller,
    id,
    'tenant.user.disable',
    input.version,
  );
  check();
  if (target.status !== 'DISABLED') throw new AppError('INVALID_STATUS_TRANSITION');
  protectAdministrators(authz, roles, isSelf);
  await bump(tx, target, 'ACTIVE');
  if (roles.some(isPrivileged)) await requireEnrollmentNow(tx, target.identity_id);
  await recordAudit(tx, membershipAuditPolicy, caller.actor, caller.ctx, {
    action: 'iam.membership.enabled',
    targetId: id,
    before: { status: 'DISABLED' },
    after: { status: 'ACTIVE' },
  });
  return memberView(tx, caller.actor.id, id);
}
