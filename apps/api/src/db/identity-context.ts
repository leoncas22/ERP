import { type Kysely, sql, type Transaction } from 'kysely';
import { isUuid } from '../kernel/identity.js';
import type { Database } from './schema.js';

/**
 * Identity context (09 §4.4): the signed-in identity of a transaction, used by the RLS policy
 * that lets a user list their own memberships before any tenant is selected.
 *
 * Only the authentication layer calls this, with the identity id of a session it has just
 * validated from the session cookie. No request field is ever used as an identity id.
 * Like the tenant context, the setting is transaction-local (set_config(..., true)).
 */
export async function withIdentityTransaction<T>(
  db: Kysely<Database>,
  identityId: string,
  fn: (tx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  if (!isUuid(identityId)) throw new Error('identity id must be a UUID');
  return db.transaction().execute(async (tx) => {
    await sql`select set_config('app.identity_id', ${identityId}, true)`.execute(tx);
    return fn(tx);
  });
}
