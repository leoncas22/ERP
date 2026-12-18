-- Test-only fixture (never a migration). Created by the test harness as app_owner in the
-- isolated integration database. A parent/child pair that follows the tenant-owned table
-- conventions of docs/09-database-design.md §3 exactly, so the integration suite can prove
-- full DML isolation and composite tenant-scoped foreign keys before any business table
-- exists. The production schema gains such pairs from P0.5 (organization units) onward.

create schema rls_probe;
revoke all on schema rls_probe from public;
grant usage on schema rls_probe to app_runtime;

create table rls_probe.parents (
  tenant_id uuid not null references tenancy.tenants (id),
  id        uuid not null default gen_random_uuid(),
  label     text not null,
  primary key (tenant_id, id)
);

create table rls_probe.children (
  tenant_id uuid not null references tenancy.tenants (id),
  id        uuid not null default gen_random_uuid(),
  parent_id uuid not null,
  label     text not null,
  primary key (tenant_id, id),
  constraint children_parent_fkey foreign key (tenant_id, parent_id)
    references rls_probe.parents (tenant_id, id)
);

alter table rls_probe.parents enable row level security;
alter table rls_probe.parents force row level security;
alter table rls_probe.children enable row level security;
alter table rls_probe.children force row level security;

create policy tenant_isolation on rls_probe.parents for all to app_runtime
  using (tenant_id = kernel.current_tenant_id())
  with check (tenant_id = kernel.current_tenant_id());
create policy tenant_isolation on rls_probe.children for all to app_runtime
  using (tenant_id = kernel.current_tenant_id())
  with check (tenant_id = kernel.current_tenant_id());

grant select, insert, update, delete on rls_probe.parents, rls_probe.children to app_runtime;
