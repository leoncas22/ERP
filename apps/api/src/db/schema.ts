import type { ColumnType, Generated } from 'kysely';

/**
 * Kysely table types for the P0.2–P0.3 slices (docs/09-database-design.md §5).
 * Keys are schema-qualified because every module owns its own PostgreSQL schema (08 §4.1).
 */

export type TenantStatus = 'PROVISIONED' | 'ACTIVE' | 'SUSPENDED';
export type LanguageCode = 'en' | 'id';

export interface TenantsTable {
  id: Generated<string>;
  code: string;
  name: string;
  status: Generated<TenantStatus>;
  default_language: Generated<LanguageCode>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type IdempotencyStatus = 'IN_PROGRESS' | 'COMPLETED';

export interface IdempotencyRecordsTable {
  tenant_id: string;
  id: Generated<string>;
  actor_id: string;
  idempotency_key: string;
  request_fingerprint: string;
  status: Generated<IdempotencyStatus>;
  response_status: number | null;
  /** jsonb: written as a JSON string, read back as parsed JSON. */
  response_body: ColumnType<unknown, string | null, string | null>;
  created_at: Generated<Date>;
  completed_at: Date | null;
}

export type AuditActorType = 'user' | 'service';

/** Append-only (0004). Never updated or deleted; `changes`/`metadata` are redacted JSON. */
export interface AuditEventsTable {
  tenant_id: Generated<string>;
  id: Generated<string>;
  occurred_at: Generated<Date>;
  company_id: string | null;
  actor_type: AuditActorType;
  actor_id: string;
  on_behalf_of: string | null;
  support_session_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  correlation_id: string;
  ip: string | null;
  user_agent: string | null;
  changes: ColumnType<unknown, string, never>;
  metadata: ColumnType<unknown, string, never>;
}

export interface Database {
  'tenancy.tenants': TenantsTable;
  'kernel.idempotency_records': IdempotencyRecordsTable;
  'audit.audit_events': AuditEventsTable;
}
