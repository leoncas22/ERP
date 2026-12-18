import { createHash } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/schema.js';
import type { TenantContext } from '../db/tenant-context.js';

/**
 * Idempotency store (SD-06, BR-REL-02, AI-02; 08 §9.1 rule 5).
 *
 * `claimIdempotencyKey` runs inside the command's own tenant transaction. The tenant is
 * taken from the trusted context, never from input. Outcomes:
 * - claimed:     first use of the key. Do the work, then call `completeIdempotencyKey`.
 * - replay:      the key completed earlier with the same request. Return the stored response.
 * - in_progress: the key's first use has not completed (its transaction committed without
 *                completing, which a correct caller never does).
 * - key_reused:  the key was used with a different request payload (AI-02:
 *                IDEMPOTENCY_KEY_REUSED).
 * A concurrent duplicate waits on the unique index until the first transaction finishes,
 * then sees its committed outcome.
 */

export type ClaimResult =
  | { kind: 'claimed'; recordId: string }
  | { kind: 'replay'; responseStatus: number; responseBody: unknown }
  | { kind: 'in_progress' }
  | { kind: 'key_reused' };

export interface ClaimInput {
  actorId: string;
  key: string;
  /** Canonical request representation; only its SHA-256 is stored. */
  request: unknown;
}

export function fingerprint(request: unknown): string {
  return createHash('sha256').update(canonicalJson(request)).digest('hex');
}

/** JSON with object keys sorted, so equal payloads hash equally regardless of key order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export async function claimIdempotencyKey(
  tx: Transaction<Database>,
  ctx: TenantContext,
  input: ClaimInput,
): Promise<ClaimResult> {
  const fp = fingerprint(input.request);
  const inserted = await tx
    .insertInto('kernel.idempotency_records')
    .values({
      tenant_id: ctx.tenantId,
      actor_id: input.actorId,
      idempotency_key: input.key,
      request_fingerprint: fp,
    })
    .onConflict((oc) => oc.columns(['tenant_id', 'actor_id', 'idempotency_key']).doNothing())
    .returning('id')
    .executeTakeFirst();
  if (inserted) return { kind: 'claimed', recordId: inserted.id };

  const existing = await tx
    .selectFrom('kernel.idempotency_records')
    .select(['request_fingerprint', 'status', 'response_status', 'response_body'])
    .where('tenant_id', '=', ctx.tenantId)
    .where('actor_id', '=', input.actorId)
    .where('idempotency_key', '=', input.key)
    .executeTakeFirstOrThrow();
  if (existing.request_fingerprint !== fp) return { kind: 'key_reused' };
  if (existing.status === 'COMPLETED' && existing.response_status !== null) {
    return {
      kind: 'replay',
      responseStatus: existing.response_status,
      responseBody: existing.response_body,
    };
  }
  return { kind: 'in_progress' };
}

export async function completeIdempotencyKey(
  tx: Transaction<Database>,
  ctx: TenantContext,
  recordId: string,
  response: { status: number; body: unknown },
): Promise<void> {
  const result = await tx
    .updateTable('kernel.idempotency_records')
    .set({
      status: 'COMPLETED',
      response_status: response.status,
      response_body: JSON.stringify(response.body ?? null),
      completed_at: sql<Date>`now()`,
    })
    .where('tenant_id', '=', ctx.tenantId)
    .where('id', '=', recordId)
    .where('status', '=', 'IN_PROGRESS')
    .executeTakeFirst();
  if (result.numUpdatedRows !== 1n) {
    throw new Error('Idempotency record not found or already completed');
  }
}
