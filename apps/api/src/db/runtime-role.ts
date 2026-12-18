import { type Kysely, sql } from 'kysely';

/**
 * Startup self-check of the runtime database role (ADR-002 mandatory control,
 * docs/09-database-design.md §6.3). The API refuses to start when its connection could
 * bypass row-level security:
 * - superuser or BYPASSRLS;
 * - owner of any schema or relation outside the system catalogs (owners can disable RLS);
 * - member of any role that is a superuser, has BYPASSRLS or owns such objects.
 */

export interface RuntimeRoleReport {
  role: string;
  superuser: boolean;
  bypassRls: boolean;
  ownedSchemas: number;
  ownedRelations: number;
  privilegedMemberships: string[];
}

export class UnsafeRuntimeRoleError extends Error {
  constructor(readonly violations: string[]) {
    super(`Unsafe runtime database role: ${violations.join('; ')}`);
    this.name = 'UnsafeRuntimeRoleError';
  }
}

const USER_SCHEMA = sql`n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%'`;

export async function inspectRuntimeRole<DB>(db: Kysely<DB>): Promise<RuntimeRoleReport> {
  const self = await sql<{
    role: string;
    superuser: boolean;
    bypass_rls: boolean;
    owned_schemas: number;
    owned_relations: number;
  }>`
    select r.rolname as role,
           r.rolsuper as superuser,
           r.rolbypassrls as bypass_rls,
           (select count(*)::int from pg_namespace n
             where n.nspowner = r.oid and n.nspname <> 'public' and ${USER_SCHEMA}) as owned_schemas,
           (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where c.relowner = r.oid and ${USER_SCHEMA}) as owned_relations
    from pg_roles r where r.rolname = current_user`.execute(db);
  const me = self.rows[0];
  if (!me) throw new Error('current_user not found in pg_roles');

  const memberships = await sql<{ rolname: string }>`
    select r.rolname from pg_roles r
    where r.rolname <> current_user
      and pg_has_role(current_user, r.oid, 'MEMBER')
      and (r.rolsuper or r.rolbypassrls
           or exists (select 1 from pg_namespace n
                      where n.nspowner = r.oid and n.nspname <> 'public' and ${USER_SCHEMA})
           or exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                      where c.relowner = r.oid and ${USER_SCHEMA}))
    order by r.rolname`.execute(db);

  return {
    role: me.role,
    superuser: me.superuser,
    bypassRls: me.bypass_rls,
    ownedSchemas: me.owned_schemas,
    ownedRelations: me.owned_relations,
    privilegedMemberships: memberships.rows.map((r) => r.rolname),
  };
}

export function runtimeRoleViolations(r: RuntimeRoleReport): string[] {
  const v: string[] = [];
  if (r.superuser) v.push('role is a superuser');
  if (r.bypassRls) v.push('role has BYPASSRLS');
  if (r.ownedSchemas > 0) v.push(`role owns ${r.ownedSchemas} schema(s)`);
  if (r.ownedRelations > 0) v.push(`role owns ${r.ownedRelations} table(s) or other relations`);
  if (r.privilegedMemberships.length > 0) {
    v.push(`role is a member of privileged role(s): ${r.privilegedMemberships.join(', ')}`);
  }
  return v;
}

export async function assertRuntimeRoleIsSafe<DB>(db: Kysely<DB>): Promise<RuntimeRoleReport> {
  const report = await inspectRuntimeRole(db);
  const violations = runtimeRoleViolations(report);
  if (violations.length > 0) throw new UnsafeRuntimeRoleError(violations);
  return report;
}
