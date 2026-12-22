-- 0006 · Organization units and role assignments (P0.5a; 09 §5.10–5.11; FR-ORG-02/07,
-- FR-IAM-03/04/06; 05 §1–§2; strategy §8.6 DB-14…DB-19).
--
--   * companies, branches, business units and warehouse records are tenant-owned (T-1…T-6);
--     branches, business units and warehouses are company-owned (T-7) with composite keys;
--   * iam.role_assignments replaces the interim iam.memberships.privileged flag (L-2): every
--     privileged membership becomes a Tenant Owner at tenant scope (Q-06), with one audit
--     record per assignment written as system:migration (DB-19);
--   * the backfill reads iam.memberships and writes audit.audit_events as the owner, so FORCE
--     row level security is switched off for those two tables and switched on again inside
--     this same transaction (DB-16). No other session can observe the intermediate state.

-- ---- Organization units ---------------------------------------------------------------

create table tenancy.companies (
  tenant_id  uuid        not null default kernel.current_tenant_id(),
  id         uuid        not null default gen_random_uuid(),
  code       text        not null,
  name       text        not null,
  status     text        not null default 'ACTIVE',
  address    text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint companies_pkey primary key (tenant_id, id),
  constraint companies_tenant_fkey foreign key (tenant_id) references tenancy.tenants (id),
  constraint companies_code_key unique (tenant_id, code),
  constraint companies_code_format check (code ~ '^[A-Z0-9-]{2,20}$'),
  constraint companies_name_length check (char_length(btrim(name)) between 1 and 120),
  constraint companies_status_check check (status in ('ACTIVE', 'INACTIVE')),
  constraint companies_address_length check (address is null or char_length(address) <= 500)
);

create table tenancy.branches (
  tenant_id      uuid        not null default kernel.current_tenant_id(),
  id             uuid        not null default gen_random_uuid(),
  company_id     uuid        not null,
  code           text        not null,
  name           text        not null,
  status         text        not null default 'ACTIVE',
  is_head_office boolean     not null default false,
  address        text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint branches_pkey primary key (tenant_id, id),
  constraint branches_company_ref_key unique (tenant_id, company_id, id),
  constraint branches_company_fkey foreign key (tenant_id, company_id)
    references tenancy.companies (tenant_id, id),
  constraint branches_code_key unique (tenant_id, company_id, code),
  constraint branches_code_format check (code ~ '^[A-Z0-9-]{2,20}$'),
  constraint branches_name_length check (char_length(btrim(name)) between 1 and 120),
  constraint branches_status_check check (status in ('ACTIVE', 'INACTIVE')),
  constraint branches_address_length check (address is null or char_length(address) <= 500)
);
create unique index branches_one_head_office on tenancy.branches (tenant_id, company_id)
  where is_head_office;

create table tenancy.business_units (
  tenant_id  uuid        not null default kernel.current_tenant_id(),
  id         uuid        not null default gen_random_uuid(),
  company_id uuid        not null,
  code       text        not null,
  name       text        not null,
  status     text        not null default 'ACTIVE',
  address    text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint business_units_pkey primary key (tenant_id, id),
  constraint business_units_company_ref_key unique (tenant_id, company_id, id),
  constraint business_units_company_fkey foreign key (tenant_id, company_id)
    references tenancy.companies (tenant_id, id),
  constraint business_units_code_key unique (tenant_id, company_id, code),
  constraint business_units_code_format check (code ~ '^[A-Z0-9-]{2,20}$'),
  constraint business_units_name_length check (char_length(btrim(name)) between 1 and 120),
  constraint business_units_status_check check (status in ('ACTIVE', 'INACTIVE')),
  constraint business_units_address_length check (address is null or char_length(address) <= 500)
);

create table tenancy.warehouses (
  tenant_id  uuid        not null default kernel.current_tenant_id(),
  id         uuid        not null default gen_random_uuid(),
  company_id uuid        not null,
  branch_id  uuid        not null,
  code       text        not null,
  name       text        not null,
  status     text        not null default 'ACTIVE',
  sellable   boolean     not null default true,
  address    text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint warehouses_pkey primary key (tenant_id, id),
  constraint warehouses_company_ref_key unique (tenant_id, company_id, id),
  constraint warehouses_scope_ref_key unique (tenant_id, company_id, branch_id, id),
  -- One non-null branch of the same company: exactly one branch (BR-TEN-08).
  constraint warehouses_branch_fkey foreign key (tenant_id, company_id, branch_id)
    references tenancy.branches (tenant_id, company_id, id),
  constraint warehouses_code_key unique (tenant_id, branch_id, code),
  constraint warehouses_code_format check (code ~ '^[A-Z0-9-]{2,20}$'),
  constraint warehouses_name_length check (char_length(btrim(name)) between 1 and 120),
  constraint warehouses_status_check check (status in ('ACTIVE', 'INACTIVE')),
  constraint warehouses_address_length check (address is null or char_length(address) <= 500)
);

do $$
declare t text;
begin
  foreach t in array array['companies', 'branches', 'business_units', 'warehouses'] loop
    execute format('alter table tenancy.%I enable row level security', t);
    execute format('alter table tenancy.%I force row level security', t);
    execute format(
      'create policy tenant_isolation on tenancy.%I for all to app_runtime '
      'using (tenant_id = kernel.current_tenant_id()) '
      'with check (tenant_id = kernel.current_tenant_id())', t);
    -- Creation only in P0.5a; column-limited UPDATE arrives with the P0.5b commands.
    execute format('grant select, insert on tenancy.%I to app_runtime', t);
  end loop;
end;
$$;

-- ---- Role assignments ------------------------------------------------------------------

create table iam.role_assignments (
  tenant_id     uuid        not null default kernel.current_tenant_id(),
  id            uuid        not null default gen_random_uuid(),
  membership_id uuid        not null,
  role_code     text        not null,
  scope_level   text        not null,
  company_id    uuid,
  branch_id     uuid,
  warehouse_id  uuid,
  created_at    timestamptz not null default now(),
  created_by    uuid,
  constraint role_assignments_pkey primary key (tenant_id, id),
  constraint role_assignments_membership_fkey foreign key (tenant_id, membership_id)
    references iam.memberships (tenant_id, id),
  constraint role_assignments_company_fkey foreign key (tenant_id, company_id)
    references tenancy.companies (tenant_id, id),
  constraint role_assignments_branch_fkey foreign key (tenant_id, company_id, branch_id)
    references tenancy.branches (tenant_id, company_id, id),
  constraint role_assignments_warehouse_fkey
    foreign key (tenant_id, company_id, branch_id, warehouse_id)
    references tenancy.warehouses (tenant_id, company_id, branch_id, id),
  constraint role_assignments_created_by_fkey foreign key (created_by)
    references iam.identities (id),
  constraint role_assignments_role_check
    check (role_code in ('TO', 'TA', 'CM', 'PUR', 'WH', 'SAL', 'FIN', 'AUD', 'AUDX')),
  constraint role_assignments_scope_level_check check (scope_level in ('T', 'C', 'B', 'W')),
  -- The ids a level uses, and only those (05 §1.2). Business units are never a scope.
  constraint role_assignments_scope_shape check (
    (scope_level = 'T' and company_id is null and branch_id is null and warehouse_id is null)
    or (scope_level = 'C' and company_id is not null and branch_id is null and warehouse_id is null)
    or (scope_level = 'B' and company_id is not null and branch_id is not null and warehouse_id is null)
    or (scope_level = 'W' and company_id is not null and branch_id is not null and warehouse_id is not null)
  ),
  -- Role × scope level from 05 §2 (the service checks first; this is defense in depth).
  constraint role_assignments_scope_allowed check (
    (role_code in ('TO', 'TA') and scope_level = 'T')
    or (role_code in ('CM', 'PUR', 'SAL') and scope_level in ('C', 'B'))
    or (role_code = 'WH' and scope_level in ('B', 'W'))
    or (role_code = 'FIN' and scope_level = 'C')
    or (role_code in ('AUD', 'AUDX'))
  ),
  constraint role_assignments_unique unique nulls not distinct
    (tenant_id, membership_id, role_code, scope_level, company_id, branch_id, warehouse_id)
);
create index role_assignments_membership_idx on iam.role_assignments (tenant_id, membership_id);

-- ---- Backfill of the interim privileged flag (Q-06, DB-16, DB-19) ----------------------

alter table iam.memberships no force row level security;
alter table audit.audit_events no force row level security;

create temporary table backfilled_owner on commit drop as
  select m.tenant_id, gen_random_uuid() as id, m.id as membership_id
  from iam.memberships m
  where m.privileged;

insert into iam.role_assignments (tenant_id, id, membership_id, role_code, scope_level)
  select tenant_id, id, membership_id, 'TO', 'T' from backfilled_owner;

-- Same shape as the audit writer's creation records: changed fields as { "after": value }.
insert into audit.audit_events
  (tenant_id, actor_type, actor_id, action, target_type, target_id, correlation_id,
   changes, metadata)
  select tenant_id, 'service', 'system:migration', 'iam.role_assignment.created',
         'iam.role_assignment', id::text, 'migration-0006',
         jsonb_build_object(
           'membership_id', jsonb_build_object('after', membership_id::text),
           'role_code', jsonb_build_object('after', 'TO'),
           'scope_level', jsonb_build_object('after', 'T')),
         jsonb_build_object('reason', 'privileged_backfill')
  from backfilled_owner;

alter table audit.audit_events force row level security;
alter table iam.memberships force row level security;

-- ---- Role assignment access ------------------------------------------------------------

alter table iam.role_assignments enable row level security;
alter table iam.role_assignments force row level security;

-- Whether a membership belongs to the signed-in identity (identity context, 09 §4.4).
-- PL/pgSQL on purpose: an inlined subquery would let the planner pre-evaluate
-- current_identity_id() while estimating, which raises in tenant context even when the
-- policy's CASE never reaches this branch. Runs as the caller, so memberships RLS applies.
create function iam.is_own_membership(p_tenant_id uuid, p_membership_id uuid) returns boolean
  language plpgsql
  stable
  set search_path = pg_catalog
as $$
begin
  return exists (
    select 1 from iam.memberships m
    where m.tenant_id = p_tenant_id
      and m.id = p_membership_id
      and m.identity_id = iam.current_identity_id());
end;
$$;
revoke all on function iam.is_own_membership(uuid, uuid) from public;
grant execute on function iam.is_own_membership(uuid, uuid) to app_runtime;

-- Tenant context: the tenant's assignments. Otherwise (identity context): only the
-- assignments of the signed-in identity's own memberships, needed for the MFA requirement
-- before a tenant is selected. Neither context: current_identity_id() raises (fail closed).
create policy role_assignments_select on iam.role_assignments
  for select to app_runtime
  using (
    case when coalesce(current_setting('app.tenant_id', true), '') <> ''
      then tenant_id = kernel.current_tenant_id()
      else iam.is_own_membership(tenant_id, membership_id)
    end
  );
create policy role_assignments_insert on iam.role_assignments
  for insert to app_runtime
  with check (tenant_id = kernel.current_tenant_id());

-- Immutable assignments: a change is a removal plus a new assignment (DELETE from P0.5c).
grant select, insert on iam.role_assignments to app_runtime;

-- Nothing may set the interim flag any more (DB-18); the column is dropped in P0.5c.
revoke update (privileged) on iam.memberships from app_runtime;
