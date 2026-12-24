import { type Kysely, sql, type SqlBool, type Transaction } from 'kysely';
import { tenantAuditPolicy } from '../audit/catalog.js';
import { recordPlatformEvent } from '../audit/platform-events.js';
import { recordAudit } from '../audit/writer.js';
import type { Database, LanguageCode, TenantStatus } from '../db/schema.js';
import { tenantStatusNotice } from '../iam/notification-job.js';
import {
  inviteOwner,
  openOwnerInvitations,
  type OwnerInput,
  type PlatformCaller,
} from '../iam/owner-invitations.js';
import { enqueuePlatformJob } from '../jobs/enqueue.js';
import { AppError } from '../kernel/errors.js';
import { decodeCursor, encodeCursor } from '../tenancy/management.js';
import { provisionTenant } from '../tenancy/tenant-registry.js';

/**
 * Tenant administration by platform operators (FR-ORG-01, FR-ORG-04; W01, W25; 09 §5.15). Every
 * command runs in one transaction of the app_platform role: the change, the platform audit
 * record and the queued email commit together (SD-05, e-1).
 */

type PlatformDb = Kysely<Database>;
type Tx = Transaction<Database>;

const COLUMNS = ['id', 'code', 'name', 'status', 'default_language', 'created_at'] as const;

interface Row {
  id: string;
  code: string;
  name: string;
  status: TenantStatus;
  default_language: LanguageCode;
  created_at: Date;
}

/** Registry metadata only (BR-TEN-07): nothing here says what a tenant does or who is in it. */
async function views(platformDb: PlatformDb, rows: Row[]) {
  const invitations = await openOwnerInvitations(
    platformDb,
    rows.filter((r) => r.status === 'PROVISIONED').map((r) => r.id),
  );
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    status: r.status,
    defaultLanguage: r.default_language,
    createdAt: r.created_at.toISOString(),
    ownerInvitation: invitations.get(r.id) ?? null,
  }));
}

async function view(platformDb: PlatformDb, id: string) {
  const row = await platformDb
    .selectFrom('tenancy.tenants')
    .select(COLUMNS)
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
  return (await views(platformDb, [row]))[0]!;
}

export async function listTenants(
  platformDb: PlatformDb,
  q: { limit: number; cursor?: string; status?: TenantStatus; search?: string },
) {
  let query = platformDb
    .selectFrom('tenancy.tenants')
    .select(COLUMNS)
    .orderBy('code')
    .orderBy('id')
    .limit(q.limit + 1);
  if (q.status) query = query.where('status', '=', q.status);
  if (q.search) {
    const text = q.search.toLowerCase();
    query = query.where(
      sql<SqlBool>`(position(${text} in lower(code)) > 0 or position(${text} in lower(name)) > 0)`,
    );
  }
  if (q.cursor) {
    const [code, id] = decodeCursor(q.cursor);
    query = query.where(sql<SqlBool>`(code, id) > (${code}, ${id}::uuid)`);
  }
  const rows = await query.execute();
  const page = rows.slice(0, q.limit);
  const last = page.at(-1);
  return {
    items: await views(platformDb, page),
    nextCursor: rows.length > q.limit && last ? encodeCursor(last.code, last.id) : null,
  };
}

/** FR-ORG-01: the tenant and its first Owner's invitation. The unique code refuses a repeat. */
export async function provision(
  platformDb: PlatformDb,
  caller: PlatformCaller,
  input: { code: string; name: string; defaultLanguage: LanguageCode; owner: OwnerInput },
) {
  const id = await platformDb
    .transaction()
    .execute(async (tx) => {
      const tenant = await provisionTenant(tx, input);
      await recordPlatformEvent(tx, tenantAuditPolicy, caller.actor, caller.ctx, {
        action: 'platform.tenant.provisioned',
        targetId: tenant.id,
        tenantId: tenant.id,
        after: {
          code: tenant.code,
          name: tenant.name,
          status: tenant.status,
          default_language: tenant.defaultLanguage,
        },
      });
      await inviteOwner(tx, caller, tenant.id, input.owner);
      return tenant.id;
    })
    .catch((error: unknown) => {
      const e = error as { code?: unknown; constraint?: unknown };
      if (e.code === '23505' && e.constraint === 'tenants_code_key') {
        throw new AppError('VALIDATION_FAILED', { fields: [{ field: 'code', code: 'duplicate' }] });
      }
      throw error;
    });
  return view(platformDb, id);
}

async function lockTenant(tx: Tx, id: string): Promise<Row> {
  const row = await tx
    .selectFrom('tenancy.tenants')
    .select(COLUMNS)
    .where('id', '=', id)
    .forNoKeyUpdate()
    .executeTakeFirst();
  if (!row) throw new AppError('NOT_FOUND');
  return row;
}

/** US-ORG-01 AC4: a new link while nobody has accepted yet, also to a corrected address. */
export async function inviteOwnerAgain(
  platformDb: PlatformDb,
  caller: PlatformCaller,
  tenantId: string,
  owner: OwnerInput,
) {
  await platformDb.transaction().execute(async (tx) => {
    const tenant = await lockTenant(tx, tenantId);
    if (tenant.status !== 'PROVISIONED') throw new AppError('INVALID_STATUS_TRANSITION');
    await inviteOwner(tx, caller, tenantId, owner);
  });
  return view(platformDb, tenantId);
}

const CHANGES = {
  suspended: { from: 'ACTIVE', to: 'SUSPENDED' },
  reactivated: { from: 'SUSPENDED', to: 'ACTIVE' },
} as const;

/**
 * FR-ORG-04 / W25. Locking the tenant row waits for writes in progress, so nothing is written
 * after the suspension (assertTenantWritable). The tenant's own trail shows the change but not
 * the reason, which is the platform's.
 */
export async function changeTenantStatus(
  platformDb: PlatformDb,
  caller: PlatformCaller,
  tenantId: string,
  change: keyof typeof CHANGES,
  input: { reason: string; confirmation: string },
) {
  const { from, to } = CHANGES[change];
  await platformDb.transaction().execute(async (tx) => {
    const tenant = await lockTenant(tx, tenantId);
    if (input.confirmation !== tenant.code) {
      throw new AppError('VALIDATION_FAILED', {
        fields: [{ field: 'confirmation', code: 'mismatch' }],
      });
    }
    if (tenant.status !== from) throw new AppError('INVALID_STATUS_TRANSITION');
    const now = new Date();
    await tx
      .updateTable('tenancy.tenants')
      .set({ status: to, updated_at: now })
      .where('id', '=', tenantId)
      .execute();
    const event = { targetId: tenantId, before: { status: from }, after: { status: to } };
    await recordPlatformEvent(tx, tenantAuditPolicy, caller.actor, caller.ctx, {
      action: `platform.tenant.${change}`,
      tenantId,
      ...event,
      metadata: { reason: input.reason },
    });
    // The only thing the platform writes in a tenant: this record, which it cannot read back.
    await sql`select set_config('app.tenant_id', ${tenantId}, true)`.execute(tx);
    await recordAudit(
      tx,
      tenantAuditPolicy,
      caller.actor,
      { correlationId: caller.ctx.correlationId },
      { action: `tenancy.tenant.${change}`, ...event },
    );
    await enqueuePlatformJob(
      tx,
      tenantStatusNotice,
      tenantId,
      { change, occurredAt: now.toISOString() },
      { correlationId: caller.ctx.correlationId, initiatingActorId: caller.actor.id },
    );
  });
  return view(platformDb, tenantId);
}
