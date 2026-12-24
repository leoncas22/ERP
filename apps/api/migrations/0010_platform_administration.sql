-- 0010 · Platform administration and platform audit trail (P0.5e; 09 §5.15; FR-ORG-01, FR-ORG-04,
-- FR-MFA-08; PD-03, Q-12; strategy §8.14).
--
--   * iam.platform_role_assignments: platform operators (PSA). Only app_owner can insert, so no
--     request to the application can create an operator (CLI: db/cli.ts operator);
--   * an operator is never a member of a tenant, and a member is never an operator: triggers on
--     both tables lock the identity row, so the two cannot be added at the same time;
--   * audit.platform_events: append-only trail of platform actions;
--   * app_platform may invite the first Owner while a tenant is PROVISIONED, and nothing else
--     in tenant data. It writes tenant audit records about suspension but cannot read any;
--   * tenant status transitions are checked by the database;
--   * iam.email_changes keeps previous addresses for security notices (MFA-08).

grant usage on schema iam, audit to app_platform;

-- ---- Platform operators ----------------------------------------------------------------

create table iam.platform_role_assignments (
  id          uuid        not null default gen_random_uuid(),
  identity_id uuid        not null,
  role_code   text        not null,
  created_at  timestamptz not null default now(),
  constraint platform_role_assignments_pkey primary key (id),
  constraint platform_role_assignments_identity_fkey foreign key (identity_id)
    references iam.identities (id),
  constraint platform_role_assignments_unique unique (identity_id, role_code),
  constraint platform_role_assignments_role_check check (role_code = 'PSA')
);
grant select on iam.platform_role_assignments to app_runtime, app_platform;

-- FORCE RLS hides every membership from the owner. The trigger below, which runs when the
-- owner adds an operator, must see the memberships of that one person.
create policy memberships_operator_check on iam.memberships
  for select to app_owner
  using (identity_id = iam.current_identity_id());

-- Both triggers lock the identity in conflicting modes and then look at the other table in a
-- new statement, so whichever comes second sees the first.
create function iam.refuse_member_as_operator() returns trigger
  language plpgsql
  set search_path = pg_catalog
as $$
begin
  perform 1 from iam.identities where id = new.identity_id for no key update;
  perform set_config('app.identity_id', new.identity_id::text, true);
  if exists (select 1 from iam.memberships m where m.identity_id = new.identity_id) then
    raise exception 'a tenant member cannot be a platform operator'
      using errcode = '23514', constraint = 'platform_operator_not_member';
  end if;
  return new;
end;
$$;
create function iam.refuse_operator_as_member() returns trigger
  language plpgsql
  set search_path = pg_catalog
as $$
begin
  perform 1 from iam.identities where id = new.identity_id for share;
  if exists (
    select 1 from iam.platform_role_assignments p where p.identity_id = new.identity_id
  ) then
    raise exception 'a platform operator cannot be a tenant member'
      using errcode = '23514', constraint = 'member_not_platform_operator';
  end if;
  return new;
end;
$$;
revoke all on function iam.refuse_member_as_operator(), iam.refuse_operator_as_member() from public;

create trigger platform_role_assignments_not_member
  before insert or update on iam.platform_role_assignments
  for each row execute function iam.refuse_member_as_operator();
create trigger memberships_not_operator
  before insert or update of identity_id on iam.memberships
  for each row execute function iam.refuse_operator_as_member();

-- ---- Platform audit trail --------------------------------------------------------------

-- Same shape and rules as audit.audit_events. Global: `context_tenant_id` says which tenant an
-- action was about. One action can write several records: clock_timestamp() keeps their order.
create table audit.platform_events (
  id                uuid        not null,
  occurred_at       timestamptz not null default clock_timestamp(),
  actor_type        text        not null,
  actor_id          text        not null,
  action            text        not null,
  target_type       text        not null,
  target_id         text,
  context_tenant_id uuid,
  correlation_id    text        not null,
  ip                inet,
  user_agent        text,
  changes           jsonb       not null default '{}'::jsonb,
  metadata          jsonb       not null default '{}'::jsonb,
  constraint platform_events_pkey primary key (id),
  constraint platform_events_actor_check check (
    (actor_type = 'user'
      and actor_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    or (actor_type = 'service' and actor_id ~ '^system:[a-z][a-z0-9-]{1,48}$')
  ),
  constraint platform_events_action_format check (
    action ~ '^platform(\.[a-z][a-z0-9_]*){2}$'
  ),
  constraint platform_events_target_type_format check (
    target_type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,3}$'
  ),
  constraint platform_events_target_id_length check (
    target_id is null or char_length(target_id) between 1 and 100
  ),
  constraint platform_events_correlation_id_format check (
    correlation_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
  ),
  constraint platform_events_user_agent_length check (
    user_agent is null or char_length(user_agent) <= 512
  ),
  constraint platform_events_changes_object check (jsonb_typeof(changes) = 'object'),
  constraint platform_events_metadata_object check (jsonb_typeof(metadata) = 'object')
);
create index platform_events_time_idx on audit.platform_events (occurred_at desc, id desc);
create index platform_events_tenant_idx
  on audit.platform_events (context_tenant_id, occurred_at desc, id desc);

-- Not forced: app_owner records the operators it adds.
alter table audit.platform_events enable row level security;
create policy platform_events_read on audit.platform_events
  for select to app_platform using (true);
create policy platform_events_write on audit.platform_events
  for insert to app_platform with check (true);
-- The one platform event that a tenant user causes: the first Owner accepts.
create policy platform_events_activation on audit.platform_events
  for insert to app_runtime
  with check (
    action = 'platform.tenant.activated' and context_tenant_id = kernel.current_tenant_id()
  );
grant select, insert on audit.platform_events to app_platform;
grant insert on audit.platform_events to app_runtime;

create trigger platform_events_no_update_delete
  before update or delete on audit.platform_events
  for each row execute function audit.reject_mutation();
create trigger platform_events_no_truncate
  before truncate on audit.platform_events
  for each statement execute function audit.reject_mutation();

-- Suspension also appears in the tenant's own trail. INSERT only: nothing there is readable.
grant execute on function kernel.current_tenant_id() to app_platform;
create policy platform_status_insert on audit.audit_events
  for insert to app_platform
  with check (
    tenant_id = kernel.current_tenant_id()
    and target_type = 'tenancy.tenant'
    and action in ('tenancy.tenant.suspended', 'tenancy.tenant.reactivated')
  );
grant insert on audit.audit_events to app_platform;

-- ---- Tenant status ---------------------------------------------------------------------

create function tenancy.check_tenant_status() returns trigger
  language plpgsql
  set search_path = pg_catalog
as $$
declare
  v_from text := case when tg_op = 'INSERT' then 'NONE' else old.status end;
begin
  if v_from = new.status
    or (v_from, new.status) in (('NONE', 'PROVISIONED'), ('PROVISIONED', 'ACTIVE'))
    or (current_user <> 'app_runtime'
      and (v_from, new.status) in (('ACTIVE', 'SUSPENDED'), ('SUSPENDED', 'ACTIVE')))
  then
    return new;
  end if;
  raise exception 'tenant status cannot change from % to %', v_from, new.status
    using errcode = '23514', constraint = 'tenants_status_transition';
end;
$$;
revoke all on function tenancy.check_tenant_status() from public;
create trigger tenants_status_transition
  before insert or update of status on tenancy.tenants
  for each row execute function tenancy.check_tenant_status();

-- Accepting the first Owner invitation activates the tenant (DB-35). The runtime role can do
-- only that, only for its own tenant, and only once the tenant has an active Owner. The same
-- privilege lets writers hold a share lock on the tenant row (see assertTenantWritable).
create policy tenants_runtime_activate on tenancy.tenants
  for update to app_runtime
  using (id = kernel.current_tenant_id())
  with check (
    id = kernel.current_tenant_id()
    and status = 'ACTIVE'
    and exists (
      select 1
      from iam.role_assignments r
      join iam.memberships m on m.tenant_id = r.tenant_id and m.id = r.membership_id
      where r.tenant_id = kernel.current_tenant_id()
        and r.role_code = 'TO' and m.status = 'ACTIVE'
    )
  );
grant update (status, updated_at) on tenancy.tenants to app_runtime;

-- ---- First Owner invitation ------------------------------------------------------------

alter table iam.invitations
  add column invitee_name text,
  add constraint invitations_invitee_name_length check (
    invitee_name is null or char_length(btrim(invitee_name)) between 1 and 120
  );

-- Runs as the caller: app_platform sees the whole registry.
create function tenancy.is_provisioned(p_tenant_id uuid) returns boolean
  language plpgsql
  stable
  set search_path = pg_catalog
as $$
begin
  return exists (
    select 1 from tenancy.tenants t where t.id = p_tenant_id and t.status = 'PROVISIONED');
end;
$$;
revoke all on function tenancy.is_provisioned(uuid) from public;
grant execute on function tenancy.is_provisioned(uuid) to app_platform;

-- Once an Owner has accepted, the platform sees and changes no invitation of the tenant. It
-- can clear a link but never set one, so it cannot make itself a working link.
create policy invitations_platform_select on iam.invitations
  for select to app_platform
  using (tenancy.is_provisioned(tenant_id));
create policy invitations_platform_insert on iam.invitations
  for insert to app_platform
  with check (
    tenancy.is_provisioned(tenant_id) and status = 'INVITED' and token_digest is null
  );
create policy invitations_platform_update on iam.invitations
  for update to app_platform
  using (tenancy.is_provisioned(tenant_id) and status = 'INVITED')
  with check (
    tenancy.is_provisioned(tenant_id)
    and status in ('INVITED', 'REVOKED') and token_digest is null
  );
create policy invitation_roles_platform_insert on iam.invitation_roles
  for insert to app_platform
  with check (
    tenancy.is_provisioned(tenant_id) and role_code = 'TO' and scope_level = 'T'
  );
grant select (tenant_id, id, email, invitee_name, status, expires_at, send_no, last_sent_at,
              version, created_at),
      insert (tenant_id, email, invitee_name, expires_at, invited_by),
      update (invitee_name, status, token_digest, expires_at, send_no, last_sent_at, version,
              updated_at)
  on iam.invitations to app_platform;
grant insert (tenant_id, invitation_id, role_code, scope_level)
  on iam.invitation_roles to app_platform;

-- ---- Changing a person's email address -------------------------------------------------

-- Written once, never changed: the previous address receives security notices for 30 days.
create table iam.email_changes (
  id             uuid        not null default gen_random_uuid(),
  identity_id    uuid        not null,
  previous_email text        not null,
  new_email      text        not null,
  changed_by     uuid        not null,
  changed_at     timestamptz not null default now(),
  constraint email_changes_pkey primary key (id),
  constraint email_changes_identity_fkey foreign key (identity_id) references iam.identities (id),
  constraint email_changes_changed_by_fkey foreign key (changed_by) references iam.identities (id),
  constraint email_changes_differs check (previous_email <> new_email),
  constraint email_changes_not_self check (changed_by <> identity_id)
);
create index email_changes_identity_idx on iam.email_changes (identity_id, changed_at desc);
grant select on iam.email_changes to app_runtime;
grant select (id), insert on iam.email_changes to app_platform;

-- No password hash, no factor, no session token: only what the procedure needs.
grant select (id, email, display_name, status), update (email, updated_at)
  on iam.identities to app_platform;
grant select (id, identity_id, revoked_at), update (revoked_at, revoked_reason)
  on iam.sessions to app_platform;

-- ---- Jobs queued by the platform -------------------------------------------------------

-- app_platform has no access to the queue. This function runs as app_owner and accepts three
-- job names only, so an email is queued in the same transaction as the change it is about.
create function kernel.enqueue_platform_job(p_name text, p_payload json, p_max_attempts integer)
  returns text
  language plpgsql
  security definer
  set search_path = pg_catalog, pg_temp
as $$
declare
  v_id text;
begin
  if p_name not in ('notification.send', 'notification.tenant_status', 'identity.email_changed')
    or (p_name = 'notification.send' and p_payload -> 'data' ->> 'kind' is distinct from 'invitation')
  then
    raise exception 'job % cannot be queued by the platform', p_name using errcode = '42501';
  end if;
  select (j).id::text into v_id
  from graphile_worker.add_job(p_name, payload => p_payload, max_attempts => p_max_attempts) j;
  return v_id;
end;
$$;
revoke all on function kernel.enqueue_platform_job(text, json, integer) from public;
grant execute on function kernel.enqueue_platform_job(text, json, integer) to app_platform;
