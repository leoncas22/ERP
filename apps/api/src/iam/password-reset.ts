import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../db/schema.js';
import { hashToken, newOpaqueToken, OPAQUE_TOKEN } from './crypto.js';
import { PASSWORD_RESET_LIFETIME_MS } from './policy.js';

/**
 * Password-reset links (P0.5d; FR-IAM-09; 09 §5.14). A request only stores a row and queues
 * the email; the worker creates the token when it sends (identity-mail.ts), as for invitations.
 *
 * The identity row is always locked before its reset rows, here and in the worker, so sending
 * a newer link and using an older one cannot deadlock.
 */

type Tx = Transaction<Database>;

/** Same statement with and without an account, so a request takes the same time (d-1). */
export async function insertResetRequest(
  tx: Tx,
  identityId: string | null,
  now: Date,
): Promise<string> {
  const row = await tx
    .insertInto('iam.password_reset_tokens')
    .values({
      identity_id: identityId,
      expires_at: new Date(now.getTime() + PASSWORD_RESET_LIFETIME_MS),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/** The person behind a request, locked; undefined when the account is not ACTIVE. */
export function lockIdentity(tx: Tx, identityId: string) {
  return tx
    .selectFrom('iam.identities')
    .select(['id', 'email', 'preferred_language'])
    .where('id', '=', identityId)
    .where('status', '=', 'ACTIVE')
    .forNoKeyUpdate()
    .executeTakeFirst();
}

/**
 * Creates the token of a request that is about to be emailed. Only the newest link of a
 * person works: older rows go, and a request that is no longer the newest sends nothing.
 */
export async function issueResetToken(tx: Tx, requestId: string) {
  const request = await tx
    .selectFrom('iam.password_reset_tokens')
    .select('identity_id')
    .where('id', '=', requestId)
    .executeTakeFirst();
  if (!request) return null; // replaced, or a reset was completed meanwhile
  const person = request.identity_id ? await lockIdentity(tx, request.identity_id) : undefined;
  if (!person) {
    await tx.deleteFrom('iam.password_reset_tokens').where('id', '=', requestId).execute();
    return null;
  }
  const newest = await tx
    .selectFrom('iam.password_reset_tokens')
    .select(['id', 'expires_at', 'used_at'])
    .where('identity_id', '=', person.id)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (newest?.id !== requestId || newest.used_at || newest.expires_at <= new Date()) return null;
  await tx
    .deleteFrom('iam.password_reset_tokens')
    .where('identity_id', '=', person.id)
    .where('id', '<>', requestId)
    .execute();
  const token = newOpaqueToken();
  await tx
    .updateTable('iam.password_reset_tokens')
    .set({ token_digest: hashToken(token) })
    .where('id', '=', requestId)
    .execute();
  return { person, token, expiresAt: newest.expires_at };
}

/** The usable reset behind a token, or null: unknown, used, replaced and expired look alike. */
export async function findReset(db: Kysely<Database>, token: string, now: Date) {
  if (!OPAQUE_TOKEN.test(token)) return null;
  const row = await db
    .selectFrom('iam.password_reset_tokens as r')
    .innerJoin('iam.identities as i', 'i.id', 'r.identity_id')
    .select(['r.id', 'i.id as identityId', 'i.email'])
    .where('r.token_digest', '=', hashToken(token))
    .where('r.expires_at', '>', now)
    .where('i.status', '=', 'ACTIVE')
    .executeTakeFirst();
  return row ?? null;
}

/** Uses a link exactly once; false when somebody else was first or it expired meanwhile. */
export async function consumeReset(
  tx: Tx,
  reset: { id: string; identityId: string },
  token: string,
  now: Date,
): Promise<boolean> {
  if (!(await lockIdentity(tx, reset.identityId))) return false;
  const used = await tx
    .updateTable('iam.password_reset_tokens')
    .set({ used_at: now, token_digest: null })
    .where('id', '=', reset.id)
    .where('token_digest', '=', hashToken(token))
    .where('expires_at', '>', now)
    .returning('id')
    .executeTakeFirst();
  if (!used) return false;
  await tx
    .deleteFrom('iam.password_reset_tokens')
    .where('identity_id', '=', reset.identityId)
    .where('id', '<>', reset.id)
    .execute();
  return true;
}
