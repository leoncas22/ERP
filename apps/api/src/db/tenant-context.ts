import { type Kysely, sql, type Transaction } from 'kysely';
import type { Database } from './schema.js';

/**
 * Tenant context and the only gateway to tenant data (ADR-002, 08 §5.4, PC-09).
 *
 * A TenantContext can only be created by trusted server code through
 * `establishTenantContext`. Contexts are recorded in a module-private WeakSet, so a
 * structurally identical object built anywhere else, for example from request JSON,
 * is rejected at runtime as well as at compile time.
 *
 * Who may call `establishTenantContext`:
 * - P0.2: the internal test harness only. No HTTP route creates a tenant context, and no
 *   endpoint lets a client choose one.
 * - Authentication (next P0 subphase): IAM.resolveRequestContext, after verifying an ACTIVE
 *   membership for the session's identity. A client-supplied tenant ID is a selector to
 *   check, never proof (BR-TEN-02, BT-07).
 * - Invitation acceptance (P0.5c): the tenant of the invitation whose token was presented,
 *   read from the stored row (src/db/invitation-context.ts).
 * - Job runtime: the worker, after re-validating the job's stored tenant (SY-01…03).
 */

export type TenantContextSource =
  'internal-harness' | 'verified-membership' | 'system-job' | 'invitation-token';

declare const tenantContextBrand: unique symbol;

export type TenantContext = Readonly<{
  tenantId: string;
  source: TenantContextSource;
}> & { readonly [tenantContextBrand]: true };

export class TenantContextError extends Error {
  constructor(
    readonly code: 'INVALID_TENANT_ID' | 'UNTRUSTED_CONTEXT' | 'TENANT_NOT_FOUND',
    message: string,
  ) {
    super(message);
    this.name = 'TenantContextError';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const issued = new WeakSet<object>();

export function establishTenantContext(
  tenantId: string,
  source: TenantContextSource,
): TenantContext {
  if (typeof tenantId !== 'string' || !UUID.test(tenantId)) {
    throw new TenantContextError('INVALID_TENANT_ID', 'Tenant ID must be a UUID');
  }
  const ctx = Object.freeze({ tenantId: tenantId.toLowerCase(), source });
  issued.add(ctx);
  return ctx as TenantContext;
}

export function isTrustedTenantContext(value: unknown): value is TenantContext {
  return typeof value === 'object' && value !== null && issued.has(value);
}

/**
 * Runs `fn` in one transaction whose tenant context is `ctx`.
 *
 * - The context is set with `set_config('app.tenant_id', id, true)`: transaction-local, so it
 *   is discarded on COMMIT or ROLLBACK and never travels with a pooled connection.
 * - The tenant must exist in the registry, as seen through RLS. An unknown tenant fails
 *   before `fn` runs.
 * - RLS policies compare tenant_id with kernel.current_tenant_id(), which raises when no
 *   context is set (fail closed).
 */
export async function withTenantTransaction<T, DB extends Database = Database>(
  db: Kysely<DB>,
  ctx: TenantContext,
  fn: (tx: Transaction<DB>) => Promise<T>,
): Promise<T> {
  if (!isTrustedTenantContext(ctx)) {
    throw new TenantContextError(
      'UNTRUSTED_CONTEXT',
      'Tenant context was not established by trusted server code',
    );
  }
  return db.transaction().execute(async (tx) => {
    await sql`select set_config('app.tenant_id', ${ctx.tenantId}, true)`.execute(tx);
    const found = await sql<{ id: string }>`
      select id from tenancy.tenants where id = kernel.current_tenant_id()`.execute(tx);
    if (found.rows.length !== 1) {
      throw new TenantContextError('TENANT_NOT_FOUND', 'Tenant does not exist');
    }
    return fn(tx);
  });
}
