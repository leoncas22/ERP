import type { Kysely, Transaction } from 'kysely';
import type { Database, LanguageCode, TenantStatus } from '../db/schema.js';

/**
 * Tenant registry (FR-ORG-01 data layer; docs/09-database-design.md §5.1).
 *
 * Two access paths, matching the two database roles:
 * - Platform path (app_platform connection): provision tenants and read registry metadata.
 *   P0.2 exposes this path to the internal test harness only. The HTTP command for
 *   platform administrators needs authentication with MFA and `platform.tenant.provision`,
 *   so it arrives with authentication and RBAC.
 * - Tenant path (app_runtime inside withTenantTransaction): read the current tenant's own row.
 */

export interface TenantRecord {
  id: string;
  code: string;
  name: string;
  status: TenantStatus;
  defaultLanguage: LanguageCode;
}

export interface ProvisionTenantInput {
  code: string;
  name: string;
  defaultLanguage?: LanguageCode;
}

const TENANT_CODE = /^[A-Z0-9-]{3,20}$/;

export class TenantValidationError extends Error {
  constructor(readonly field: 'code' | 'name') {
    super(`Invalid tenant ${field}`);
    this.name = 'TenantValidationError';
  }
}

/** Platform path. Creates the tenant in status PROVISIONED (W01). */
export async function provisionTenant(
  platformDb: Kysely<Database>,
  input: ProvisionTenantInput,
): Promise<TenantRecord> {
  if (!TENANT_CODE.test(input.code)) throw new TenantValidationError('code');
  if (input.name.trim().length === 0) throw new TenantValidationError('name');
  const row = await platformDb
    .insertInto('tenancy.tenants')
    .values({
      code: input.code,
      name: input.name.trim(),
      default_language: input.defaultLanguage ?? 'en',
    })
    .returning(['id', 'code', 'name', 'status', 'default_language'])
    .executeTakeFirstOrThrow();
  return toRecord(row);
}

/** Tenant path. Returns only the tenant of the transaction's context (RLS). */
export async function getCurrentTenant(tx: Transaction<Database>): Promise<TenantRecord> {
  const row = await tx
    .selectFrom('tenancy.tenants')
    .select(['id', 'code', 'name', 'status', 'default_language'])
    .executeTakeFirstOrThrow();
  return toRecord(row);
}

function toRecord(row: {
  id: string;
  code: string;
  name: string;
  status: TenantStatus;
  default_language: LanguageCode;
}): TenantRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    status: row.status,
    defaultLanguage: row.default_language,
  };
}
