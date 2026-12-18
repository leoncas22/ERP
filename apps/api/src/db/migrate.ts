import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Kysely, sql } from 'kysely';
import {
  type Migration,
  type MigrationProvider,
  type MigrationResultSet,
  Migrator,
} from 'kysely/migration';

/**
 * Versioned, forward-only SQL migrations (ADR-009, docs/09-database-design.md §7).
 *
 * Files live in apps/api/migrations as NNNN_snake_case.sql and are applied in name order
 * by Kysely's migrator, connected as the migration owner (app_owner). All pending
 * migrations of one run execute in a single transaction: a failure rolls the whole batch
 * back. There are no down migrations; a mistake is corrected by a new migration.
 */

/** apps/api/migrations, from both src/db (tsx, tests) and dist/db (compiled). */
export const MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../migrations');

export const MIGRATION_TABLE_SCHEMA = 'migration';
const FILE_PATTERN = /^(\d{4}_[a-z0-9_]+)\.sql$/;

export class ForwardOnlyMigrationError extends Error {
  constructor(readonly migration: string) {
    super(
      `Migrations are forward-only; ${migration} cannot be rolled back. Write a new migration.`,
    );
    this.name = 'ForwardOnlyMigrationError';
  }
}

export class SqlFileMigrationProvider implements MigrationProvider {
  constructor(private readonly dir: string = MIGRATIONS_DIR) {}

  async getMigrations(): Promise<Record<string, Migration>> {
    const files = (await readdir(this.dir)).filter((f) => f.endsWith('.sql')).sort();
    const migrations: Record<string, Migration> = {};
    for (const file of files) {
      const name = FILE_PATTERN.exec(file)?.[1];
      if (!name) throw new Error(`Migration file name must match NNNN_snake_case.sql: ${file}`);
      const text = await readFile(join(this.dir, file), 'utf8');
      migrations[name] = {
        // Executed without parameters, so node-postgres uses the simple query protocol,
        // which accepts several statements and dollar-quoted function bodies.
        up: async (db) => {
          await sql.raw(text).execute(db);
        },
        // Forward-only (ADR-009): an attempted rollback fails loudly instead of being a
        // silent no-op, and the migration stays recorded as applied.
        down: () => {
          throw new ForwardOnlyMigrationError(name);
        },
      };
    }
    return migrations;
  }
}

export function createMigrator<DB>(db: Kysely<DB>, provider?: MigrationProvider): Migrator {
  return new Migrator({
    db,
    provider: provider ?? new SqlFileMigrationProvider(),
    migrationTableSchema: MIGRATION_TABLE_SCHEMA,
  });
}

export class MigrationError extends Error {
  constructor(
    readonly results: MigrationResultSet['results'],
    override readonly cause: unknown,
  ) {
    super(`Migration failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'MigrationError';
  }
}

function unwrap(set: MigrationResultSet): NonNullable<MigrationResultSet['results']> {
  if (set.error) throw new MigrationError(set.results, set.error);
  return set.results ?? [];
}

/** Applies every pending migration. Returns the names applied in this run. */
export async function migrateToLatest<DB>(
  db: Kysely<DB>,
  provider?: MigrationProvider,
): Promise<string[]> {
  const results = unwrap(await createMigrator(db, provider).migrateToLatest());
  return results.filter((r) => r.status === 'Success').map((r) => r.migrationName);
}

/** Applies pending migrations up to and including `target` (upgrade tests). */
export async function migrateUpTo<DB>(
  db: Kysely<DB>,
  target: string,
  provider?: MigrationProvider,
): Promise<string[]> {
  const results = unwrap(await createMigrator(db, provider).migrateTo(target));
  return results.filter((r) => r.status === 'Success').map((r) => r.migrationName);
}

export async function migrationStatus<DB>(
  db: Kysely<DB>,
  provider?: MigrationProvider,
): Promise<{ name: string; executedAt: Date | undefined }[]> {
  const list = await createMigrator(db, provider).getMigrations();
  return list.map((m) => ({ name: m.name, executedAt: m.executedAt }));
}
