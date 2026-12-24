import type { Transaction } from 'kysely';
import { z } from 'zod';
import { invitationAuditPolicy, notificationAuditPolicy } from '../audit/catalog.js';
import { recordAudit } from '../audit/writer.js';
import type { Database } from '../db/schema.js';
import type { Language } from '../i18n/index.js';
import { defineTenantEffectJob, defineTenantJob, type TenantJobContext } from '../jobs/define.js';
import { enqueueTenantJob } from '../jobs/enqueue.js';
import type { MailMessage } from '../notifications/mail.js';
import {
  invitationMessage,
  memberSecurityMessage,
  OWNER_NOTICES,
  type OwnerNotice,
  privilegedRoleMessage,
  tenantStatusMessage,
} from '../notifications/messages.js';
import { hashToken, newOpaqueToken } from './crypto.js';
import type { ScopedRole } from './role-assignments.js';

/**
 * `notification.send` (FR-NOTIF-01, FR-NOTIF-06, FR-IAM-03; PD-05). The payload carries identifiers only;
 * addresses, names and texts are loaded here.
 *
 * The invitation token is created here, just before the email is sent, and only its digest is
 * stored (09 DB-30). So it never exists in a request, a response, the job payload or an audit
 * record. A retry or a resend creates another token, which voids the previous one.
 */

type Tx = Transaction<Database>;

const MemberSecurity = {
  subjectMembershipId: z.uuid(),
  notice: z.enum(OWNER_NOTICES),
  occurredAt: z.iso.datetime(),
};

const TenantStatusChange = {
  change: z.enum(['suspended', 'reactivated']),
  occurredAt: z.iso.datetime(),
};

const Data = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('invitation'),
      invitationId: z.uuid(),
      /** Only the latest send of an invitation is delivered. */
      sendNo: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      kind: z.literal('privileged_role'),
      recipientMembershipId: z.uuid(),
      subjectMembershipId: z.uuid(),
      role: z.enum(['TO', 'TA']),
      change: z.enum(['added', 'removed']),
    })
    .strict(),
  z
    .object({
      kind: z.literal('member_security'),
      recipientMembershipId: z.uuid(),
      ...MemberSecurity,
    })
    .strict(),
  z
    .object({
      kind: z.literal('tenant_status'),
      recipientMembershipId: z.uuid(),
      ...TenantStatusChange,
    })
    .strict(),
]);

interface Prepared {
  message(baseUrl: string): MailMessage;
}

/** Path of the accept screen. The token is the URL fragment: browsers never send it. */
export const invitationLink = (baseUrl: string, token: string) => `${baseUrl}/invitation#${token}`;

async function tenantOf(tx: Tx) {
  return tx
    .selectFrom('tenancy.tenants')
    .select(['name', 'default_language'])
    .executeTakeFirstOrThrow();
}

async function prepareInvitation(
  { tx }: TenantJobContext,
  data: { invitationId: string; sendNo: number },
): Promise<Prepared | null> {
  const inv = await tx
    .selectFrom('iam.invitations')
    .select(['id', 'email', 'message', 'expires_at', 'invited_by'])
    .where('id', '=', data.invitationId)
    .where('status', '=', 'INVITED')
    .where('send_no', '=', data.sendNo)
    .where('expires_at', '>', new Date())
    .forUpdate()
    .executeTakeFirst();
  if (!inv) return null; // revoked, accepted, resent or expired meanwhile
  const inviter = await tx
    .selectFrom('iam.identities')
    .select('display_name')
    .where('id', '=', inv.invited_by)
    .executeTakeFirstOrThrow();
  const known = await tx
    .selectFrom('iam.identities')
    .select('preferred_language')
    .where('email', '=', inv.email)
    .executeTakeFirst();
  const tenant = await tenantOf(tx);
  const token = newOpaqueToken();
  await tx
    .updateTable('iam.invitations')
    .set({ token_digest: hashToken(token) })
    .where('id', '=', inv.id)
    .execute();
  return {
    message: (baseUrl) =>
      invitationMessage({
        to: inv.email,
        language: known?.preferred_language ?? tenant.default_language,
        tenantName: tenant.name,
        inviterName: inviter.display_name,
        note: inv.message,
        link: invitationLink(baseUrl, token),
        expiresAt: inv.expires_at,
      }),
  };
}

async function person(tx: Tx, membershipId: string) {
  return tx
    .selectFrom('iam.memberships as m')
    .innerJoin('iam.identities as i', 'i.id', 'm.identity_id')
    .select(['m.status', 'i.email', 'i.display_name', 'i.preferred_language'])
    .where('m.id', '=', membershipId)
    .executeTakeFirst();
}

async function preparePrivilegedRole(
  { tx }: TenantJobContext,
  data: {
    recipientMembershipId: string;
    subjectMembershipId: string;
    role: 'TO' | 'TA';
    change: 'added' | 'removed';
  },
): Promise<Prepared | null> {
  const to = await person(tx, data.recipientMembershipId);
  const subject = await person(tx, data.subjectMembershipId);
  if (!to || !subject || to.status !== 'ACTIVE') return null;
  const tenant = await tenantOf(tx);
  const language: Language = to.preferred_language;
  return {
    message: () =>
      privilegedRoleMessage({
        to: to.email,
        language,
        tenantName: tenant.name,
        subjectName: subject.display_name,
        role: data.role,
        change: data.change,
        self: data.recipientMembershipId === data.subjectMembershipId,
      }),
  };
}

async function prepareMemberSecurity(
  { tx }: TenantJobContext,
  data: {
    recipientMembershipId: string;
    subjectMembershipId: string;
    notice: OwnerNotice;
    occurredAt: string;
  },
): Promise<Prepared | null> {
  const to = await person(tx, data.recipientMembershipId);
  const subject = await person(tx, data.subjectMembershipId);
  if (!to || !subject || to.status !== 'ACTIVE') return null;
  const tenant = await tenantOf(tx);
  return {
    message: () =>
      memberSecurityMessage({
        to: to.email,
        language: to.preferred_language,
        tenantName: tenant.name,
        subjectName: subject.display_name,
        subjectEmail: subject.email,
        notice: data.notice,
        occurredAt: new Date(data.occurredAt),
      }),
  };
}

async function prepareTenantStatus(
  { tx }: TenantJobContext,
  data: {
    recipientMembershipId: string;
    change: 'suspended' | 'reactivated';
    occurredAt: string;
  },
): Promise<Prepared | null> {
  const to = await person(tx, data.recipientMembershipId);
  if (to?.status !== 'ACTIVE') return null;
  const tenant = await tenantOf(tx);
  return {
    message: () =>
      tenantStatusMessage({
        to: to.email,
        language: to.preferred_language,
        tenantName: tenant.name,
        change: data.change,
        occurredAt: new Date(data.occurredAt),
      }),
  };
}

export const notificationSend = defineTenantEffectJob({
  name: 'notification.send',
  runsWhenSuspended: true,
  data: Data,
  // Backoff e^1 … e^9 seconds: retries for about three and a half hours.
  maxAttempts: 10,
  prepare: (ctx, data) => {
    if (data.kind === 'invitation') return prepareInvitation(ctx, data);
    if (data.kind === 'member_security') return prepareMemberSecurity(ctx, data);
    if (data.kind === 'tenant_status') return prepareTenantStatus(ctx, data);
    return preparePrivilegedRole(ctx, data);
  },
  perform: (services, prepared: Prepared) => services.mail.send(prepared.message(services.baseUrl)),
  async complete(ctx, data) {
    const audit = { correlationId: ctx.correlationId };
    if (data.kind === 'invitation') {
      await ctx.tx
        .updateTable('iam.invitations')
        .set({ last_sent_at: new Date() })
        .where('id', '=', data.invitationId)
        .where('send_no', '=', data.sendNo)
        .execute();
      await recordAudit(ctx.tx, invitationAuditPolicy, ctx.actor, audit, {
        action: 'iam.invitation.email_sent',
        targetId: data.invitationId,
        metadata: { send_no: data.sendNo },
      });
      return;
    }
    await recordAudit(ctx.tx, notificationAuditPolicy, ctx.actor, audit, {
      action: 'iam.notification.email_sent',
      targetId:
        data.kind === 'tenant_status' ? data.recipientMembershipId : data.subjectMembershipId,
      metadata: {
        kind:
          data.kind === 'member_security'
            ? data.notice
            : data.kind === 'tenant_status'
              ? `tenant_${data.change}`
              : data.kind,
        recipient_membership_id: data.recipientMembershipId,
      },
    });
  },
});

async function activeOwners(tx: Tx): Promise<string[]> {
  const rows = await tx
    .selectFrom('iam.role_assignments as r')
    .innerJoin('iam.memberships as m', 'm.id', 'r.membership_id')
    .select('m.id')
    .where('r.role_code', '=', 'TO')
    .where('m.status', '=', 'ACTIVE')
    .execute();
  return rows.map((r) => r.id);
}

/**
 * FR-NOTIF-06: tells the other Owners of one tenant about a security change on a user's
 * account. Queued by notifySecurity (identity-mail.ts), which has no tenant context; here the
 * emails for all Owners are queued in one transaction.
 */
export const ownersSecurityNotice = defineTenantJob({
  name: 'notification.owners',
  runsWhenSuspended: true,
  data: z.object(MemberSecurity).strict(),
  async run(ctx, data) {
    for (const id of await activeOwners(ctx.tx)) {
      if (id === data.subjectMembershipId) continue; // told directly
      await enqueueTenantJob(
        ctx.tx,
        notificationSend,
        { kind: 'member_security', recipientMembershipId: id, ...data },
        { correlationId: ctx.correlationId },
      );
    }
  },
});

/** FR-ORG-04: queued by the platform, which cannot see who the Owners are. */
export const tenantStatusNotice = defineTenantJob({
  name: 'notification.tenant_status',
  runsWhenSuspended: true,
  data: z.object(TenantStatusChange).strict(),
  async run(ctx, data) {
    for (const id of await activeOwners(ctx.tx)) {
      await enqueueTenantJob(
        ctx.tx,
        notificationSend,
        { kind: 'tenant_status', recipientMembershipId: id, ...data },
        { correlationId: ctx.correlationId },
      );
    }
  },
});

/**
 * FR-IAM-03: one email for every Owner or Administrator role that changed, to each ACTIVE
 * Owner and to the person whose role it is.
 */
export async function notifyRoleChange(
  tx: Tx,
  opts: { correlationId: string; actorId: string },
  subjectMembershipId: string,
  changes: readonly { role: ScopedRole; change: 'added' | 'removed' }[],
): Promise<void> {
  const privileged = changes.flatMap(({ role, change }) =>
    role.role_code === 'TO' || role.role_code === 'TA' ? [{ role: role.role_code, change }] : [],
  );
  if (privileged.length === 0) return;
  for (const id of new Set([...(await activeOwners(tx)), subjectMembershipId])) {
    for (const c of privileged) {
      await enqueueTenantJob(
        tx,
        notificationSend,
        { kind: 'privileged_role', recipientMembershipId: id, subjectMembershipId, ...c },
        { correlationId: opts.correlationId, initiatingActorId: opts.actorId },
      );
    }
  }
}
