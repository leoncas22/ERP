import type { Transaction } from 'kysely';
import { z } from 'zod';
import { invitationAuditPolicy, notificationAuditPolicy } from '../audit/catalog.js';
import { recordAudit } from '../audit/writer.js';
import type { Database } from '../db/schema.js';
import type { Language } from '../i18n/index.js';
import { defineTenantEffectJob, type TenantJobContext } from '../jobs/define.js';
import { enqueueTenantJob } from '../jobs/enqueue.js';
import type { MailMessage } from '../notifications/mail.js';
import { invitationMessage, privilegedRoleMessage } from '../notifications/messages.js';
import { hashToken, newOpaqueToken } from './crypto.js';
import type { ScopedRole } from './role-assignments.js';

/**
 * `notification.send` (FR-NOTIF-01, FR-IAM-03; PD-05). The payload carries identifiers only;
 * addresses, names and texts are loaded here.
 *
 * The invitation token is created here, just before the email is sent, and only its digest is
 * stored (09 DB-30). So it never exists in a request, a response, the job payload or an audit
 * record. A retry or a resend creates another token, which voids the previous one.
 */

type Tx = Transaction<Database>;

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
      }),
  };
}

export const notificationSend = defineTenantEffectJob({
  name: 'notification.send',
  data: Data,
  // Backoff e^1 … e^9 seconds: retries for about three and a half hours.
  maxAttempts: 10,
  prepare: (ctx, data) =>
    data.kind === 'invitation' ? prepareInvitation(ctx, data) : preparePrivilegedRole(ctx, data),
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
      targetId: data.subjectMembershipId,
      metadata: { kind: data.kind, recipient_membership_id: data.recipientMembershipId },
    });
  },
});

/** FR-IAM-03: one email per ACTIVE Owner for every Owner or Administrator role that changed. */
export async function notifyOwners(
  tx: Tx,
  opts: { correlationId: string; actorId: string },
  subjectMembershipId: string,
  changes: readonly { role: ScopedRole; change: 'added' | 'removed' }[],
): Promise<void> {
  const privileged = changes.flatMap(({ role, change }) =>
    role.role_code === 'TO' || role.role_code === 'TA' ? [{ role: role.role_code, change }] : [],
  );
  if (privileged.length === 0) return;
  const owners = await tx
    .selectFrom('iam.role_assignments as r')
    .innerJoin('iam.memberships as m', 'm.id', 'r.membership_id')
    .select('m.id')
    .where('r.role_code', '=', 'TO')
    .where('m.status', '=', 'ACTIVE')
    .execute();
  for (const o of owners) {
    for (const c of privileged) {
      await enqueueTenantJob(
        tx,
        notificationSend,
        { kind: 'privileged_role', recipientMembershipId: o.id, subjectMembershipId, ...c },
        { correlationId: opts.correlationId, initiatingActorId: opts.actorId },
      );
    }
  }
}
