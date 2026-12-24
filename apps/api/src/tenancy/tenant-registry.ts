import type { Kysely, Transaction } from 'kysely';
import { tenantAuditPolicy } from '../audit/catalog.js';
import { recordPlatformEvent } from '../audit/platform-events.js';
import { type AuditRequestContext, recordAudit } from '../audit/writer.js';
import type { Actor } from '../kernel/identity.js';
import type { Database, LanguageCode, TenantStatus } from '../db/schema.js';

/**
 * Tenant registry (FR-ORG-01 data layer; docs/09-database-design.md §5.1).
 *
 * Two access paths, matching the two database roles:
 * - Platform path (app_platform connection): provision tenants and read registry metadata.
 *   The commands of platform operators are in src/platform.
 * - Tenant path (app_runtime inside withTenantTransaction): read the current tenant's own row,
 *   and activate it when its first Owner accepts.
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

/**
 * PROVISIONED → ACTIVE when the first Owner accepts (FR-ORG-01, DB-35). Does nothing for a
 * tenant that is already active. The database refuses it without an active Owner. Recorded in
 * both trails (W01).
 */
export async function activateTenant(
  tx: Transaction<Database>,
  actor: Actor,
  ctx: AuditRequestContext,
  now: Date,
): Promise<void> {
  const row = await tx
    .updateTable('tenancy.tenants')
    .set({ status: 'ACTIVE', updated_at: now })
    .where('status', '=', 'PROVISIONED')
    .returning('id')
    .executeTakeFirst();
  if (!row) return;
  const change = {
    targetId: row.id,
    before: { status: 'PROVISIONED' },
    after: { status: 'ACTIVE' },
  };
  await recordAudit(tx, tenantAuditPolicy, actor, ctx, {
    action: 'tenancy.tenant.activated',
    ...change,
  });
  await recordPlatformEvent(tx, tenantAuditPolicy, actor, ctx, {
    action: 'platform.tenant.activated',
    tenantId: row.id,
    ...change,
  });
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
