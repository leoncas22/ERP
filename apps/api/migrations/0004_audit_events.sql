-- 0004 · Core audit records (FR-AUD-01…03, FR-AUD-06…08; 08 §12.5; 09 §5.3, §10).
--
-- Append-only, tenant-owned audit trail written by src/audit/writer.ts in the SAME transaction
-- as the change it records (an audit failure aborts the change).
--   * tenant_id defaults to the transaction's tenant context: application code never supplies
--     it, and RLS WITH CHECK rejects any other value;
--   * values in `changes` / `metadata` are produced by the allow-list serializer after
--     classification and redaction; the database additionally requires JSON objects;
--   * the runtime role holds INSERT and SELECT only; a trigger rejects UPDATE, DELETE and
--     TRUNCATE for every role, including the owner;
--   * company_id has no foreign key yet: companies arrive with organization management.
-- Partitioning by month (08 §12.5) is deferred to before the first production data (09 DB-05).

create schema audit;
grant usage on schema audit to app_runtime;

create table audit.audit_events (
  tenant_id          uuid        not null default kernel.current_tenant_id(),
  id                 uuid        not null default gen_random_uuid(),
  occurred_at        timestamptz not null default now(),
  company_id         uuid,
  actor_type         text        not null,
  actor_id           text        not null,
  on_behalf_of       text,
  support_session_id uuid,
  action             text        not null,
  target_type        text        not null,
  target_id          text,
  correlation_id     text        not null,
  ip                 inet,
  user_agent         text,
  changes            jsonb       not null default '{}'::jsonb,
  metadata           jsonb       not null default '{}'::jsonb,
  constraint audit_events_pkey primary key (tenant_id, id),
  constraint audit_events_tenant_fkey foreign key (tenant_id) references tenancy.tenants (id),
  constraint audit_events_actor_check check (
    (actor_type = 'user'
      and actor_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    or (actor_type = 'service' and actor_id ~ '^system:[a-z][a-z0-9-]{1,48}$')
  ),
  constraint audit_events_on_behalf_of_check check (
    on_behalf_of is null
    or on_behalf_of ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ),
  constraint audit_events_action_format check (
    action ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,3}$'
  ),
  constraint audit_events_target_type_format check (
    target_type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,3}$'
  ),
  constraint audit_events_target_id_length check (
    target_id is null or char_length(target_id) between 1 and 100
  ),
  constraint audit_events_correlation_id_format check (
    correlation_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
  ),
  constraint audit_events_user_agent_length check (
    user_agent is null or char_length(user_agent) <= 512
  ),
  constraint audit_events_changes_object check (jsonb_typeof(changes) = 'object'),
  constraint audit_events_metadata_object check (jsonb_typeof(metadata) = 'object')
);

create index audit_events_tenant_time_idx on audit.audit_events (tenant_id, occurred_at desc);
create index audit_events_target_idx
  on audit.audit_events (tenant_id, target_type, target_id, occurred_at desc);
create index audit_events_correlation_idx on audit.audit_events (tenant_id, correlation_id);

alter table audit.audit_events enable row level security;
alter table audit.audit_events force row level security;

create policy tenant_isolation_select on audit.audit_events
  for select to app_runtime
  using (tenant_id = kernel.current_tenant_id());

create policy tenant_isolation_insert on audit.audit_events
  for insert to app_runtime
  with check (tenant_id = kernel.current_tenant_id());

grant select, insert on audit.audit_events to app_runtime;

-- Immutability (FR-AUD-03): no role may change or remove audit records through SQL.
create function audit.reject_mutation() returns trigger
  language plpgsql
  set search_path = pg_catalog
as $$
begin
  raise exception 'audit.audit_events is append-only (% rejected)', tg_op
    using errcode = 'P0001';
end;
$$;
revoke all on function audit.reject_mutation() from public;

create trigger audit_events_no_update_delete
  before update or delete on audit.audit_events
  for each row execute function audit.reject_mutation();

create trigger audit_events_no_truncate
  before truncate on audit.audit_events
  for each statement execute function audit.reject_mutation();
