import {
  Logger as GraphileLogger,
  type JobHelpers,
  type Task,
  type TaskList,
} from 'graphile-worker';
import type { Kysely } from 'kysely';
import type { Database } from '../db/schema.js';
import { establishTenantContext, withTenantTransaction } from '../db/tenant-context.js';
import { SERVICE_IDENTITIES, serviceActor } from '../kernel/identity.js';
import { type Logger, sanitizeText } from '../kernel/logging.js';
import { assertTenantWritable } from '../tenancy/management.js';
import {
  type EffectServices,
  type JobDefinition,
  type JobInfo,
  SystemEnvelope,
  type SystemTxJobContext,
  TenantEnvelope,
  type TenantJobContext,
} from './define.js';

/**
 * Worker-side execution (ADR-005, SY-04).
 *
 * For every job: validate the envelope and the job data; for tenant jobs re-establish the
 * tenant context and run the handler inside one tenant transaction (its audit records commit
 * with its changes); log start/outcome with correlation id, job id and attempt — never the
 * payload. A thrown error rolls the transaction back and lets Graphile Worker retry with
 * exponential backoff until `maxAttempts`; the stored error text is sanitized.
 */

export class JobPayloadError extends Error {
  constructor(job: string) {
    super(`job ${job}: payload rejected by schema`);
    this.name = 'JobPayloadError';
  }
}

/** The error handed to Graphile Worker (stored in last_error): sanitized, no stack. */
class JobFailure extends Error {
  constructor(message: string) {
    super(sanitizeText(message).slice(0, 500));
    this.name = 'JobFailure';
    this.stack = `${this.name}: ${this.message}`;
  }
}

export interface JobRuntimeDeps {
  db: Kysely<Database>;
  logger: Logger;
  /** Needed only when the list contains jobs with external effects. */
  effects?: EffectServices;
}

function info(helpers: JobHelpers): JobInfo {
  return {
    id: String(helpers.job.id),
    name: helpers.job.task_identifier,
    attempt: helpers.job.attempts,
    maxAttempts: helpers.job.max_attempts,
  };
}

function issuesOf(error: { issues: { path: PropertyKey[]; code: string }[] }) {
  return error.issues.map((i) => ({ path: i.path.map(String).join('.'), code: i.code }));
}

function wrap(def: JobDefinition, deps: JobRuntimeDeps): Task {
  return async (payload: unknown, helpers: JobHelpers) => {
    const job = info(helpers);
    let log = deps.logger.child({
      job: job.name,
      jobId: job.id,
      attempt: job.attempt,
      maxAttempts: job.maxAttempts,
    });
    const started = performance.now();
    const ms = () => Math.round(performance.now() - started);

    const envelope =
      def.scope === 'system' || def.scope === 'system_effect'
        ? SystemEnvelope.safeParse(payload)
        : TenantEnvelope.safeParse(payload);
    const data = envelope.success ? def.data.safeParse(envelope.data.data) : undefined;
    if (!envelope.success || !data?.success) {
      const issues = !envelope.success
        ? issuesOf(envelope.error)
        : data && !data.success
          ? issuesOf(data.error)
          : [];
      log.error({ issues }, 'job: payload rejected');
      throw new JobFailure(new JobPayloadError(job.name).message);
    }

    const env = envelope.data;
    log = log.child({
      correlationId: env.correlationId,
      ...('tenantId' in env ? { tenantId: env.tenantId } : {}),
    });
    log.info('job: started');
    const effect = async <C>(
      steps: {
        prepare(ctx: C, data: unknown): Promise<unknown>;
        perform(services: EffectServices, prepared: unknown): Promise<void>;
        complete(ctx: C, data: unknown, prepared: unknown): Promise<void>;
      },
      inTransaction: <T>(fn: (ctx: C) => Promise<T>) => Promise<T>,
    ) => {
      if (!deps.effects) throw new Error('external effects are not configured');
      const prepared = await inTransaction((c) => steps.prepare(c, data.data));
      if (prepared === null) {
        log.info('job: nothing to send');
        return;
      }
      await steps.perform(deps.effects, prepared); // no transaction is open here (PC-08)
      await inTransaction((c) => steps.complete(c, data.data, prepared));
    };
    try {
      if (def.scope === 'tenant' || def.scope === 'tenant_effect') {
        const tenantEnv = env as TenantEnvelope;
        const ctx = establishTenantContext(tenantEnv.tenantId, 'system-job');
        const inTenant = <T>(fn: (c: TenantJobContext) => Promise<T>) =>
          withTenantTransaction(deps.db, ctx, async (tx) => {
            if (!def.runsWhenSuspended) await assertTenantWritable(tx); // SY-05
            return fn({
              tx,
              tenantId: tenantEnv.tenantId,
              ...(tenantEnv.companyId ? { companyId: tenantEnv.companyId } : {}),
              correlationId: tenantEnv.correlationId,
              actor: serviceActor(SERVICE_IDENTITIES.jobRuntime, tenantEnv.initiatingActorId),
              logger: log,
              job,
            });
          });
        if (def.scope === 'tenant') await inTenant((c) => def.run(c, data.data));
        else await effect(def, inTenant);
      } else {
        const ctx = {
          correlationId: env.correlationId,
          actor: serviceActor(SERVICE_IDENTITIES.jobRuntime),
          logger: log,
          job,
        };
        const inTransaction = <T>(fn: (c: SystemTxJobContext) => Promise<T>) =>
          deps.db.transaction().execute((tx) => fn({ ...ctx, tx }));
        if (def.scope === 'system') await inTransaction((c) => def.run(c, data.data));
        else await effect(def, inTransaction);
      }
      log.info({ durationMs: ms() }, 'job: completed');
    } catch (error) {
      const final = job.attempt >= job.maxAttempts;
      log[final ? 'error' : 'warn'](
        { err: error, durationMs: ms(), final },
        final ? 'job: failed permanently' : 'job: failed, will retry',
      );
      const message = error instanceof Error ? `${error.name}: ${error.message}` : 'job failed';
      throw new JobFailure(message);
    }
  };
}

/** Builds the Graphile Worker task list. Duplicate names are a programming error. */
export function buildTaskList(jobs: readonly JobDefinition[], deps: JobRuntimeDeps): TaskList {
  const list: TaskList = {};
  for (const def of jobs) {
    if (list[def.name]) throw new Error(`duplicate job name ${def.name}`);
    list[def.name] = wrap(def, deps);
  }
  return list;
}

/**
 * Routes Graphile Worker's own log lines into pino. Its metadata can carry the whole job row
 * (including the payload), so only identifiers and the error are kept.
 */
export function graphileLogger(log: Logger): GraphileLogger {
  return new GraphileLogger((scope) => {
    const scoped = log.child({
      component: 'graphile-worker',
      ...(scope.workerId ? { workerId: scope.workerId } : {}),
      ...(scope.taskIdentifier ? { job: scope.taskIdentifier } : {}),
      ...(scope.jobId ? { jobId: scope.jobId } : {}),
    });
    return (level, message, meta) => {
      const fields = meta && 'error' in meta && meta.error ? { err: meta.error } : {};
      const method = level === 'warning' ? 'warn' : level;
      scoped[method](fields, message);
    };
  });
}
