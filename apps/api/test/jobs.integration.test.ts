import { randomBytes, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { runOnce } from 'graphile-worker';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { jobAuditPolicy } from '../src/audit/catalog.js';
import { listAuditForTarget, recordAudit } from '../src/audit/writer.js';
import { createDb, type Database } from '../src/db.js';
import { grantJobRuntime, JOB_SCHEMA, migrateJobSchema } from '../src/db/job-schema.js';
import {
  establishTenantContext,
  type TenantContext,
  withTenantTransaction,
} from '../src/db/tenant-context.js';
import {
  defineSystemJob,
  defineTenantEffectJob,
  defineTenantJob,
  type JobDefinition,
  type SystemJobDefinition,
  type TenantJobDefinition,
} from '../src/jobs/define.js';
import { enqueueSystemJob, enqueueTenantJob, JobEnqueueError } from '../src/jobs/enqueue.js';
import { buildTaskList, graphileLogger } from '../src/jobs/runtime.js';
import { createLogger } from '../src/kernel/logging.js';
import { provisionTenant } from '../src/tenancy/tenant-registry.js';
import { integrationDb, pgFailure, SQLSTATE } from './support/integration.js';

/**
 * Background job runtime against a real PostgreSQL (P0.3.1/P0.3.3; ADR-005, SY-04).
 * Jobs are enqueued and executed exactly as in production: Graphile Worker connected as
 * app_runtime, handlers inside tenant transactions re-established from the envelope.
 */

const it_db = integrationDb();
const synth = (label: string) => `SYNTH-${label}-${randomBytes(8).toString('hex')}`;

interface JobRow {
  id: string;
  task_identifier: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  run_at: Date;
  locked_at: Date | null;
  key: string | null;
}

describe.skipIf(!it_db)('job runtime (real PostgreSQL, Graphile Worker as app_runtime)', () => {
  const cfg = it_db!;
  let platform: Kysely<Database>;
  let runtime: Kysely<Database>;
  let admin: Kysely<Database>;
  let A: TenantContext;
  let B: TenantContext;
  const logLines: string[] = [];
  const log = createLogger(
    { level: 'debug', base: { service: 'it-worker' } },
    new Writable({
      write(chunk: Buffer, _e, cb) {
        logLines.push(chunk.toString('utf8'));
        cb();
      },
    }),
  );

  // Observations made by handlers.
  const seen: {
    job: string;
    tenant: string;
    actor: string;
    onBehalfOf?: string;
    correlationId: string;
    data: unknown;
  }[] = [];
  let flakyFailuresLeft = 0;
  let secretForError = '';

  const recordProbe = defineTenantJob({
    name: 'it.record_probe',
    data: z.object({ targetId: z.uuid() }).strict(),
    run: async (ctx, data) => {
      const t = await sql<{ id: string }>`select kernel.current_tenant_id()::text as id`.execute(
        ctx.tx,
      );
      seen.push({
        job: ctx.job.name,
        tenant: t.rows[0]?.id ?? '',
        actor: ctx.actor.id,
        ...(ctx.actor.type === 'service' && ctx.actor.onBehalfOf
          ? { onBehalfOf: ctx.actor.onBehalfOf }
          : {}),
        correlationId: ctx.correlationId,
        data,
      });
      await recordAudit(
        ctx.tx,
        jobAuditPolicy,
        ctx.actor,
        { correlationId: ctx.correlationId },
        {
          action: 'kernel.job.probe_recorded',
          targetId: data.targetId,
          metadata: { job_name: ctx.job.name, job_id: ctx.job.id, attempt: ctx.job.attempt },
        },
      );
    },
  });

  const flaky = defineTenantJob({
    name: 'it.flaky',
    data: z.object({ targetId: z.uuid() }).strict(),
    maxAttempts: 3,
    run: async (ctx, data) => {
      // The audit record is written first; a failure must roll it back with the attempt.
      await recordAudit(
        ctx.tx,
        jobAuditPolicy,
        ctx.actor,
        { correlationId: ctx.correlationId },
        {
          action: 'kernel.job.flaky_attempted',
          targetId: data.targetId,
          metadata: { attempt: ctx.job.attempt },
        },
      );
      if (flakyFailuresLeft > 0) {
        flakyFailuresLeft -= 1;
        throw new Error('transient failure');
      }
    },
  });

  const alwaysFails = defineTenantJob({
    name: 'it.always_fails',
    data: z.object({}).strict(),
    maxAttempts: 2,
    run: () => Promise.reject(new Error(`upstream rejected token=${secretForError}`)),
  });

  const systemProbe = defineSystemJob({
    name: 'it.system_probe',
    data: z.object({ n: z.number().int() }).strict(),
    run: (ctx, data) => {
      seen.push({
        job: ctx.job.name,
        tenant: '',
        actor: ctx.actor.id,
        correlationId: ctx.correlationId,
        data,
      });
      return Promise.resolve();
    },
  });

  // An effect job: the "send" records what other sessions see while it runs.
  const steps: string[] = [];
  let sendFailuresLeft = 0;
  let nothingToSend = false;
  let duringSend: (() => Promise<void>) | undefined;
  const effect = defineTenantEffectJob({
    name: 'it.effect',
    data: z.object({ targetId: z.uuid() }).strict(),
    maxAttempts: 3,
    prepare: async (ctx, data) => {
      steps.push('prepare');
      if (nothingToSend) return null;
      await recordAudit(
        ctx.tx,
        jobAuditPolicy,
        ctx.actor,
        { correlationId: ctx.correlationId },
        { action: 'kernel.job.effect_prepared', targetId: data.targetId, metadata: {} },
      );
      return { to: 'x@example.test' };
    },
    perform: async (services, prepared) => {
      steps.push('perform');
      await duringSend?.();
      if (sendFailuresLeft > 0) {
        sendFailuresLeft -= 1;
        throw new Error('relay down');
      }
      await services.mail.send({ to: prepared.to, subject: 's', text: 't', html: 'h' });
    },
    complete: (_ctx, _data, prepared) => {
      steps.push(`complete ${prepared.to}`);
      return Promise.resolve();
    },
  });
  const sent: string[] = [];
  let withEffects = true;
  const effects = {
    baseUrl: 'http://localhost:5173',
    mail: {
      send: (m: { to: string }) => {
        sent.push(m.to);
        return Promise.resolve();
      },
    },
  };

  const JOBS: (TenantJobDefinition | SystemJobDefinition)[] = [
    recordProbe,
    flaky,
    alwaysFails,
    systemProbe,
  ];
  const calls = new Map<string, number>();
  const counted = JOBS.map((j) => ({
    ...j,
    run: (ctx: never, data: never) => {
      calls.set(j.name, (calls.get(j.name) ?? 0) + 1);
      return j.run(ctx, data);
    },
  })) as JobDefinition[];

  /** One Graphile Worker pass as app_runtime: runs every runnable job, then returns. */
  const work = async () => {
    await runOnce({
      connectionString: cfg.runtimeUrl,
      schema: JOB_SCHEMA,
      noHandleSignals: true,
      logger: graphileLogger(log),
      taskList: buildTaskList([...counted, effect], {
        db: runtime,
        logger: log,
        ...(withEffects ? { effects } : {}),
      }),
    });
    // Graphile Worker records a failure (fail_job) without awaiting it, so runOnce can resolve
    // just before the row is unlocked and last_error written. Wait until no job of this suite
    // is still locked, i.e. every completion and failure has been persisted.
    await vi.waitFor(
      async () => {
        const r = await sql<{ n: number }>`
          select count(*)::int as n from graphile_worker._private_jobs j
          join graphile_worker._private_tasks t on t.id = j.task_id
          where t.identifier like 'it.%' and j.locked_at is not null`.execute(admin);
        if (r.rows[0]?.n !== 0) throw new Error('jobs still locked');
      },
      { timeout: 10_000, interval: 50 },
    );
  };

  const jobs = async (task: string) =>
    (
      await sql<JobRow>`
        select j.id::text, t.identifier as task_identifier, j.payload, j.attempts, j.max_attempts,
               j.last_error, j.run_at, j.locked_at, j.key
        from graphile_worker._private_jobs j
        join graphile_worker._private_tasks t on t.id = j.task_id
        where t.identifier = ${task} order by j.id`.execute(admin)
    ).rows;

  const makeRunnable = (task: string) =>
    sql`update graphile_worker._private_jobs set run_at = now()
        where task_id = (select id from graphile_worker._private_tasks where identifier = ${task})`.execute(
      admin,
    );

  beforeAll(async () => {
    platform = createDb(cfg.platformUrl, { applicationName: 'it-jobs-platform' });
    runtime = createDb(cfg.runtimeUrl, { applicationName: 'it-jobs-runtime' });
    admin = createDb(cfg.adminUrl, { applicationName: 'it-jobs-admin' });
    const s = randomBytes(3).toString('hex').toUpperCase();
    A = establishTenantContext(
      (await provisionTenant(platform, { code: `JOBA-${s}`, name: 'Jobs A' })).id,
      'internal-harness',
    );
    B = establishTenantContext(
      (await provisionTenant(platform, { code: `JOBB-${s}`, name: 'Jobs B' })).id,
      'internal-harness',
    );
  });

  beforeEach(() => {
    seen.length = 0;
    calls.clear();
  });

  afterAll(async () => {
    await Promise.all([platform, runtime, admin].map((d) => d?.destroy()));
  });

  describe('jobs with an external effect (PC-08)', () => {
    beforeEach(() => {
      steps.length = 0;
      sent.length = 0;
      sendFailuresLeft = 0;
      nothingToSend = false;
      duringSend = undefined;
      withEffects = true;
    });
    const enqueue = async () => {
      const targetId = randomUUID();
      await withTenantTransaction(runtime, A, (tx) =>
        enqueueTenantJob(tx, effect, { targetId }, { correlationId: 'it-effect' }),
      );
      return targetId;
    };

    it('performs the effect after the first transaction commits, then completes', async () => {
      const targetId = await enqueue();
      let committed = 0;
      duringSend = async () => {
        committed = (
          await withTenantTransaction(runtime, A, (tx) =>
            listAuditForTarget(tx, 'kernel.job', targetId),
          )
        ).length;
      };
      await work();
      expect(steps).toEqual(['prepare', 'perform', 'complete x@example.test']);
      expect(committed).toBe(1);
      expect(sent).toEqual(['x@example.test']);
      expect(await jobs('it.effect')).toEqual([]);
    });

    it('a failed effect repeats all steps and completes once', async () => {
      sendFailuresLeft = 1;
      await enqueue();
      await work();
      expect(steps).toEqual(['prepare', 'perform']);
      expect((await jobs('it.effect'))[0]).toMatchObject({ attempts: 1 });
      await makeRunnable('it.effect');
      await work();
      expect(steps.slice(2)).toEqual(['prepare', 'perform', 'complete x@example.test']);
      expect(sent).toHaveLength(1);
    });

    it('does nothing when prepare finds nothing to send, and fails without services', async () => {
      nothingToSend = true;
      await enqueue();
      await work();
      expect(steps).toEqual(['prepare']);
      expect(await jobs('it.effect')).toEqual([]);
      withEffects = false;
      await enqueue();
      await work();
      expect(steps).toEqual(['prepare']);
      expect((await jobs('it.effect'))[0]?.last_error).toContain('not configured');
    });
  });

  describe('schema and role boundaries', () => {
    it('job schema install is idempotent when re-run by the owner', async () => {
      await migrateJobSchema(cfg.ownerUrl);
      const owner = createDb(cfg.ownerUrl, { maxConnections: 1 });
      try {
        await grantJobRuntime(owner);
      } finally {
        await owner.destroy();
      }
      const r = await sql<{ owner: string }>`
        select pg_get_userbyid(nspowner) as owner from pg_namespace where nspname = ${JOB_SCHEMA}`.execute(
        admin,
      );
      expect(r.rows).toEqual([{ owner: 'app_owner' }]);
    });

    it('the runtime role can use the queue but cannot change its structure or migrations', async () => {
      for (const statement of [
        sql`create table graphile_worker.evil (id int)`,
        sql`alter table graphile_worker._private_jobs add column evil int`,
        sql`drop table graphile_worker._private_jobs`,
        sql`insert into graphile_worker.migrations (id) values (999999)`,
        sql`create function graphile_worker.evil() returns int language sql as 'select 1'`,
      ]) {
        const f = await pgFailure(statement.execute(runtime));
        expect(f.code, f.message).toMatch(/^(42501|42P01)$/);
      }
    });

    it('the platform role has no access to the job queue', async () => {
      const f = await pgFailure(sql`select count(*) from graphile_worker.jobs`.execute(platform));
      expect(f.code).toBe(SQLSTATE.insufficientPrivilege);
    });

    it('every relation in the job schema is owned by app_owner', async () => {
      const r = await sql<{ owner: string; n: number }>`
        select pg_get_userbyid(c.relowner) as owner, count(*)::int as n
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${JOB_SCHEMA} group by 1`.execute(admin);
      expect(r.rows.map((x) => x.owner)).toEqual(['app_owner']);
    });
  });

  describe('transactional enqueue', () => {
    it('a job enqueued in a rolled-back transaction does not exist', async () => {
      const targetId = randomUUID();
      await expect(
        withTenantTransaction(runtime, A, async (tx) => {
          await enqueueTenantJob(
            tx,
            recordProbe,
            { targetId },
            { correlationId: 'corr-rollback-1' },
          );
          throw new Error('change failed');
        }),
      ).rejects.toThrow('change failed');
      const rows = await jobs('it.record_probe');
      expect(
        rows.filter((j) => (j.payload.data as { targetId?: string }).targetId === targetId),
      ).toEqual([]);
    });

    it('a committed job persists with an identifier-only envelope; the tenant comes from context', async () => {
      const targetId = randomUUID();
      const initiator = randomUUID();
      const { jobId } = await withTenantTransaction(runtime, A, (tx) =>
        enqueueTenantJob(
          tx,
          recordProbe,
          { targetId },
          { correlationId: 'corr-persist-01', initiatingActorId: initiator },
        ),
      );
      const [row] = (await jobs('it.record_probe')).filter((j) => j.id === jobId);
      expect(row?.payload).toEqual({
        v: 1,
        tenantId: A.tenantId,
        correlationId: 'corr-persist-01',
        initiatingActorId: initiator,
        data: { targetId },
      });
      expect(row?.max_attempts).toBe(5);
      expect(row?.attempts).toBe(0);
      await work();
    });

    it('enqueue requires tenant context and valid data', async () => {
      const noCtx = await pgFailure(
        runtime
          .transaction()
          .execute((tx) =>
            enqueueTenantJob(
              tx,
              recordProbe,
              { targetId: randomUUID() },
              { correlationId: 'corr-noctx-01' },
            ),
          ),
      );
      expect(noCtx.code).toBe(SQLSTATE.insufficientPrivilege);
      const before = (await jobs('it.record_probe')).length;
      const secret = synth('ENQ');
      await expect(
        withTenantTransaction(runtime, A, (tx) =>
          enqueueTenantJob(
            tx,
            recordProbe,
            { targetId: secret },
            {
              correlationId: 'corr-baddata-1',
            },
          ),
        ),
      ).rejects.toSatisfy(
        (e: unknown) =>
          e instanceof JobEnqueueError && e.code === 'INVALID_DATA' && !e.message.includes(secret),
      );
      expect((await jobs('it.record_probe')).length).toBe(before);
    });

    it('job keys are scoped per tenant', async () => {
      const targetId = randomUUID();
      for (const t of [A, B, A]) {
        await withTenantTransaction(runtime, t, (tx) =>
          enqueueTenantJob(
            tx,
            recordProbe,
            { targetId },
            { correlationId: 'corr-jobkey-01', jobKey: 'nightly' },
          ),
        );
      }
      const keyed = (await jobs('it.record_probe')).filter((j) =>
        j.key?.endsWith(':it.record_probe:nightly'),
      );
      expect(keyed.map((j) => j.key).sort()).toEqual(
        [`${A.tenantId}:it.record_probe:nightly`, `${B.tenantId}:it.record_probe:nightly`].sort(),
      );
      await work();
    });
  });

  describe('execution', () => {
    it('runs tenant jobs in their own tenant context and audits under the service identity', async () => {
      const ta = randomUUID();
      const tb = randomUUID();
      const initiator = randomUUID();
      await withTenantTransaction(runtime, A, (tx) =>
        enqueueTenantJob(
          tx,
          recordProbe,
          { targetId: ta },
          { correlationId: 'corr-exec-A-01', initiatingActorId: initiator },
        ),
      );
      await withTenantTransaction(runtime, B, (tx) =>
        enqueueTenantJob(tx, recordProbe, { targetId: tb }, { correlationId: 'corr-exec-B-01' }),
      );
      await work();

      const a = seen.find((s) => (s.data as { targetId: string }).targetId === ta);
      const b = seen.find((s) => (s.data as { targetId: string }).targetId === tb);
      expect(a).toMatchObject({
        tenant: A.tenantId,
        actor: 'system:job-runtime',
        onBehalfOf: initiator,
        correlationId: 'corr-exec-A-01',
      });
      expect(b).toMatchObject({
        tenant: B.tenantId,
        actor: 'system:job-runtime',
        correlationId: 'corr-exec-B-01',
      });
      expect(b?.onBehalfOf).toBeUndefined();

      const [auditA] = await withTenantTransaction(runtime, A, (tx) =>
        listAuditForTarget(tx, 'kernel.job', ta),
      );
      expect(auditA).toMatchObject({
        tenant_id: A.tenantId,
        actor_type: 'service',
        actor_id: 'system:job-runtime',
        on_behalf_of: initiator,
        correlation_id: 'corr-exec-A-01',
        action: 'kernel.job.probe_recorded',
        metadata: { job_name: 'it.record_probe', attempt: 1 },
      });
      expect(
        await withTenantTransaction(runtime, B, (tx) => listAuditForTarget(tx, 'kernel.job', ta)),
      ).toEqual([]);

      const remaining = (await jobs('it.record_probe')).filter((j) =>
        ([ta, tb] as string[]).includes((j.payload.data as { targetId: string }).targetId),
      );
      expect(remaining).toEqual([]); // completed jobs are removed from the queue
    });

    it('runs system jobs under the service identity without tenant context', async () => {
      await enqueueSystemJob(runtime, systemProbe, { n: 7 }, { correlationId: 'corr-system-01' });
      await work();
      expect(seen).toEqual([
        {
          job: 'it.system_probe',
          tenant: '',
          actor: 'system:job-runtime',
          correlationId: 'corr-system-01',
          data: { n: 7 },
        },
      ]);
    });

    it('retries a failed job with backoff; the failed attempt leaves no partial writes', async () => {
      const targetId = randomUUID();
      flakyFailuresLeft = 1;
      await withTenantTransaction(runtime, A, (tx) =>
        enqueueTenantJob(tx, flaky, { targetId }, { correlationId: 'corr-flaky-001' }),
      );
      await work();
      let [row] = (await jobs('it.flaky')).filter(
        (j) => (j.payload.data as { targetId: string }).targetId === targetId,
      );
      expect(row?.attempts).toBe(1);
      expect(row?.max_attempts).toBe(3);
      expect(row?.last_error).toMatch(/transient failure/);
      expect(row?.locked_at).toBeNull();
      expect(row!.run_at.getTime()).toBeGreaterThan(Date.now()); // exponential backoff
      expect(
        await withTenantTransaction(runtime, A, (tx) =>
          listAuditForTarget(tx, 'kernel.job', targetId),
        ),
      ).toEqual([]);

      await work(); // not yet due: nothing runs
      expect(calls.get('it.flaky')).toBe(1);

      await makeRunnable('it.flaky');
      await work();
      expect(calls.get('it.flaky')).toBe(2);
      [row] = (await jobs('it.flaky')).filter(
        (j) => (j.payload.data as { targetId: string }).targetId === targetId,
      );
      expect(row).toBeUndefined();
      const audit = await withTenantTransaction(runtime, A, (tx) =>
        listAuditForTarget(tx, 'kernel.job', targetId),
      );
      expect(audit.map((r) => r.metadata)).toEqual([{ attempt: 2 }]);
    });

    it('stops after maxAttempts and keeps the job for inspection, with a sanitized error', async () => {
      secretForError = synth('ERR');
      await withTenantTransaction(runtime, A, (tx) =>
        enqueueTenantJob(tx, alwaysFails, {}, { correlationId: 'corr-perm-0001' }),
      );
      await work();
      await makeRunnable('it.always_fails');
      await work();
      await makeRunnable('it.always_fails');
      await work(); // exhausted: must not run a third time
      expect(calls.get('it.always_fails')).toBe(2);
      const [row] = await jobs('it.always_fails');
      expect(row?.attempts).toBe(2);
      expect(row?.max_attempts).toBe(2);
      expect(row?.last_error).toContain('[REDACTED]');
      expect(row?.last_error).not.toContain(secretForError);
      const log = logLines.join('');
      expect(log).not.toContain(secretForError);
      expect(log).toContain('job: failed permanently');
    });

    it('rejects malformed payloads without running the handler or logging their content', async () => {
      const secret = synth('PAYLOAD');
      await sql`select graphile_worker.add_job('it.record_probe',
                  json_build_object('v', 1, 'tenantId', ${A.tenantId}::text, 'correlationId', 'corr-bad-00001',
                                    'data', json_build_object('targetId', ${secret}::text), 'password', ${secret}::text),
                  max_attempts => 1)`.execute(admin);
      await work();
      expect(calls.get('it.record_probe') ?? 0).toBe(0);
      const bad = (await jobs('it.record_probe')).filter(
        (j) => j.payload.correlationId === 'corr-bad-00001',
      );
      expect(bad[0]?.last_error).toMatch(/payload rejected by schema/);
      expect(bad[0]?.last_error).not.toContain(secret);
      expect(logLines.join('')).not.toContain(secret);
      expect(logLines.join('')).toContain('job: payload rejected');
    });

    it('fails closed when the envelope names a tenant that does not exist', async () => {
      await sql`select graphile_worker.add_job('it.record_probe',
                  json_build_object('v', 1, 'tenantId', ${randomUUID()}::text, 'correlationId', 'corr-ghost-0001',
                                    'data', json_build_object('targetId', ${randomUUID()}::text)),
                  max_attempts => 1)`.execute(admin);
      await work();
      expect(calls.get('it.record_probe') ?? 0).toBe(0); // the handler never ran
      expect(seen).toEqual([]);
      const [row] = (await jobs('it.record_probe')).filter(
        (j) => j.payload.correlationId === 'corr-ghost-0001',
      );
      expect(row?.last_error).toMatch(/TENANT_NOT_FOUND|tenant/i);
    });
  });
});
