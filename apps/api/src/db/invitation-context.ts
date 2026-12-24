import { type Kysely, sql, type Transaction } from 'kysely';
import type { Database } from './schema.js';

/**
 * Invitation context (09 §4.4, §5.13): finds an invitation by the SHA-256 digest of the token
 * someone presented, before any tenant is known. RLS shows only the row with that digest; the
 * tenant then comes from that row, never from the request. Transaction-local like the tenant
 * and identity contexts.
 */
export async function withInvitationTransaction<T>(
  db: Kysely<Database>,
  tokenDigest: Buffer,
  fn: (tx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  if (tokenDigest.length !== 32) throw new Error('invitation digest must be 32 bytes');
  return db.transaction().execute(async (tx) => {
    await sql`select set_config('app.invitation_digest', ${tokenDigest.toString('hex')}, true)`.execute(
      tx,
    );
    return fn(tx);
  });
}
