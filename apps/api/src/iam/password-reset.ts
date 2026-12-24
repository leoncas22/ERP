import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../db/schema.js';
import type { Language } from '../i18n/index.js';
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

/** Looks nothing up: a request does the same work with and without an account (d-1). */
export async function insertResetRequest(tx: Tx, email: string, now: Date): Promise<string> {
  const row = await tx
    .insertInto('iam.password_reset_tokens')
    .values({ email, expires_at: new Date(now.getTime() + PASSWORD_RESET_LIFETIME_MS) })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

const lockedIdentity = (tx: Tx) =>
  tx
    .selectFrom('iam.identities')
    .select(['id', 'email', 'preferred_language'])
    .where('status', '=', 'ACTIVE')
    .forNoKeyUpdate();

export type IssuedReset =
  | {
      kind: 'issued';
      person: { id: string; email: string; preferred_language: Language };
      token: string;
      expiresAt: Date;
    }
  /** Replaced by a newer request, expired, or a reset was completed meanwhile. */
  | { kind: 'obsolete' }
  | { kind: 'no_account' };

/**
 * Creates the token of a request that is about to be emailed. Only the newest link of a
 * person works: older rows go, and a request that is no longer the newest sends nothing.
 */
export async function issueResetToken(tx: Tx, requestId: string): Promise<IssuedReset> {
  const request = await tx
    .selectFrom('iam.password_reset_tokens')
    .select('email')
    .where('id', '=', requestId)
    .executeTakeFirst();
  if (!request) return { kind: 'obsolete' };
  const { email } = request;
  const person = await lockedIdentity(tx).where('email', '=', email).executeTakeFirst();
  if (!person) {
    await tx.deleteFrom('iam.password_reset_tokens').where('id', '=', requestId).execute();
    return { kind: 'no_account' };
  }
  const newest = await tx
    .selectFrom('iam.password_reset_tokens')
    .select(['id', 'expires_at', 'used_at'])
    .where('email', '=', email)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (newest?.id !== requestId || newest.used_at || newest.expires_at <= new Date()) {
    return { kind: 'obsolete' };
  }
  await tx
    .deleteFrom('iam.password_reset_tokens')
    .where('email', '=', email)
    .where('id', '<>', requestId)
    .execute();
  const token = newOpaqueToken();
  await tx
    .updateTable('iam.password_reset_tokens')
    .set({ identity_id: person.id, token_digest: hashToken(token) })
    .where('id', '=', requestId)
    .execute();
  return { kind: 'issued', person, token, expiresAt: newest.expires_at };
}

/** The usable reset behind a token, or null: unknown, used, replaced and expired look alike. */
export async function findReset(db: Kysely<Database>, token: string, now: Date) {
  if (!OPAQUE_TOKEN.test(token)) return null;
  const row = await db
    .selectFrom('iam.password_reset_tokens as r')
    .innerJoin('iam.identities as i', 'i.id', 'r.identity_id')
    .select(['r.id', 'i.id as identityId', 'i.email'])
    .whereRef('i.email', '=', 'r.email') // not after the address of the account has changed
    .where('r.token_digest', '=', hashToken(token))
    .where('r.expires_at', '>', now)
    .where('i.status', '=', 'ACTIVE')
    .executeTakeFirst();
  return row ?? null;
}

/** Uses a link exactly once; false when somebody else was first or it expired meanwhile. */
export async function consumeReset(
  tx: Tx,
  reset: { id: string; identityId: string; email: string },
  token: string,
  now: Date,
): Promise<boolean> {
  const person = await lockedIdentity(tx).where('id', '=', reset.identityId).executeTakeFirst();
  if (person?.email !== reset.email) return false; // gone, or the address has just changed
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
    .where('email', '=', reset.email)
    .where('id', '<>', reset.id)
    .execute();
  return true;
}
