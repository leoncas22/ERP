import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import { z } from 'zod';
import { grantOperator } from '../iam/platform-operators.js';
import { SERVICE_IDENTITIES, serviceActor } from '../kernel/identity.js';
import {
  bootstrapDatabase,
  databaseNameFromUrl,
  ROLES,
  type RolePasswords,
  urlForRole,
} from './bootstrap.js';
import { grantJobRuntime, JOB_SCHEMA, migrateJobSchema } from './job-schema.js';
import { migrateToLatest, migrationStatus } from './migrate.js';

/**
 * Database administration CLI (docs/09-database-design.md §6–7).
 *
 *   bootstrap  roles and database grants      (needs DATABASE_ADMIN_URL + DB_*_PASSWORD)
 *   migrate    apply pending migrations       (connects as app_owner): application SQL
 *              migrations, then the Graphile Worker job schema, then runtime grants
 *   setup      bootstrap, then migrate        (used by the Compose "migrate" service)
 *   status     list migrations and when they ran
 *   operator   make someone a platform operator (connects as app_owner; recorded in the
 *              platform audit trail):  operator --email a@example.com --name "Full Name"
 *
 * The owner URL is DATABASE_MIGRATION_URL, or else DATABASE_ADMIN_URL with the user and
 * password replaced by app_owner / DB_OWNER_PASSWORD. Values are never printed.
 */

const url = z.string().refine((v) => /^postgres(ql)?:\/\//.test(v), 'must be a postgres:// URL');
const password = z.string().min(16, 'must be at least 16 characters');

const Env = z.object({
  DATABASE_ADMIN_URL: url.optional(),
  DATABASE_MIGRATION_URL: url.optional(),
  DB_OWNER_PASSWORD: password.optional(),
  DB_RUNTIME_PASSWORD: password.optional(),
  DB_PLATFORM_PASSWORD: password.optional(),
});
type Env = z.infer<typeof Env>;

class CliError extends Error {}

function connect(connectionString: string): Kysely<unknown> {
  const pool = new pg.Pool({
    connectionString,
    max: 1,
    application_name: 'stockwise-db-cli',
  });
  pool.on('error', () => undefined);
  return new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });
}

function need<K extends keyof Env>(env: Env, key: K): NonNullable<Env[K]> {
  const v = env[key];
  if (v === undefined) throw new CliError(`${key} is required for this command`);
  return v;
}

function ownerUrl(env: Env): string {
  if (env.DATABASE_MIGRATION_URL) return env.DATABASE_MIGRATION_URL;
  return urlForRole(need(env, 'DATABASE_ADMIN_URL'), ROLES.owner, need(env, 'DB_OWNER_PASSWORD'));
}

async function withDb<T>(connectionString: string, fn: (db: Kysely<unknown>) => Promise<T>) {
  const db = connect(connectionString);
  try {
    return await fn(db);
  } finally {
    await db.destroy();
  }
}

async function bootstrap(env: Env): Promise<void> {
  const adminUrl = need(env, 'DATABASE_ADMIN_URL');
  const passwords: RolePasswords = {
    owner: need(env, 'DB_OWNER_PASSWORD'),
    runtime: need(env, 'DB_RUNTIME_PASSWORD'),
    platform: need(env, 'DB_PLATFORM_PASSWORD'),
  };
  const database = databaseNameFromUrl(adminUrl);
  await withDb(adminUrl, (db) => bootstrapDatabase(db, database, passwords));
  log(`bootstrap: roles ${Object.values(ROLES).join(', ')} ready; grants applied`);
}

async function migrate(env: Env): Promise<void> {
  const url = ownerUrl(env);
  const applied = await withDb(url, (db) => migrateToLatest(db));
  log(
    applied.length === 0
      ? 'migrate: database is up to date'
      : `migrate: applied ${applied.join(', ')}`,
  );
  await migrateJobSchema(url);
  await withDb(url, (db) => grantJobRuntime(db));
  log(`migrate: job schema ${JOB_SCHEMA} is current; runtime grants applied`);
}

async function status(env: Env): Promise<void> {
  const list = await withDb(ownerUrl(env), (db) => migrationStatus(db));
  for (const m of list) {
    log(`${m.executedAt ? m.executedAt.toISOString() : 'pending                 '}  ${m.name}`);
  }
}

const Operator = z.object({
  email: z
    .string({ error: 'is required' })
    .trim()
    .toLowerCase()
    .max(254)
    .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'must be an email address'),
  name: z.string({ error: 'is required' }).trim().min(1, 'is required').max(120, 'is too long'),
});

/** The only way to create a platform operator (P0.5e): it needs the owner credential. */
async function operator(env: Env, args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: { email: { type: 'string' }, name: { type: 'string' } },
  });
  const input = Operator.safeParse(values);
  if (!input.success) {
    throw new CliError(
      input.error.issues.map((i) => `--${i.path.join('.')} ${i.message}`).join('; '),
    );
  }
  const { email, name } = input.data;
  const result = await withDb(ownerUrl(env), (db) =>
    grantOperator(db, serviceActor(SERVICE_IDENTITIES.operatorCli), {
      email,
      displayName: name,
      correlationId: `operator-cli-${randomUUID()}`,
    }),
  );
  if (!result.granted) {
    log(`operator: ${email} is a platform operator already; nothing changed`);
    return;
  }
  log(
    `operator: ${email} is now a platform operator (${result.account} account). ` +
      'They choose a password with "Forgot your password?" on the sign-in page and set up ' +
      'two-step verification at the first sign-in.',
  );
}

function log(line: string): void {
  process.stdout.write(`${line}\n`);
}

async function main(argv: string[]): Promise<void> {
  const parsed = Env.safeParse(process.env);
  if (!parsed.success) {
    throw new CliError(
      parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  }
  const env = parsed.data;
  switch (argv[0]) {
    case 'bootstrap':
      return bootstrap(env);
    case 'migrate':
      return migrate(env);
    case 'setup':
      await bootstrap(env);
      return migrate(env);
    case 'status':
      return status(env);
    case 'operator':
      return operator(env, argv.slice(1));
    default:
      throw new CliError('usage: cli.js <bootstrap|migrate|setup|status|operator>');
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  // Messages only: driver errors never contain passwords, and URLs are never printed.
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`db: ${message}\n`);
  process.exit(1);
});
