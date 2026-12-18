-- 0002 · Tenant registry (FR-ORG-01, W01, W25; 09 §5.1).
--
-- A global table: it is the root every tenant-owned row references. It holds registry
-- metadata only, never business data (BR-TEN-07).
--   app_runtime  sees only the row of the tenant in its transaction context.
--   app_platform manages the registry (provisioning, status) and has no access to
--                tenant-owned tables.

create table tenancy.tenants (
  id               uuid        not null default gen_random_uuid(),
  code             text        not null,
  name             text        not null,
  status           text        not null default 'PROVISIONED',
  default_language text        not null default 'en',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint tenants_pkey primary key (id),
  constraint tenants_code_key unique (code),
  constraint tenants_code_format check (code ~ '^[A-Z0-9-]{3,20}$'),
  constraint tenants_name_not_blank check (char_length(btrim(name)) > 0),
  -- CLOSED (ORG-08) is LATER; it is added by the migration that implements it.
  constraint tenants_status_check check (status in ('PROVISIONED', 'ACTIVE', 'SUSPENDED')),
  constraint tenants_default_language_check check (default_language in ('en', 'id'))
);

alter table tenancy.tenants enable row level security;
alter table tenancy.tenants force row level security;

create policy tenants_runtime_own_row on tenancy.tenants
  for select to app_runtime
  using (id = kernel.current_tenant_id());

create policy tenants_platform_registry on tenancy.tenants
  for all to app_platform
  using (true)
  with check (true);

grant select on tenancy.tenants to app_runtime;
grant select, insert, update on tenancy.tenants to app_platform;
