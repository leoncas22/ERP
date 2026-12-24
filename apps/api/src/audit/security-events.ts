import { randomUUID } from 'node:crypto';
import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../db/schema.js';
import { containsSecretPattern } from '../kernel/classification.js';
import {
  CORRELATION_ID,
  isServiceIdentity,
  isUuid,
  type ServiceIdentity,
} from '../kernel/identity.js';
import { defineAuditPolicy, isDefinedAuditPolicy, type AuditPolicy } from './policy.js';
import { PATTERN_REDACTED, redactMetadata, type RedactionReport } from './redact.js';
import type { AuditRequestContext } from './writer.js';

/**
 * Security audit trail (AUD-01 authentication and MFA events, MFA-10, NFR-SEC-04; 09 §5.9).
 *
 * Same data-protection rules as the tenant audit writer (09 §10): the event's metadata passes
 * the allow-list → classification → redaction pipeline; credentials are never recorded, only
 * facts (`method: "recovery_code"`, `sessions_revoked: 3`). The table is append-only and the
 * runtime role can only insert.
 *
 * Success events are written in the same transaction as the change they record; failure
 * events (wrong password, wrong code) are written on their own, because the attempted change
 * never happens.
 */

export type SecurityActor =
  | Readonly<{ type: 'user'; id: string }>
  | Readonly<{ type: 'anonymous' }>
  | Readonly<{ type: 'service'; id: ServiceIdentity }>;

export interface SecurityEvent {
  /** `iam.<entity>.<verb>`, e.g. `iam.session.sign_in`. */
  action: string;
  outcome: 'success' | 'failure';
  /** The identity the event is about (may differ from the actor, e.g. anonymous attempts). */
  subjectId?: string | null;
  /** Tenant the session was working in, when there was one. Never taken from the client. */
  tenantId?: string | null;
  metadata?: Record<string, unknown>;
}

/** The allow-list for every security event (09 §10.4). */
export const securityEventPolicy: AuditPolicy = defineAuditPolicy({
  entityType: 'iam.identity',
  metadata: {
    // Why an attempt failed, as a stable machine code (never the submitted value).
    reason: { classification: 'INTERNAL' },
    // Second-factor method used: "authenticator" | "recovery_code".
    method: { classification: 'INTERNAL' },
    // Session state reached after the step.
    state: { classification: 'INTERNAL' },
    // Counts and flags describing effects.
    sessions_revoked: { classification: 'INTERNAL' },
    codes_remaining: { classification: 'INTERNAL' },
    codes_issued: { classification: 'INTERNAL' },
    rehashed: { classification: 'INTERNAL' },
    // Rate limiter that refused an attempt.
    limiter: { classification: 'INTERNAL' },
    // Which notice was emailed, e.g. "password_changed" (never the address or the link).
    kind: { classification: 'INTERNAL' },
    // The notice went to an address the person had before.
    former_address: { classification: 'INTERNAL' },
    // Masked email of an attempt on an unknown account (RESTRICTED: personal data).
    attempted_email: { classification: 'RESTRICTED', restricted: 'mask' },
  },
});

const ACTION = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,3}$/;
const MAX_USER_AGENT = 512;

export class SecurityEventError extends Error {
  constructor(
    readonly code: 'INVALID_ACTOR' | 'INVALID_ACTION' | 'INVALID_CORRELATION_ID' | 'INVALID_ID',
  ) {
    super(`security audit: ${code}`);
    this.name = 'SecurityEventError';
  }
}

export interface SecurityEventResult {
  id: string;
  redaction: RedactionReport;
}

/** `db` may be a transaction (success events) or the pool (standalone failure events). */
export async function recordSecurityEvent(
  db: Kysely<Database> | Transaction<Database>,
  actor: SecurityActor,
  context: AuditRequestContext,
  event: SecurityEvent,
  policy: AuditPolicy = securityEventPolicy,
): Promise<SecurityEventResult> {
  if (!isDefinedAuditPolicy(policy)) throw new SecurityEventError('INVALID_ACTION');
  if (actor.type === 'user' && !isUuid(actor.id)) throw new SecurityEventError('INVALID_ACTOR');
  if (actor.type === 'service' && !isServiceIdentity(actor.id)) {
    throw new SecurityEventError('INVALID_ACTOR');
  }
  if (!ACTION.test(event.action)) throw new SecurityEventError('INVALID_ACTION');
  if (!CORRELATION_ID.test(context.correlationId)) {
    throw new SecurityEventError('INVALID_CORRELATION_ID');
  }
  for (const id of [event.subjectId, event.tenantId]) {
    if (id !== undefined && id !== null && !isUuid(id)) throw new SecurityEventError('INVALID_ID');
  }

  const meta = redactMetadata(policy, event.metadata);
  const userAgent = context.userAgent
    ? containsSecretPattern(context.userAgent)
      ? PATTERN_REDACTED
      : context.userAgent.slice(0, MAX_USER_AGENT)
    : null;

  // No RETURNING: the runtime role holds INSERT only on this table.
  const id = randomUUID();
  await db
    .insertInto('audit.security_events')
    .values({
      id,
      actor_type: actor.type,
      actor_id: actor.type === 'anonymous' ? null : actor.id,
      action: event.action,
      outcome: event.outcome,
      target_type: policy.entityType,
      target_id: event.subjectId ?? null,
      context_tenant_id: event.tenantId ?? null,
      correlation_id: context.correlationId,
      ip: context.ip ?? null,
      user_agent: userAgent,
      metadata: JSON.stringify(meta.metadata),
    })
    .execute();
  return { id, redaction: meta.report };
}
