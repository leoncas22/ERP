import { Logger, runMigrations } from 'graphile-worker';
import { type Kysely, sql } from 'kysely';
import { ROLES } from './bootstrap.js';

/**
 * Background-job schema (ADR-005, 09 §5.4).
 *
 * Graphile Worker keeps its queue in its own schema and ships its own forward-only
 * migrations. They are applied here, by the migration owner (app_owner), as part of
 * `db:migrate` / the Compose "migrate" service, right after the application migrations.
 * The runtime role then receives data privileges only: it can enqueue, fetch, complete and
 * fail jobs, but cannot create, alter or drop anything. When the schema is current the
 * worker's own startup check only reads `graphile_worker.migrations`.
 *
 * The queue tables are platform infrastructure, not tenant-owned tables: they are not under
 * RLS. Tenant jobs therefore carry identifiers only (tenant id, record ids, correlation id),
 * never business data or secrets, and every tenant job re-establishes its tenant context in
 * the worker before touching tenant data (src/jobs).
 */

export const JOB_SCHEMA = 'graphile_worker';

const silent = new Logger(() => () => undefined);

/** Installs or upgrades the Graphile Worker schema. Must run as the migration owner. */
export async function migrateJobSchema(ownerUrl: string): Promise<void> {
  await runMigrations({ connectionString: ownerUrl, schema: JOB_SCHEMA, logger: silent });
}

/** Idempotent least-privilege grants for the runtime role (re-applied on every migrate). */
export async function grantJobRuntime<DB>(ownerDb: Kysely<DB>): Promise<void> {
  const schema = sql.id(JOB_SCHEMA);
  const runtime = sql.id(ROLES.runtime);
  await sql`revoke all on schema ${schema} from public`.execute(ownerDb);
  await sql`revoke all on all tables in schema ${schema} from public`.execute(ownerDb);
  await sql`revoke all on all functions in schema ${schema} from public`.execute(ownerDb);
  await sql`grant usage on schema ${schema} to ${runtime}`.execute(ownerDb);
  await sql`grant select, insert, update, delete on all tables in schema ${schema} to ${runtime}`.execute(
    ownerDb,
  );
  // The migration ledger is read-only for the runtime: it may detect, never apply, upgrades.
  await sql`revoke insert, update, delete on ${schema}.migrations from ${runtime}`.execute(ownerDb);
  await sql`grant usage, select on all sequences in schema ${schema} to ${runtime}`.execute(
    ownerDb,
  );
  await sql`grant execute on all functions in schema ${schema} to ${runtime}`.execute(ownerDb);
  // Graphile Worker enables RLS on its private tables without policies (deny-all for every
  // non-owner). The runtime role is deliberately not the owner, so it is given an explicit
  // policy on each of them. These tables hold no tenant data columns: tenant isolation for
  // job work is enforced when the handler re-establishes the tenant context.
  await sql`
    do $$
    declare t record;
    begin
      for t in
        select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'graphile_worker' and c.relkind = 'r' and c.relrowsecurity
      loop
        execute format('drop policy if exists runtime_queue_access on graphile_worker.%I', t.relname);
        execute format(
          'create policy runtime_queue_access on graphile_worker.%I for all to app_runtime using (true) with check (true)',
          t.relname);
      end loop;
    end $$`.execute(ownerDb);
}
