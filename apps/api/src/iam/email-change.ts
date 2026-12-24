import { type Kysely, sql } from 'kysely';
import { z } from 'zod';
import { identityAuditPolicy } from '../audit/catalog.js';
import { recordPlatformEvent } from '../audit/platform-events.js';
import type { Database } from '../db/schema.js';
import { defineSystemJob } from '../jobs/define.js';
import { enqueuePlatformJob } from '../jobs/enqueue.js';
import { AppError } from '../kernel/errors.js';
import { notifySecurity } from './identity-mail.js';
import type { PlatformCaller } from './owner-invitations.js';
import { platformRoleOf } from './platform-operators.js';
import { revokeIdentitySessions } from './sessions.js';

/**
 * Changing a person's sign-in address (Q-12; FR-MFA-08). Only the platform does this, because
 * the account belongs to the person and may serve several tenants. The previous address is
 * kept in iam.email_changes: it is told about this change and, for 30 days, about every later
 * security change (identity-mail.ts).
 */

const invalid = (field: string, code: string) =>
  new AppError('VALIDATION_FAILED', { fields: [{ field, code }] });

/** Thrown before anything changes; the route records the attempt. */
export class UnknownAccount extends AppError {
  constructor() {
    super('VALIDATION_FAILED', { fields: [{ field: 'currentEmail', code: 'unknown_account' }] });
  }
}

/**
 * Tells the previous and the new address and the Owners of all tenants of the person. The
 * platform role cannot see memberships, so the worker looks the tenants up.
 */
export const emailChanged = defineSystemJob({
  name: 'identity.email_changed',
  data: z.object({ changeId: z.uuid() }).strict(),
  async run({ tx, correlationId }, { changeId }) {
    const change = await tx
      .selectFrom('iam.email_changes')
      .select(['identity_id', 'changed_at'])
      .where('id', '=', changeId)
      .executeTakeFirstOrThrow();
    await sql`select set_config('app.identity_id', ${change.identity_id}, true)`.execute(tx);
    await notifySecurity(tx, change.identity_id, 'email_changed', {
      correlationId,
      at: change.changed_at,
    });
  },
});

export async function changeEmail(
  platformDb: Kysely<Database>,
  caller: PlatformCaller,
  input: { currentEmail: string; newEmail: string; reason: string },
): Promise<void> {
  if (input.currentEmail === input.newEmail) throw invalid('newEmail', 'unchanged');
  await platformDb
    .transaction()
    .execute(async (tx) => {
      const person = await tx
        .selectFrom('iam.identities')
        .select(['id', 'email'])
        .where('email', '=', input.currentEmail)
        .forUpdate()
        .executeTakeFirst();
      if (!person) throw new UnknownAccount();
      // Operators cannot redirect each other's accounts, nor their own.
      if (await platformRoleOf(tx, person.id)) throw new AppError('FORBIDDEN');
      const now = new Date();
      await tx
        .updateTable('iam.identities')
        .set({ email: input.newEmail, updated_at: now })
        .where('id', '=', person.id)
        .execute();
      const change = await tx
        .insertInto('iam.email_changes')
        .values({
          identity_id: person.id,
          previous_email: person.email,
          new_email: input.newEmail,
          changed_by: caller.actor.id,
          changed_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const revoked = await revokeIdentitySessions(tx, person.id, 'email_changed', now);
      await recordPlatformEvent(tx, identityAuditPolicy, caller.actor, caller.ctx, {
        action: 'platform.identity.email_changed',
        targetId: person.id,
        before: { email: person.email },
        after: { email: input.newEmail },
        metadata: { reason: input.reason, sessions_revoked: revoked },
      });
      await enqueuePlatformJob(
        tx,
        emailChanged,
        null,
        { changeId: change.id },
        { correlationId: caller.ctx.correlationId },
      );
    })
    .catch((error: unknown) => {
      const e = error as { code?: unknown; constraint?: unknown };
      if (e.code === '23505' && e.constraint === 'identities_email_key') {
        throw invalid('newEmail', 'duplicate');
      }
      throw error;
    });
}
