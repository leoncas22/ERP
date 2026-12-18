-- 0001 · Foundation: module schemas and the tenant-context primitive (P0.2, 09 §4).
--
-- Runs as the migration owner (app_owner). The roles app_runtime and app_platform are
-- created beforehand by the admin bootstrap (src/db/bootstrap.ts); they own nothing.
-- Forward-only (ADR-009): fixes are new migrations, never edits to applied ones.

create schema kernel;   -- shared kernel: tenant-context function, idempotency records
create schema tenancy;  -- Tenancy & Organization module: tenant registry

revoke all on schema kernel, tenancy from public;
grant usage on schema kernel, tenancy to app_runtime, app_platform;

-- The current tenant, from the transaction-local setting app.tenant_id that
-- withTenantTransaction sets with set_config(..., true). Missing or empty context raises
-- an error (fail closed) instead of returning NULL, so a forgotten context is loud.
-- A malformed value fails the uuid cast, which also raises.
create function kernel.current_tenant_id() returns uuid
  language plpgsql
  stable
  parallel safe
  set search_path = pg_catalog
as $$
declare
  v text := current_setting('app.tenant_id', true);
begin
  if v is null or v = '' then
    raise exception 'tenant context is not set'
      using errcode = '42501',
            hint = 'Tenant data is only accessible inside withTenantTransaction.';
  end if;
  return v::uuid;
end
$$;

revoke all on function kernel.current_tenant_id() from public;
grant execute on function kernel.current_tenant_id() to app_runtime;
