import { type Kysely, sql } from 'kysely';
import pg from 'pg';

/**
 * Database role bootstrap (08 §5.5, docs/09-database-design.md §6).
 *
 * Runs with an administrative connection (a superuser or a role with CREATEROLE), once per
 * environment and again whenever passwords rotate. It is idempotent. It creates the three
 * login roles and the database-level grants. It does NOT create schemas or tables: those
 * belong to the migrations, which run as app_owner.
 *
 * Every role is created NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION, and
 * none is granted membership in another, so the runtime role can never assume the owner.
 */

export const ROLES = {
  owner: 'app_owner',
  runtime: 'app_runtime',
  platform: 'app_platform',
} as const;

export type RoleKey = keyof typeof ROLES;
export type RolePasswords = Record<RoleKey, string>;

const DB_NAME = /^[A-Za-z0-9_]{1,63}$/;

export class BootstrapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BootstrapError';
  }
}

function checkPassword(key: RoleKey, value: string): void {
  // Never echo the value: only the rule that failed.
  if (value.length < 16) throw new BootstrapError(`${key} password must be at least 16 characters`);
  if (value.includes('\0')) throw new BootstrapError(`${key} password contains a NUL character`);
}

/** Creates or updates the roles. Cluster-wide; safe to repeat with the same passwords. */
export async function ensureRoles<DB>(admin: Kysely<DB>, passwords: RolePasswords): Promise<void> {
  for (const key of Object.keys(ROLES) as RoleKey[]) {
    checkPassword(key, passwords[key]);
    const role = pg.escapeIdentifier(ROLES[key]);
    const exists = await sql<{ n: number }>`
      select count(*)::int as n from pg_roles where rolname = ${ROLES[key]}`.execute(admin);
    if (exists.rows[0]?.n === 0) {
      await sql.raw(`create role ${role} login`).execute(admin);
    }
    // DDL cannot take bind parameters; the password is passed as an escaped literal.
    await sql
      .raw(
        `alter role ${role} with login nosuperuser nobypassrls nocreatedb nocreaterole ` +
          `noreplication password ${pg.escapeLiteral(passwords[key])}`,
      )
      .execute(admin);
  }
}

/** Database-level grants for one database. Safe to repeat. */
export async function grantDatabaseAccess<DB>(admin: Kysely<DB>, database: string): Promise<void> {
  if (!DB_NAME.test(database)) throw new BootstrapError('Unsupported database name');
  const dbIdent = pg.escapeIdentifier(database);
  const statements = [
    `revoke all on database ${dbIdent} from public`,
    `grant connect, create, temporary on database ${dbIdent} to ${ROLES.owner}`,
    `grant connect on database ${dbIdent} to ${ROLES.runtime}, ${ROLES.platform}`,
    // PostgreSQL 15+ already denies CREATE on schema public to PUBLIC; repeat it explicitly.
    `revoke create on schema public from public`,
  ];
  for (const s of statements) await sql.raw(s).execute(admin);
}

export async function bootstrapDatabase<DB>(
  admin: Kysely<DB>,
  database: string,
  passwords: RolePasswords,
): Promise<void> {
  await ensureRoles(admin, passwords);
  await grantDatabaseAccess(admin, database);
}

/** Replaces user and password in a postgres:// URL (URL-encoding them correctly). */
export function urlForRole(baseUrl: string, role: string, password: string): string {
  const u = new URL(baseUrl);
  u.username = encodeURIComponent(role);
  u.password = encodeURIComponent(password);
  return u.toString();
}

export function databaseNameFromUrl(url: string): string {
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (!DB_NAME.test(name)) throw new BootstrapError('Unsupported database name in URL');
  return name;
}
