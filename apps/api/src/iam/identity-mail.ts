import type { Transaction } from 'kysely';
import { z } from 'zod';
import { recordSecurityEvent, type SecurityEvent } from '../audit/security-events.js';
import type { Database } from '../db/schema.js';
import { defineSystemEffectJob, type SystemTxJobContext } from '../jobs/define.js';
import { enqueueForOwnTenant, enqueueSystemJob } from '../jobs/enqueue.js';
import { SERVICE_IDENTITIES } from '../kernel/identity.js';
import type { MailMessage } from '../notifications/mail.js';
import {
  isOwnerNotice,
  passwordResetMessage,
  SECURITY_NOTICES,
  securityMessage,
  type SecurityNotice,
} from '../notifications/messages.js';
import { ownersSecurityNotice } from './notification-job.js';
import { issueResetToken } from './password-reset.js';
import { FORMER_ADDRESS_NOTICE_MS } from './policy.js';
import { holdsPrivilegedRole } from './role-assignments.js';

/**
 * `identity.email` (FR-IAM-09, FR-NOTIF-06): email about a person's own account, which belongs
 * to no tenant. It goes to the verified address in the person's language. The payload holds
 * identifiers, a notice code and a time only; dispatch is recorded in the security audit trail.
 */

const Data = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('password_reset'), requestId: z.uuid() }).strict(),
  z
    .object({
      kind: z.literal('security'),
      identityId: z.uuid(),
      notice: z.enum(SECURITY_NOTICES),
      occurredAt: z.iso.datetime(),
      /** Set for the copy to a previous address: the change that replaced it. */
      emailChangeId: z.uuid().optional(),
    })
    .strict(),
]);

interface Prepared {
  identityId: string;
  message(baseUrl: string): MailMessage;
}

/** Path of the new-password screen. The token is the URL fragment, as for invitations. */
export const passwordResetLink = (baseUrl: string, token: string) =>
  `${baseUrl}/password-reset#${token}`;

const record = (ctx: SystemTxJobContext, event: SecurityEvent) =>
  recordSecurityEvent(
    ctx.tx,
    { type: 'service', id: SERVICE_IDENTITIES.jobRuntime },
    { correlationId: ctx.correlationId },
    event,
  );

async function preparePasswordReset(
  ctx: SystemTxJobContext,
  requestId: string,
): Promise<Prepared | null> {
  const issued = await issueResetToken(ctx.tx, requestId);
  if (issued.kind === 'no_account') {
    // The request itself could not say so; the correlation id leads to its address and IP.
    await record(ctx, {
      action: 'iam.password_reset.not_sent',
      outcome: 'failure',
      metadata: { reason: 'unknown_account' },
    });
  }
  if (issued.kind !== 'issued') return null;
  const { person, token, expiresAt } = issued;
  return {
    identityId: person.id,
    message: (baseUrl) =>
      passwordResetMessage({
        to: person.email,
        language: person.preferred_language,
        link: passwordResetLink(baseUrl, token),
        expiresAt,
      }),
  };
}

async function prepareSecurityNotice(
  { tx }: SystemTxJobContext,
  data: {
    identityId: string;
    notice: SecurityNotice;
    occurredAt: string;
    emailChangeId?: string | undefined;
  },
): Promise<Prepared | null> {
  const person = await tx
    .selectFrom('iam.identities')
    .select(['email', 'preferred_language'])
    .where('id', '=', data.identityId)
    .executeTakeFirst();
  if (!person) return null;
  let to = person.email;
  if (data.emailChangeId) {
    const change = await tx
      .selectFrom('iam.email_changes')
      .select('previous_email')
      .where('id', '=', data.emailChangeId)
      .where('identity_id', '=', data.identityId)
      .executeTakeFirst();
    if (!change) return null;
    to = change.previous_email;
    // The address may be somebody else's account by now. They must not get this.
    const taken = await tx
      .selectFrom('iam.identities')
      .select('id')
      .where('email', '=', to)
      .executeTakeFirst();
    if (taken) return null;
  }
  return {
    identityId: data.identityId,
    message: () =>
      securityMessage({
        to,
        former: data.emailChangeId !== undefined,
        language: person.preferred_language,
        notice: data.notice,
        occurredAt: new Date(data.occurredAt),
      }),
  };
}

export const identityEmail = defineSystemEffectJob({
  name: 'identity.email',
  data: Data,
  // As notification.send: retries for about three and a half hours. A reset link that could
  // not be sent within its 30 minutes is not sent any more.
  maxAttempts: 10,
  prepare: (ctx, data) =>
    data.kind === 'password_reset'
      ? preparePasswordReset(ctx, data.requestId)
      : prepareSecurityNotice(ctx, data),
  perform: (services, prepared: Prepared) => services.mail.send(prepared.message(services.baseUrl)),
  async complete(ctx, data, prepared) {
    await record(ctx, {
      action: 'iam.notification.email_sent',
      outcome: 'success',
      subjectId: prepared.identityId,
      metadata: {
        kind: data.kind === 'security' ? data.notice : data.kind,
        ...(data.kind === 'security' && data.emailChangeId ? { former_address: true } : {}),
      },
    });
  },
});

/**
 * Tells a person about a security change on their account (FR-NOTIF-06), in the transaction of
 * that change. Addresses they had in the last 30 days are told too (MFA-08). The Owners of
 * their tenants are told when the person is privileged or belongs to several tenants (MFA-08),
 * and always when recovery codes are locked (MFA-09) or the address changed (Q-12).
 * Call inside withIdentityTransaction: RLS then shows the person's own memberships only.
 */
export async function notifySecurity(
  tx: Transaction<Database>,
  identityId: string,
  notice: SecurityNotice,
  opts: { correlationId: string; at: Date },
): Promise<void> {
  const occurredAt = opts.at.toISOString();
  const { correlationId } = opts;
  const former = await tx
    .selectFrom('iam.email_changes')
    .select(['id', 'previous_email'])
    .where('identity_id', '=', identityId)
    .where('changed_at', '>', new Date(opts.at.getTime() - FORMER_ADDRESS_NOTICE_MS))
    .execute();
  // One job per address: a mailbox that refuses the email does not hold up the others.
  const changes = new Map(former.map((f) => [f.previous_email, f.id]));
  for (const emailChangeId of [undefined, ...changes.values()]) {
    await enqueueSystemJob(
      tx,
      identityEmail,
      {
        kind: 'security',
        identityId,
        notice,
        occurredAt,
        ...(emailChangeId ? { emailChangeId } : {}),
      },
      { correlationId },
    );
  }
  if (!isOwnerNotice(notice)) return;
  const seats = await tx
    .selectFrom('iam.memberships')
    .select(['id', 'tenant_id'])
    .where('status', '=', 'ACTIVE')
    .execute();
  const always = notice === 'recovery_locked' || notice === 'email_changed';
  if (!always && seats.length < 2 && !(await holdsPrivilegedRole(tx))) return;
  for (const s of seats) {
    await enqueueForOwnTenant(
      tx,
      ownersSecurityNotice,
      s.tenant_id,
      { subjectMembershipId: s.id, notice, occurredAt },
      { correlationId },
    );
  }
}
