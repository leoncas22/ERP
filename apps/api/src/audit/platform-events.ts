import { type Kysely, sql, type SqlBool, type Transaction } from 'kysely';
import type { Database } from '../db/schema.js';
import { type Actor, isUuid } from '../kernel/identity.js';
import type { AuditPolicy } from './policy.js';
import {
  type AuditEvent,
  type AuditRequestContext,
  AuditWriteError,
  type AuditWriteResult,
  prepareAudit,
} from './writer.js';

/**
 * Platform audit trail (PD-03, SD-05; 09 §5.15). Same rules as the tenant trail: written in the
 * transaction of the action, allow-list and redaction first, never changed or removed. It is
 * global and readable with `platform.audit.view` only.
 */

export interface PlatformEvent extends Omit<AuditEvent, 'companyId'> {
  /** `platform.<entity>.<verb>`. */
  action: `platform.${string}`;
  /** The tenant the action was about, if any. */
  tenantId?: string | null;
}

export async function recordPlatformEvent(
  tx: Transaction<Database>,
  policy: AuditPolicy,
  actor: Actor,
  context: AuditRequestContext,
  event: PlatformEvent,
): Promise<AuditWriteResult> {
  const tenantId = event.tenantId ?? null;
  if (tenantId !== null && !isUuid(tenantId)) throw new AuditWriteError('INVALID_TENANT_ID');
  const { row, redaction } = prepareAudit(tx, policy, actor, context, event);
  await tx
    .insertInto('audit.platform_events')
    .values({ ...row, context_tenant_id: tenantId })
    .execute();
  return { id: row.id, redaction };
}

export interface PlatformEventQuery {
  from: Date;
  to: Date;
  limit: number;
  action?: string;
  tenantId?: string;
  /** Position after the last event of the previous page (`position`, id). */
  after?: [string, string];
}

/** Newest first. `position` keeps the microseconds that a JavaScript date would lose. */
export async function listPlatformEvents(platformDb: Kysely<Database>, q: PlatformEventQuery) {
  let query = platformDb
    .selectFrom('audit.platform_events as e')
    .leftJoin('tenancy.tenants as t', 't.id', 'e.context_tenant_id')
    .select([
      'e.id',
      'e.occurred_at',
      'e.actor_type',
      'e.actor_id',
      'e.action',
      'e.target_type',
      'e.target_id',
      'e.correlation_id',
      'e.changes',
      'e.metadata',
      't.id as tenant_id',
      't.code as tenant_code',
      't.name as tenant_name',
      sql<string>`(extract(epoch from e.occurred_at) * 1000000)::bigint::text`.as('position'),
    ])
    .where('e.occurred_at', '>=', q.from)
    .where('e.occurred_at', '<', q.to)
    .orderBy('e.occurred_at', 'desc')
    .orderBy('e.id', 'desc')
    .limit(q.limit);
  if (q.action) query = query.where('e.action', '=', q.action);
  if (q.tenantId) query = query.where('e.context_tenant_id', '=', q.tenantId);
  if (q.after) {
    const [position, id] = q.after;
    query = query.where(
      sql<SqlBool>`(e.occurred_at, e.id) <
        (timestamptz 'epoch' + ${position}::bigint * interval '1 microsecond', ${id}::uuid)`,
    );
  }
  return query.execute();
}
