import { type Kysely, sql, type Transaction } from 'kysely';
import type { z } from 'zod';
import { JOB_SCHEMA } from '../db/job-schema.js';
import type { Database } from '../db/schema.js';
import { CORRELATION_ID, isUuid } from '../kernel/identity.js';
import type {
  SystemEffectJobDefinition,
  SystemEnvelope,
  SystemJobDefinition,
  TenantEffectJobDefinition,
  TenantEnvelope,
  TenantJobDefinition,
} from './define.js';

/**
 * Transactional enqueue (ADR-005). A tenant job is added with the caller's tenant transaction,
 * so it exists only if the business change commits. The tenant id written into the envelope
 * is read from the transaction's tenant context, never taken from the caller.
 */

export class JobEnqueueError extends Error {
  constructor(
    readonly code: 'NOT_IN_TRANSACTION' | 'INVALID_DATA' | 'INVALID_INPUT' | 'NOT_A_MEMBER',
    readonly job: string,
    readonly issues: { path: string; code: string }[] = [],
  ) {
    super(`enqueue ${job}: ${code}`);
    this.name = 'JobEnqueueError';
  }
}

export interface EnqueueOptions {
  correlationId: string;
  initiatingActorId?: string;
  companyId?: string;
  runAt?: Date;
  /** De-duplication key, scoped to the tenant automatically. */
  jobKey?: string;
}

function validData<S extends z.ZodType>(
  job: { name: string; data: S },
  data: z.input<S>,
): z.output<S> {
  const parsed = job.data.safeParse(data);
  if (!parsed.success) {
    // Issue paths and codes only: never the rejected values.
    throw new JobEnqueueError(
      'INVALID_DATA',
      job.name,
      parsed.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })),
    );
  }
  return parsed.data;
}

async function addJob(
  db: Kysely<Database> | Transaction<Database>,
  name: string,
  payload: object,
  maxAttempts: number,
  runAt: Date | undefined,
  jobKey: string | undefined,
): Promise<string> {
  const schema = sql.id(JOB_SCHEMA);
  const r = await sql<{ id: string }>`
    select (j).id::text as id
    from ${schema}.add_job(
      identifier => ${name},
      payload => ${JSON.stringify(payload)}::json,
      max_attempts => ${maxAttempts}::int,
      run_at => ${runAt ?? null}::timestamptz,
      job_key => ${jobKey ?? null}::text
    ) j`.execute(db);
  const id = r.rows[0]?.id;
  if (!id) throw new Error(`enqueue ${name}: no job returned`);
  return id;
}

export async function enqueueTenantJob<S extends z.ZodType, DB extends Database>(
  tx: Transaction<DB>,
  job: TenantJobDefinition<S> | TenantEffectJobDefinition<S>,
  data: z.input<S>,
  opts: EnqueueOptions,
): Promise<{ jobId: string }> {
  if (!tx.isTransaction) throw new JobEnqueueError('NOT_IN_TRANSACTION', job.name);
  const db = tx as unknown as Transaction<Database>;
  // Fails with 42501 when the transaction has no tenant context.
  const ctx = await sql<{
    tenant_id: string;
  }>`select kernel.current_tenant_id() as tenant_id`.execute(db);
  const tenantId = ctx.rows[0]?.tenant_id;
  if (!tenantId) throw new Error(`enqueue ${job.name}: tenant context unavailable`);
  return addTenantJob(db, job, tenantId, data, opts);
}

/**
 * Adds a tenant job from an identity transaction, where no tenant is selected (a password
 * change concerns every tenant of the person). The database confirms that the identity of
 * the transaction is an ACTIVE member of that tenant; anything else is refused.
 */
export async function enqueueForOwnTenant<S extends z.ZodType>(
  tx: Transaction<Database>,
  job: TenantJobDefinition<S>,
  tenantId: string,
  data: z.input<S>,
  opts: EnqueueOptions,
): Promise<{ jobId: string }> {
  if (!tx.isTransaction) throw new JobEnqueueError('NOT_IN_TRANSACTION', job.name);
  if (!isUuid(tenantId)) throw new JobEnqueueError('INVALID_INPUT', job.name);
  const own = await sql<{
    ok: boolean;
  }>`select iam.is_own_tenant(${tenantId}::uuid) as ok`.execute(tx);
  if (!own.rows[0]?.ok) throw new JobEnqueueError('NOT_A_MEMBER', job.name);
  return addTenantJob(tx, job, tenantId, data, opts);
}

/**
 * Adds a job from a transaction of the platform role, which has no access to the queue. The
 * database function accepts only the few jobs that platform actions need (0010).
 */
export async function enqueuePlatformJob<S extends z.ZodType>(
  tx: Transaction<Database>,
  job: TenantJobDefinition<S> | TenantEffectJobDefinition<S> | SystemJobDefinition<S>,
  tenantId: string | null,
  data: z.input<S>,
  opts: { correlationId: string; initiatingActorId?: string },
): Promise<{ jobId: string }> {
  if (!tx.isTransaction) throw new JobEnqueueError('NOT_IN_TRANSACTION', job.name);
  if ((tenantId === null) !== (job.scope === 'system')) {
    throw new JobEnqueueError('INVALID_INPUT', job.name);
  }
  const envelope = tenantId
    ? tenantEnvelope(job, tenantId, data, opts)
    : systemEnvelope(job, data, opts.correlationId);
  const r = await sql<{ id: string }>`
    select kernel.enqueue_platform_job(
      ${job.name}, ${JSON.stringify(envelope)}::json, ${job.maxAttempts}::int) as id`.execute(tx);
  return { jobId: r.rows[0]!.id };
}

function tenantEnvelope<S extends z.ZodType>(
  job: { name: string; data: S },
  tenantId: string,
  data: z.input<S>,
  opts: Pick<EnqueueOptions, 'correlationId' | 'initiatingActorId' | 'companyId'>,
): TenantEnvelope {
  if (!CORRELATION_ID.test(opts.correlationId))
    throw new JobEnqueueError('INVALID_INPUT', job.name);
  if (opts.initiatingActorId !== undefined && !isUuid(opts.initiatingActorId)) {
    throw new JobEnqueueError('INVALID_INPUT', job.name);
  }
  if (opts.companyId !== undefined && !isUuid(opts.companyId)) {
    throw new JobEnqueueError('INVALID_INPUT', job.name);
  }
  return {
    v: 1,
    tenantId,
    correlationId: opts.correlationId,
    data: validData(job, data),
    ...(opts.companyId ? { companyId: opts.companyId } : {}),
    ...(opts.initiatingActorId ? { initiatingActorId: opts.initiatingActorId } : {}),
  };
}

function systemEnvelope<S extends z.ZodType>(
  job: { name: string; data: S },
  data: z.input<S>,
  correlationId: string,
): SystemEnvelope {
  if (!CORRELATION_ID.test(correlationId)) throw new JobEnqueueError('INVALID_INPUT', job.name);
  return { v: 1, correlationId, data: validData(job, data) };
}

async function addTenantJob<S extends z.ZodType>(
  db: Transaction<Database>,
  job: TenantJobDefinition<S> | TenantEffectJobDefinition<S>,
  tenantId: string,
  data: z.input<S>,
  opts: EnqueueOptions,
): Promise<{ jobId: string }> {
  const envelope = tenantEnvelope(job, tenantId, data, opts);
  const jobKey = opts.jobKey === undefined ? undefined : `${tenantId}:${job.name}:${opts.jobKey}`;
  const jobId = await addJob(db, job.name, envelope, job.maxAttempts, opts.runAt, jobKey);
  return { jobId };
}

export async function enqueueSystemJob<S extends z.ZodType, DB extends Database>(
  db: Kysely<DB> | Transaction<DB>,
  job: SystemJobDefinition<S> | SystemEffectJobDefinition<S>,
  data: z.input<S>,
  opts: { correlationId: string; runAt?: Date; jobKey?: string },
): Promise<{ jobId: string }> {
  const envelope = systemEnvelope(job, data, opts.correlationId);
  const jobKey = opts.jobKey === undefined ? undefined : `system:${job.name}:${opts.jobKey}`;
  const jobId = await addJob(
    db as unknown as Kysely<Database>,
    job.name,
    envelope,
    job.maxAttempts,
    opts.runAt,
    jobKey,
  );
  return { jobId };
}
