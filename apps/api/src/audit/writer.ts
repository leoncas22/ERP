import { randomUUID } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/schema.js';
import { containsSecretPattern } from '../kernel/classification.js';
import { type Actor, CORRELATION_ID, isServiceIdentity, isUuid } from '../kernel/identity.js';
import { type AuditPolicy, isDefinedAuditPolicy } from './policy.js';
import {
  mergeReports,
  PATTERN_REDACTED,
  redactChanges,
  redactMetadata,
  type RedactionReport,
} from './redact.js';

/**
 * Audit writer (FR-AUD-01/02, 08 §12.5).
 *
 *   - Takes the caller's TRANSACTION, never a pool: the record commits or rolls back with the
 *     change, and a failed audit insert aborts the change (BR-AUD-01).
 *   - The transaction must carry a tenant context (withTenantTransaction); tenant_id is filled
 *     by the database from that context, so callers cannot write into another tenant.
 *   - Only allow-listed, classified, redacted values are persisted (allow-list → classification
 *     → redaction). Request bodies and entity snapshots are never stored as such.
 */

export interface AuditRequestContext {
  /** Server-generated per request or job; ties audit records to logs. */
  correlationId: string;
  ip?: string | null;
  userAgent?: string | null;
}

export interface AuditEvent {
  /** `module.entity.verb`, e.g. `tenancy.tenant.language_changed`. */
  action: string;
  targetId?: string | null;
  companyId?: string | null;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface AuditWriteResult {
  id: string;
  redaction: RedactionReport;
}

export class AuditWriteError extends Error {
  constructor(
    readonly code:
      | 'UNDEFINED_POLICY'
      | 'NOT_IN_TRANSACTION'
      | 'INVALID_ACTOR'
      | 'INVALID_ACTION'
      | 'INVALID_CORRELATION_ID'
      | 'INVALID_COMPANY_ID'
      | 'INVALID_TENANT_ID',
  ) {
    super(`audit: ${code}`);
    this.name = 'AuditWriteError';
  }
}

const ACTION = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,3}$/;
const MAX_USER_AGENT = 512;

export function checkActor(actor: Actor): void {
  if (actor.type === 'user') {
    if (!isUuid(actor.id)) throw new AuditWriteError('INVALID_ACTOR');
    if (actor.supportSessionId !== undefined && !isUuid(actor.supportSessionId)) {
      throw new AuditWriteError('INVALID_ACTOR');
    }
    return;
  }
  if (actor.type !== 'service' || !isServiceIdentity(actor.id)) {
    throw new AuditWriteError('INVALID_ACTOR');
  }
  if (actor.onBehalfOf !== undefined && !isUuid(actor.onBehalfOf)) {
    throw new AuditWriteError('INVALID_ACTOR');
  }
}

/** The checks and the redaction shared by the tenant and the platform audit trail. */
export function prepareAudit(
  tx: { isTransaction: boolean },
  policy: AuditPolicy,
  actor: Actor,
  context: AuditRequestContext,
  event: Pick<AuditEvent, 'action' | 'targetId' | 'before' | 'after' | 'metadata'>,
) {
  if (!isDefinedAuditPolicy(policy)) throw new AuditWriteError('UNDEFINED_POLICY');
  if (!tx.isTransaction) throw new AuditWriteError('NOT_IN_TRANSACTION');
  checkActor(actor);
  if (!ACTION.test(event.action)) throw new AuditWriteError('INVALID_ACTION');
  if (!CORRELATION_ID.test(context.correlationId)) {
    throw new AuditWriteError('INVALID_CORRELATION_ID');
  }
  const diff = redactChanges(policy, event.before, event.after);
  const meta = redactMetadata(policy, event.metadata);
  // Client-controlled text: credential-shaped content is replaced like any other value.
  const userAgent = context.userAgent
    ? containsSecretPattern(context.userAgent)
      ? PATTERN_REDACTED
      : context.userAgent.slice(0, MAX_USER_AGENT)
    : null;
  return {
    // No role needs to read the record back: the id is made here.
    row: {
      id: randomUUID(),
      actor_type: actor.type,
      actor_id: actor.id,
      action: event.action,
      target_type: policy.entityType,
      target_id: event.targetId ?? null,
      correlation_id: context.correlationId,
      ip: context.ip ?? null,
      user_agent: userAgent,
      changes: JSON.stringify(diff.changes),
      metadata: JSON.stringify(meta.metadata),
    },
    redaction: mergeReports(diff.report, meta.report),
  };
}

export async function recordAudit<DB extends Database>(
  tx: Transaction<DB>,
  policy: AuditPolicy,
  actor: Actor,
  context: AuditRequestContext,
  event: AuditEvent,
): Promise<AuditWriteResult> {
  if (event.companyId !== undefined && event.companyId !== null && !isUuid(event.companyId)) {
    throw new AuditWriteError('INVALID_COMPANY_ID');
  }
  const { row, redaction } = prepareAudit(tx, policy, actor, context, event);
  const db = tx as unknown as Transaction<Database>;
  await db
    .insertInto('audit.audit_events')
    .values({
      ...row,
      company_id: event.companyId ?? null,
      on_behalf_of: actor.type === 'service' ? (actor.onBehalfOf ?? null) : null,
      support_session_id: actor.type === 'user' ? (actor.supportSessionId ?? null) : null,
    })
    .execute();
  return { id: row.id, redaction };
}

/** Reads the current tenant's audit trail for one target (no UI yet; used by tests/ops). */
export async function listAuditForTarget<DB extends Database>(
  tx: Transaction<DB>,
  targetType: string,
  targetId: string,
) {
  const db = tx as unknown as Transaction<Database>;
  return db
    .selectFrom('audit.audit_events')
    .selectAll()
    .where('target_type', '=', targetType)
    .where('target_id', '=', targetId)
    .orderBy('occurred_at')
    .orderBy(sql`id`)
    .execute();
}
