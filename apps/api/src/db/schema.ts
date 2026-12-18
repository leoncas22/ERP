import type { ColumnType, Generated } from 'kysely';

/**
 * Kysely table types for the P0.2 slice (docs/09-database-design.md §5).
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

export interface Database {
  'tenancy.tenants': TenantsTable;
  'kernel.idempotency_records': IdempotencyRecordsTable;
}
