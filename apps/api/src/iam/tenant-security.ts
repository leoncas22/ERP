import { sql, type Transaction } from 'kysely';
import { securitySettingsAuditPolicy } from '../audit/catalog.js';
import { recordAudit } from '../audit/writer.js';
import type { Database } from '../db/schema.js';
import { AppError } from '../kernel/errors.js';
import { type Caller, checkVersion } from '../tenancy/management.js';
import type { Authorizer } from './authorization.js';

/** Tenant-wide security settings (FR-IAM-06; 10 §5.4). */

type Tx = Transaction<Database>;

const view = (r: { mfa_required_all: boolean; version: number }) => ({
  mfaRequiredForAll: r.mfa_required_all,
  version: r.version,
});

/**
 * Locks the tenant's settings row, creating it with the defaults if needed. Role and
 * membership commands take the same lock, so two of them never run at once in a tenant and
 * the last Owner cannot disappear in a race.
 */
export async function lockTenantSecurity(tx: Tx) {
  await tx
    .insertInto('tenancy.tenant_security_settings')
    .values({ mfa_required_all: false })
    .onConflict((oc) => oc.column('tenant_id').doNothing())
    .execute();
  return tx
    .selectFrom('tenancy.tenant_security_settings')
    .select(['mfa_required_all', 'version'])
    .forUpdate()
    .executeTakeFirstOrThrow();
}

export async function readTenantSecurity(tx: Tx, authz: Authorizer) {
  if (!authz.holds('tenant.mfa.policy.manage')) throw new AppError('FORBIDDEN');
  const row = await tx
    .selectFrom('tenancy.tenant_security_settings')
    .select(['mfa_required_all', 'version'])
    .executeTakeFirst();
  return view(row ?? { mfa_required_all: false, version: 1 });
}

/** Turning enforcement on affects each user at their next sign-in (P0.5 plan §4). */
export async function updateTenantSecurity(
  tx: Tx,
  caller: Caller,
  input: { version: number; mfaRequiredForAll: boolean },
) {
  if (!caller.authz.holds('tenant.mfa.policy.manage')) throw new AppError('FORBIDDEN');
  const row = await lockTenantSecurity(tx);
  checkVersion(row, input.version);
  if (row.mfa_required_all === input.mfaRequiredForAll) return view(row);
  const next = await tx
    .updateTable('tenancy.tenant_security_settings')
    .set({
      mfa_required_all: input.mfaRequiredForAll,
      version: row.version + 1,
      updated_at: sql<Date>`now()`,
    })
    .returning(['tenant_id', 'mfa_required_all', 'version'])
    .executeTakeFirstOrThrow();
  await recordAudit(tx, securitySettingsAuditPolicy, caller.actor, caller.ctx, {
    action: 'tenancy.security_settings.updated',
    targetId: next.tenant_id,
    before: { second_factor_for_all: row.mfa_required_all },
    after: { second_factor_for_all: next.mfa_required_all },
  });
  return view(next);
}
