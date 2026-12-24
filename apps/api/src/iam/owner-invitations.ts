import { type Kysely, sql, type Transaction } from 'kysely';
import { invitationAuditPolicy } from '../audit/catalog.js';
import { recordPlatformEvent } from '../audit/platform-events.js';
import type { AuditRequestContext } from '../audit/writer.js';
import type { Database } from '../db/schema.js';
import { enqueuePlatformJob } from '../jobs/enqueue.js';
import { AppError } from '../kernel/errors.js';
import type { Actor } from '../kernel/identity.js';
import { notificationSend } from './notification-job.js';
import { isOperatorAddress } from './platform-operators.js';
import { INVITATION_LIFETIME_MS } from './policy.js';

/**
 * The first Owner's invitation (FR-ORG-01; W01), issued by the platform while the tenant is
 * PROVISIONED. After acceptance the Owners invite each other (invitations.ts), and row-level
 * security hides every invitation of the tenant from the platform.
 */

type Tx = Transaction<Database>;

export interface PlatformCaller {
  actor: Actor & { type: 'user' };
  ctx: AuditRequestContext;
}

export interface OwnerInput {
  email: string;
  name: string;
}

const COLUMNS = [
  'tenant_id',
  'id',
  'email',
  'invitee_name',
  'expires_at',
  'last_sent_at',
  'send_no',
  'version',
] as const;

export interface OwnerInvitationView {
  email: string;
  name: string | null;
  status: 'INVITED' | 'EXPIRED';
  expiresAt: string;
  lastSentAt: string | null;
}

/** The open Owner invitations of PROVISIONED tenants, by tenant. */
export async function openOwnerInvitations(
  platformDb: Kysely<Database>,
  tenantIds: string[],
): Promise<Map<string, OwnerInvitationView>> {
  if (tenantIds.length === 0) return new Map();
  const rows = await platformDb
    .selectFrom('iam.invitations')
    .select(COLUMNS)
    .where('tenant_id', 'in', tenantIds)
    .where('status', '=', 'INVITED')
    .execute();
  return new Map(
    rows.map((r) => [
      r.tenant_id,
      {
        email: r.email,
        name: r.invitee_name,
        status: r.expires_at.getTime() <= Date.now() ? 'EXPIRED' : 'INVITED',
        expiresAt: r.expires_at.toISOString(),
        lastSentAt: r.last_sent_at?.toISOString() ?? null,
      },
    ]),
  );
}

const queue = (tx: Tx, caller: PlatformCaller, tenantId: string, id: string, sendNo: number) =>
  enqueuePlatformJob(
    tx,
    notificationSend,
    tenantId,
    { kind: 'invitation', invitationId: id, sendNo },
    { correlationId: caller.ctx.correlationId, initiatingActorId: caller.actor.id },
  );

/**
 * Invites the first Owner, or invites again. The same address gets a new link; for another
 * address the open invitation is revoked first, so a mistyped address never keeps a working
 * link. Call with the tenant row locked and PROVISIONED.
 */
export async function inviteOwner(
  tx: Tx,
  caller: PlatformCaller,
  tenantId: string,
  owner: OwnerInput,
): Promise<void> {
  // An operator has no place in a tenant (05 §2); the acceptance would be refused.
  if (await isOperatorAddress(tx, owner.email)) {
    throw new AppError('VALIDATION_FAILED', {
      fields: [{ field: 'ownerEmail', code: 'operator_address' }],
    });
  }
  const record = (action: 'created' | 'resent' | 'revoked', targetId: string, event: object) =>
    recordPlatformEvent(tx, invitationAuditPolicy, caller.actor, caller.ctx, {
      action: `platform.owner_invitation.${action}`,
      targetId,
      tenantId,
      ...event,
    });
  const expires = new Date(Date.now() + INVITATION_LIFETIME_MS);
  const open = await tx
    .selectFrom('iam.invitations')
    .select(COLUMNS)
    .where('tenant_id', '=', tenantId)
    .where('status', '=', 'INVITED')
    .forUpdate()
    .execute();

  for (const inv of open) {
    const same = inv.email === owner.email;
    const sendNo = inv.send_no + 1;
    await tx
      .updateTable('iam.invitations')
      .set({
        token_digest: null,
        version: inv.version + 1,
        updated_at: sql<Date>`now()`,
        ...(same
          ? {
              invitee_name: owner.name,
              expires_at: expires,
              send_no: sendNo,
              last_sent_at: null,
            }
          : { status: 'REVOKED' as const }),
      })
      .where('tenant_id', '=', tenantId)
      .where('id', '=', inv.id)
      .execute();
    if (same) {
      await record('resent', inv.id, {
        before: { expires_at: inv.expires_at },
        after: { expires_at: expires },
        metadata: { send_no: sendNo },
      });
      await queue(tx, caller, tenantId, inv.id, sendNo);
      return;
    }
    await record('revoked', inv.id, {
      before: { status: 'INVITED' },
      after: { status: 'REVOKED' },
      metadata: { reason: 'other_address' },
    });
  }

  const row = await tx
    .insertInto('iam.invitations')
    .values({
      tenant_id: tenantId,
      email: owner.email,
      invitee_name: owner.name,
      expires_at: expires,
      invited_by: caller.actor.id,
    })
    .returning(['id', 'send_no'])
    .executeTakeFirstOrThrow();
  await tx
    .insertInto('iam.invitation_roles')
    .values({ tenant_id: tenantId, invitation_id: row.id, role_code: 'TO', scope_level: 'T' })
    .execute();
  await record('created', row.id, {
    after: { email: owner.email, status: 'INVITED', requested_roles: 'TO:T:', expires_at: expires },
  });
  await queue(tx, caller, tenantId, row.id, row.send_no);
}
