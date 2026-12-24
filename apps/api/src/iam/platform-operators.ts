import type { Kysely, Transaction } from 'kysely';
import { platformOperatorAuditPolicy } from '../audit/catalog.js';
import { recordPlatformEvent } from '../audit/platform-events.js';
import type { Database, PlatformRoleCode } from '../db/schema.js';
import { type Actor, isUuid } from '../kernel/identity.js';
import { newOpaqueToken } from './crypto.js';
import { hashPassword } from './password.js';
import { revokeIdentitySessions } from './sessions.js';

/**
 * Platform operators (05 §2 PSA; 09 §5.15). They exist apart from tenant users: an operator has
 * no tenant membership and a member cannot become an operator (database triggers, 0010).
 */

type Db = Kysely<Database> | Transaction<Database>;

/** Read on every platform request, so a removed role stops working at once. */
export async function platformRoleOf(db: Db, identityId: string): Promise<PlatformRoleCode | null> {
  const r = await db
    .selectFrom('iam.platform_role_assignments')
    .select('role_code')
    .where('identity_id', '=', identityId)
    .executeTakeFirst();
  return r?.role_code ?? null;
}

export async function isOperatorAddress(db: Db, email: string): Promise<boolean> {
  const r = await db
    .selectFrom('iam.platform_role_assignments as p')
    .innerJoin('iam.identities as i', 'i.id', 'p.identity_id')
    .select('p.id')
    .where('i.email', '=', email)
    .executeTakeFirst();
  return r !== undefined;
}

/** Names of the people behind platform events. */
export async function displayNames(
  platformDb: Kysely<Database>,
  actorIds: readonly string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(actorIds)].filter(isUuid);
  if (ids.length === 0) return new Map();
  const rows = await platformDb
    .selectFrom('iam.identities')
    .select(['id', 'display_name'])
    .where('id', 'in', ids)
    .execute();
  return new Map(rows.map((r) => [r.id, r.display_name]));
}

export class OperatorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OperatorError';
  }
}

export interface GrantedOperator {
  identityId: string;
  account: 'created' | 'existing';
  /** False when the person was an operator already: nothing changed. */
  granted: boolean;
}

/**
 * Makes someone a platform operator. Runs with the owner connection only: no other role may
 * insert the assignment, so there is no way to do this through the API.
 *
 * A new account gets a random password that nobody knows. The person sets their own with
 * "Forgot your password?", and must set up two-step verification at the first sign-in.
 */
export async function grantOperator(
  ownerDb: Kysely<Database>,
  actor: Actor,
  input: { email: string; displayName: string; passwordHash?: string; correlationId: string },
): Promise<GrantedOperator> {
  const passwordHash = input.passwordHash ?? (await hashPassword(newOpaqueToken()));
  return ownerDb
    .transaction()
    .execute(async (tx) => {
      const created = await tx
        .insertInto('iam.identities')
        .values({
          email: input.email,
          display_name: input.displayName,
          password_hash: passwordHash,
        })
        .onConflict((oc) => oc.column('email').doNothing())
        .returning('id')
        .executeTakeFirst();
      const identityId =
        created?.id ??
        (
          await tx
            .selectFrom('iam.identities')
            .select('id')
            .where('email', '=', input.email)
            .executeTakeFirstOrThrow()
        ).id;
      const account = created ? 'created' : 'existing';
      const role = await tx
        .insertInto('iam.platform_role_assignments')
        .values({ identity_id: identityId, role_code: 'PSA' })
        .onConflict((oc) => oc.columns(['identity_id', 'role_code']).doNothing())
        .returning('id')
        .executeTakeFirst();
      if (!role) return { identityId, account, granted: false } as const;
      // An open session was not opened under the stricter rules for operators.
      const revoked = await revokeIdentitySessions(tx, identityId, 'operator_granted', new Date());
      await recordPlatformEvent(
        tx,
        platformOperatorAuditPolicy,
        actor,
        { correlationId: input.correlationId },
        {
          action: 'platform.operator.granted',
          targetId: identityId,
          after: { email: input.email, role_code: 'PSA' },
          metadata: { account, sessions_revoked: revoked },
        },
      );
      return { identityId, account, granted: true } as const;
    })
    .catch((error: unknown) => {
      if ((error as { constraint?: unknown }).constraint === 'platform_operator_not_member') {
        throw new OperatorError(
          'This account belongs to a tenant. An operator needs an account of their own: use another address.',
        );
      }
      throw error;
    });
}
