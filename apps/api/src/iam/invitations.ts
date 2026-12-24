import { type Kysely, sql, type SqlBool, type Transaction } from 'kysely';
import { invitationAuditPolicy, membershipAuditPolicy } from '../audit/catalog.js';
import { type AuditRequestContext, recordAudit } from '../audit/writer.js';
import { withInvitationTransaction } from '../db/invitation-context.js';
import type { Database, InvitationStatus } from '../db/schema.js';
import { AppError } from '../kernel/errors.js';
import { enqueueTenantJob } from '../jobs/enqueue.js';
import {
  type Caller,
  checkVersion,
  decodeCursor,
  encodeCursor,
  TargetNotFound,
} from '../tenancy/management.js';
import { activateTenant } from '../tenancy/tenant-registry.js';
import type { Authorizer } from './authorization.js';
import { hashToken, OPAQUE_TOKEN } from './crypto.js';
import type { RoleRequest } from './members.js';
import { notificationSend, notifyRoleChange } from './notification-job.js';
import { MFA_REQUIRED_ROLES } from './permissions.js';
import { INVITATION_LIFETIME_MS } from './policy.js';
import {
  addAssignment,
  resolveRoles,
  type ScopedRole,
  scopedRoleKey,
  scopedRoleView,
} from './role-assignments.js';
import { requireEnrollmentNow } from './sessions.js';

/**
 * Invitations (P0.5c; 10 §5; FR-IAM-01/02; 09 §5.13). Creating or resending only queues the
 * email; the token is made by the job that sends it (notification-job.ts).
 */

type Tx = Transaction<Database>;

export const INVITATION_VIEW_STATUSES = ['INVITED', 'EXPIRED', 'ACCEPTED', 'REVOKED'] as const;
export type InvitationViewStatus = (typeof INVITATION_VIEW_STATUSES)[number];

const ROLE_COLUMNS = [
  'invitation_id',
  'role_code',
  'scope_level',
  'company_id',
  'branch_id',
  'warehouse_id',
] as const;

const rolesText = (roles: readonly ScopedRole[]) => roles.map(scopedRoleKey).sort().join(', ');

/** Inviting assigns roles, so it needs both permissions; Owner roles need an Owner (05 ³). */
export function authorizeInvite(authz: Authorizer, roles: readonly { role: string }[]): void {
  if (!authz.holds('tenant.user.invite') || !authz.holds('tenant.user.role_assign')) {
    throw new AppError('FORBIDDEN');
  }
  if (roles.some((r) => r.role === 'TO') && !authz.holds('tenant.owner.manage')) {
    throw new AppError('FORBIDDEN');
  }
}

const COLUMNS = [
  'v.id',
  'v.email',
  'v.message',
  'v.status',
  'v.expires_at',
  'v.last_sent_at',
  'v.send_no',
  'v.version',
  'v.created_at',
  'i.display_name as inviter',
] as const;

const viewStatus = (r: { status: InvitationStatus; expires_at: Date }): InvitationViewStatus =>
  r.status === 'INVITED' && r.expires_at.getTime() <= Date.now() ? 'EXPIRED' : r.status;

const baseQuery = (tx: Tx) =>
  tx
    .selectFrom('iam.invitations as v')
    .innerJoin('iam.identities as i', 'i.id', 'v.invited_by')
    .select(COLUMNS);

type Row = Awaited<ReturnType<ReturnType<typeof baseQuery>['executeTakeFirstOrThrow']>>;

/** Never includes the token or its digest: nobody but the invitee gets the link. */
const view = (r: Row, roles: ScopedRole[]) => ({
  id: r.id,
  email: r.email,
  message: r.message,
  status: viewStatus(r),
  roles: roles.map(scopedRoleView),
  invitedBy: r.inviter,
  expiresAt: r.expires_at.toISOString(),
  lastSentAt: r.last_sent_at?.toISOString() ?? null,
  version: r.version,
  createdAt: r.created_at.toISOString(),
});

export async function listInvitations(
  tx: Tx,
  authz: Authorizer,
  q: { limit: number; cursor?: string; status?: InvitationViewStatus },
) {
  if (!authz.holds('tenant.user.invite')) throw new AppError('FORBIDDEN');
  let query = baseQuery(tx)
    .orderBy('v.email')
    .orderBy('v.id')
    .limit(q.limit + 1);
  if (q.status === 'INVITED') {
    query = query.where('v.status', '=', 'INVITED').where('v.expires_at', '>', new Date());
  } else if (q.status === 'EXPIRED') {
    query = query.where('v.status', '=', 'INVITED').where('v.expires_at', '<=', new Date());
  } else if (q.status) {
    query = query.where('v.status', '=', q.status);
  }
  if (q.cursor) {
    const [email, id] = decodeCursor(q.cursor);
    query = query.where(sql<SqlBool>`(v.email, v.id) > (${email}, ${id}::uuid)`);
  }
  const rows = await query.execute();
  const page = rows.slice(0, q.limit);
  const roles = page.length
    ? await tx
        .selectFrom('iam.invitation_roles')
        .select(ROLE_COLUMNS)
        .where(
          'invitation_id',
          'in',
          page.map((r) => r.id),
        )
        .execute()
    : [];
  const last = page.at(-1);
  return {
    items: page.map((r) =>
      view(
        r,
        roles.filter((x) => x.invitation_id === r.id),
      ),
    ),
    nextCursor: rows.length > q.limit && last ? encodeCursor(last.email, last.id) : null,
  };
}

const rolesOf = (tx: Tx, invitationId: string) =>
  tx
    .selectFrom('iam.invitation_roles')
    .select(ROLE_COLUMNS)
    .where('invitation_id', '=', invitationId)
    .execute();

async function read(tx: Tx, id: string) {
  const r = await baseQuery(tx).where('v.id', '=', id).executeTakeFirstOrThrow();
  return view(r, await rolesOf(tx, id));
}

const expiry = () => new Date(Date.now() + INVITATION_LIFETIME_MS);

const queueEmail = (tx: Tx, caller: Caller, invitationId: string, sendNo: number) =>
  enqueueTenantJob(
    tx,
    notificationSend,
    { kind: 'invitation', invitationId, sendNo },
    { correlationId: caller.ctx.correlationId, initiatingActorId: caller.actor.id },
  );

export async function createInvitation(
  tx: Tx,
  caller: Caller,
  input: { email: string; message: string | null; roles: RoleRequest[] },
) {
  authorizeInvite(caller.authz, input.roles);
  const fail = (code: string) =>
    new AppError('VALIDATION_FAILED', { fields: [{ field: 'email', code }] });
  // A disabled user is a member too: they are enabled again, not invited.
  const member = await tx
    .selectFrom('iam.memberships as m')
    .innerJoin('iam.identities as i', 'i.id', 'm.identity_id')
    .select('m.id')
    .where('i.email', '=', input.email)
    .executeTakeFirst();
  if (member) throw fail('already_member');
  const roles = await resolveRoles(tx, input.roles);

  const open = await tx
    .selectFrom('iam.invitations')
    .select(['id', 'status', 'expires_at', 'version'])
    .where('email', '=', input.email)
    .where('status', '=', 'INVITED')
    .forUpdate()
    .executeTakeFirst();
  if (open) {
    if (viewStatus(open) === 'INVITED') throw fail('already_invited');
    await close(tx, caller, open, 'replaced_after_expiry');
  }
  const row = await tx
    .insertInto('iam.invitations')
    .values({
      email: input.email,
      message: input.message,
      expires_at: expiry(),
      invited_by: caller.actor.id,
    })
    .returning(['id', 'send_no', 'expires_at'])
    .executeTakeFirstOrThrow();
  await tx
    .insertInto('iam.invitation_roles')
    .values(roles.map((r) => ({ invitation_id: row.id, ...r })))
    .execute();
  await recordAudit(tx, invitationAuditPolicy, caller.actor, caller.ctx, {
    action: 'iam.invitation.created',
    targetId: row.id,
    after: {
      email: input.email,
      status: 'INVITED',
      requested_roles: rolesText(roles),
      expires_at: row.expires_at,
    },
  });
  await queueEmail(tx, caller, row.id, row.send_no);
  return read(tx, row.id);
}

async function openForChange(tx: Tx, caller: Caller, id: string, version: number) {
  if (!caller.authz.holds('tenant.user.invite')) throw new AppError('FORBIDDEN');
  const row = await tx
    .selectFrom('iam.invitations')
    .select(['id', 'status', 'version', 'send_no', 'expires_at'])
    .where('id', '=', id)
    .forUpdate()
    .executeTakeFirst();
  if (!row) throw new TargetNotFound('invitation', id);
  authorizeInvite(
    caller.authz,
    (await rolesOf(tx, id)).map((r) => ({ role: r.role_code })),
  );
  checkVersion(row, version);
  if (row.status !== 'INVITED') throw new AppError('INVALID_STATUS_TRANSITION');
  return row;
}

/** A new token and a new 7 days; the previous link stops working at once (P0.5 plan §4). */
export async function resendInvitation(tx: Tx, caller: Caller, id: string, version: number) {
  const row = await openForChange(tx, caller, id, version);
  const sendNo = row.send_no + 1;
  const expires = expiry();
  await tx
    .updateTable('iam.invitations')
    .set({
      token_digest: null,
      expires_at: expires,
      send_no: sendNo,
      last_sent_at: null,
      version: row.version + 1,
      updated_at: sql<Date>`now()`,
    })
    .where('id', '=', id)
    .execute();
  await recordAudit(tx, invitationAuditPolicy, caller.actor, caller.ctx, {
    action: 'iam.invitation.resent',
    targetId: id,
    before: { expires_at: row.expires_at },
    after: { expires_at: expires },
    metadata: { send_no: sendNo },
  });
  await queueEmail(tx, caller, id, sendNo);
  return read(tx, id);
}

async function close(
  tx: Tx,
  caller: Caller,
  row: { id: string; version: number },
  reason?: string,
) {
  await tx
    .updateTable('iam.invitations')
    .set({
      status: 'REVOKED',
      token_digest: null,
      version: row.version + 1,
      updated_at: sql<Date>`now()`,
    })
    .where('id', '=', row.id)
    .execute();
  await recordAudit(tx, invitationAuditPolicy, caller.actor, caller.ctx, {
    action: 'iam.invitation.revoked',
    targetId: row.id,
    before: { status: 'INVITED' },
    after: { status: 'REVOKED' },
    ...(reason ? { metadata: { reason } } : {}),
  });
}

export async function revokeInvitation(tx: Tx, caller: Caller, id: string, version: number) {
  await close(tx, caller, await openForChange(tx, caller, id, version));
  return read(tx, id);
}

// ---- Acceptance (called by AuthService) ------------------------------------------------------

export interface FoundInvitation {
  id: string;
  tenantId: string;
  email: string;
  inviteeName: string | null;
  expiresAt: Date;
}

/** The open invitation behind a token, or null (unknown, used, revoked, replaced, expired). */
export async function findInvitation(
  db: Kysely<Database>,
  token: string,
  now: Date,
): Promise<FoundInvitation | null> {
  if (!OPAQUE_TOKEN.test(token)) return null;
  const digest = hashToken(token);
  const r = await withInvitationTransaction(db, digest, (tx) =>
    tx
      .selectFrom('iam.invitations')
      .select(['id', 'tenant_id', 'email', 'invitee_name', 'expires_at'])
      .where('token_digest', '=', digest)
      .where('status', '=', 'INVITED')
      .where('expires_at', '>', now)
      .executeTakeFirst(),
  );
  if (!r) return null;
  return {
    id: r.id,
    tenantId: r.tenant_id,
    email: r.email,
    inviteeName: r.invitee_name,
    expiresAt: r.expires_at,
  };
}

/**
 * Uses an invitation, in its tenant's transaction: membership, roles, status and audit commit
 * together. The token is checked again on the locked row, so it works once even when two
 * requests race. `identity` creates or returns the accepting identity inside the transaction.
 */
export async function consumeInvitation(
  tx: Tx,
  input: {
    invitationId: string;
    token: string;
    now: Date;
    ctx: AuditRequestContext;
    identity: () => Promise<string>;
  },
): Promise<void> {
  const inv = await tx
    .selectFrom('iam.invitations')
    .select(['id', 'invited_by', 'version'])
    .where('id', '=', input.invitationId)
    .where('token_digest', '=', hashToken(input.token))
    .where('status', '=', 'INVITED')
    .where('expires_at', '>', input.now)
    .forUpdate()
    .executeTakeFirst();
  if (!inv) throw new AppError('LINK_INVALID');
  const roles = await rolesOf(tx, inv.id);
  const identityId = await input.identity();
  const actor = { type: 'user', id: identityId } as const;
  const membership = await tx
    .insertInto('iam.memberships')
    .values({ identity_id: identityId })
    .returning('id')
    .executeTakeFirstOrThrow();
  await recordAudit(tx, membershipAuditPolicy, actor, input.ctx, {
    action: 'iam.membership.created',
    targetId: membership.id,
    after: { identity_id: identityId, status: 'ACTIVE' },
    metadata: { reason: 'invitation_accepted' },
  });
  for (const role of roles) {
    await addAssignment(tx, actor, input.ctx, {
      membershipId: membership.id,
      role,
      createdBy: inv.invited_by,
      reason: 'invitation_accepted',
    });
  }
  await tx
    .updateTable('iam.invitations')
    .set({
      status: 'ACCEPTED',
      token_digest: null,
      accepted_by: identityId,
      accepted_at: input.now,
      version: inv.version + 1,
      updated_at: input.now,
    })
    .where('id', '=', inv.id)
    .execute();
  await recordAudit(tx, invitationAuditPolicy, actor, input.ctx, {
    action: 'iam.invitation.accepted',
    targetId: inv.id,
    before: { status: 'INVITED' },
    after: { status: 'ACCEPTED' },
  });
  if (roles.some((r) => r.role_code === 'TO'))
    await activateTenant(tx, actor, input.ctx, input.now);
  if (roles.some((r) => MFA_REQUIRED_ROLES.includes(r.role_code))) {
    await requireEnrollmentNow(tx, identityId);
  }
  await notifyRoleChange(
    tx,
    { correlationId: input.ctx.correlationId, actorId: identityId },
    membership.id,
    roles.map((role) => ({ role, change: 'added' as const })),
  );
}
