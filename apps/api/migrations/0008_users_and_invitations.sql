-- 0008 · Users, invitations and role administration (P0.5c; 09 §5.13; FR-IAM-01/02/03/05/06,
-- FR-NOTIF-01; strategy §8.10).
--
--   * iam.invitations and iam.invitation_roles are tenant-owned. Only the SHA-256 digest of an
--     invitation token is stored; the token itself exists in the email and nowhere else;
--   * an invitation is found by its token before any tenant is known, through a third
--     fail-closed context (app.invitation_digest), like the identity context of 0005;
--   * tenancy.tenant_security_settings holds the tenant-wide MFA policy and is the lock that
--     serializes role administration (LAST_OWNER cannot be raced);
--   * iam.memberships.privileged is dropped: the contract step of L-2 (DB-18).

-- ---- Contract step of L-2 --------------------------------------------------------------

alter table iam.memberships drop column privileged;

alter table iam.memberships
  add column version integer not null default 1,
  add constraint memberships_version_positive check (version >= 1);
grant update (version) on iam.memberships to app_runtime;

-- ---- Invitation context ----------------------------------------------------------------

-- The digest of the presented token, set by withInvitationTransaction with
-- set_config('app.invitation_digest', hex, true). Fails closed.
create function iam.current_invitation_digest() returns bytea
  language plpgsql
  stable
  parallel safe
  set search_path = pg_catalog
as $$
declare
  v text := current_setting('app.invitation_digest', true);
begin
  if v is null or v = '' then
    raise exception 'invitation context is not set'
      using errcode = '42501',
            hint = 'Without a tenant, an invitation is only accessible by its token digest.';
  end if;
  return decode(v, 'hex');
end
$$;
revoke all on function iam.current_invitation_digest() from public;
grant execute on function iam.current_invitation_digest() to app_runtime;

-- ---- Invitations -----------------------------------------------------------------------

-- EXPIRED is not stored: an INVITED row past expires_at is expired, so no job has to run for
-- an invitation to stop working.
create table iam.invitations (
  tenant_id    uuid        not null default kernel.current_tenant_id(),
  id           uuid        not null default gen_random_uuid(),
  email        text        not null,
  message      text,
  status       text        not null default 'INVITED',
  -- Null until the worker issues the token, and again after a resend until the next email.
  token_digest bytea,
  expires_at   timestamptz not null,
  -- Counts issued sends; a queued email for an earlier send does nothing.
  send_no      integer     not null default 1,
  last_sent_at timestamptz,
  invited_by   uuid        not null,
  accepted_by  uuid,
  accepted_at  timestamptz,
  version      integer     not null default 1,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint invitations_pkey primary key (tenant_id, id),
  constraint invitations_tenant_fkey foreign key (tenant_id) references tenancy.tenants (id),
  constraint invitations_invited_by_fkey foreign key (invited_by) references iam.identities (id),
  constraint invitations_accepted_by_fkey foreign key (accepted_by) references iam.identities (id),
  constraint invitations_token_digest_key unique (token_digest),
  constraint invitations_token_digest_length check (
    token_digest is null or octet_length(token_digest) = 32
  ),
  constraint invitations_email_format check (
    email = lower(btrim(email)) and char_length(email) <= 254
    and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  ),
  constraint invitations_message_length check (message is null or char_length(message) <= 500),
  constraint invitations_status_check check (status in ('INVITED', 'ACCEPTED', 'REVOKED')),
  constraint invitations_accepted_check check (
    (status = 'ACCEPTED') = (accepted_by is not null)
    and (accepted_by is null) = (accepted_at is null)
  ),
  constraint invitations_counters_positive check (send_no >= 1 and version >= 1)
);
-- One open invitation per address and tenant. An expired one can be resent, or is closed when
-- the address is invited again.
create unique index invitations_one_open on iam.invitations (tenant_id, email)
  where status = 'INVITED';

-- The requested role assignments: same shape and scope rules as iam.role_assignments (0006).
create table iam.invitation_roles (
  tenant_id     uuid not null default kernel.current_tenant_id(),
  id            uuid not null default gen_random_uuid(),
  invitation_id uuid not null,
  role_code     text not null,
  scope_level   text not null,
  company_id    uuid,
  branch_id     uuid,
  warehouse_id  uuid,
  constraint invitation_roles_pkey primary key (tenant_id, id),
  constraint invitation_roles_invitation_fkey foreign key (tenant_id, invitation_id)
    references iam.invitations (tenant_id, id),
  constraint invitation_roles_company_fkey foreign key (tenant_id, company_id)
    references tenancy.companies (tenant_id, id),
  constraint invitation_roles_branch_fkey foreign key (tenant_id, company_id, branch_id)
    references tenancy.branches (tenant_id, company_id, id),
  constraint invitation_roles_warehouse_fkey
    foreign key (tenant_id, company_id, branch_id, warehouse_id)
    references tenancy.warehouses (tenant_id, company_id, branch_id, id),
  constraint invitation_roles_scope_shape check (
    (scope_level = 'T' and company_id is null and branch_id is null and warehouse_id is null)
    or (scope_level = 'C' and company_id is not null and branch_id is null and warehouse_id is null)
    or (scope_level = 'B' and company_id is not null and branch_id is not null and warehouse_id is null)
    or (scope_level = 'W' and company_id is not null and branch_id is not null and warehouse_id is not null)
  ),
  constraint invitation_roles_scope_allowed check (
    (role_code in ('TO', 'TA') and scope_level = 'T')
    or (role_code in ('CM', 'PUR', 'SAL') and scope_level in ('C', 'B'))
    or (role_code = 'WH' and scope_level in ('B', 'W'))
    or (role_code = 'FIN' and scope_level = 'C')
    or (role_code in ('AUD', 'AUDX') and scope_level in ('T', 'C', 'B', 'W'))
  ),
  constraint invitation_roles_unique unique nulls not distinct
    (tenant_id, invitation_id, role_code, scope_level, company_id, branch_id, warehouse_id)
);

alter table iam.invitations enable row level security;
alter table iam.invitations force row level security;
alter table iam.invitation_roles enable row level security;
alter table iam.invitation_roles force row level security;

-- Tenant context: the tenant's invitations. Otherwise only the row whose token was presented.
create policy invitations_select on iam.invitations
  for select to app_runtime
  using (
    case when coalesce(current_setting('app.tenant_id', true), '') <> ''
      then tenant_id = kernel.current_tenant_id()
      else token_digest = iam.current_invitation_digest()
    end
  );
create policy invitations_insert on iam.invitations
  for insert to app_runtime
  with check (tenant_id = kernel.current_tenant_id());
create policy invitations_update on iam.invitations
  for update to app_runtime
  using (tenant_id = kernel.current_tenant_id())
  with check (tenant_id = kernel.current_tenant_id());
create policy tenant_isolation on iam.invitation_roles
  for all to app_runtime
  using (tenant_id = kernel.current_tenant_id())
  with check (tenant_id = kernel.current_tenant_id());

-- The address, the inviter and the requested roles never change; a mistake is revoked.
grant select, insert on iam.invitations to app_runtime;
grant update (status, token_digest, expires_at, send_no, last_sent_at, accepted_by, accepted_at,
              version, updated_at)
  on iam.invitations to app_runtime;
grant select, insert on iam.invitation_roles to app_runtime;

-- ---- Role administration ---------------------------------------------------------------

-- Assignments stay immutable: a change is a removal plus a new assignment (09 §5.11).
create policy role_assignments_delete on iam.role_assignments
  for delete to app_runtime
  using (tenant_id = kernel.current_tenant_id());
grant delete on iam.role_assignments to app_runtime;

-- ---- Tenant security settings ----------------------------------------------------------

-- Whether the signed-in identity is an ACTIVE member of a tenant (identity context). PL/pgSQL
-- for the same planner reason as iam.is_own_membership (0006); runs as the caller.
create function iam.is_own_tenant(p_tenant_id uuid) returns boolean
  language plpgsql
  stable
  set search_path = pg_catalog
as $$
begin
  return exists (
    select 1 from iam.memberships m
    where m.tenant_id = p_tenant_id
      and m.status = 'ACTIVE'
      and m.identity_id = iam.current_identity_id());
end;
$$;
revoke all on function iam.is_own_tenant(uuid) from public;
grant execute on function iam.is_own_tenant(uuid) to app_runtime;

-- One row per tenant, created on first use: no row means the defaults.
create table tenancy.tenant_security_settings (
  tenant_id        uuid        not null default kernel.current_tenant_id(),
  mfa_required_all boolean     not null default false,
  version          integer     not null default 1,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint tenant_security_settings_pkey primary key (tenant_id),
  constraint tenant_security_settings_tenant_fkey foreign key (tenant_id)
    references tenancy.tenants (id),
  constraint tenant_security_settings_version_positive check (version >= 1)
);
alter table tenancy.tenant_security_settings enable row level security;
alter table tenancy.tenant_security_settings force row level security;

-- Identity context: sign-in must know whether any of the user's tenants requires MFA.
create policy tenant_security_settings_select on tenancy.tenant_security_settings
  for select to app_runtime
  using (
    case when coalesce(current_setting('app.tenant_id', true), '') <> ''
      then tenant_id = kernel.current_tenant_id()
      else iam.is_own_tenant(tenant_id)
    end
  );
create policy tenant_security_settings_insert on tenancy.tenant_security_settings
  for insert to app_runtime
  with check (tenant_id = kernel.current_tenant_id());
create policy tenant_security_settings_update on tenancy.tenant_security_settings
  for update to app_runtime
  using (tenant_id = kernel.current_tenant_id())
  with check (tenant_id = kernel.current_tenant_id());

grant select, insert on tenancy.tenant_security_settings to app_runtime;
grant update (mfa_required_all, version, updated_at)
  on tenancy.tenant_security_settings to app_runtime;
