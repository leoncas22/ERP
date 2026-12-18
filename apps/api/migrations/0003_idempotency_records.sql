-- 0003 · Idempotency records (SD-06, BR-REL-02, AI-02; 08 §6.1, §9.1; 09 §5.2).
--
-- The first tenant-owned table. Conventions every tenant-owned table follows (09 §3):
--   * tenant_id uuid not null, referencing tenancy.tenants;
--   * primary key leads with tenant_id, so children can use composite foreign keys;
--   * RLS enabled AND forced, one policy comparing tenant_id with kernel.current_tenant_id();
--   * runtime grants limited to what the use case needs (here: no DELETE, no tenant_id update).
-- actor_id has no foreign key yet: identities arrive with authentication (P0.4 in the PO
-- numbering), and that migration adds the composite reference.

create table kernel.idempotency_records (
  tenant_id           uuid        not null,
  id                  uuid        not null default gen_random_uuid(),
  actor_id            uuid        not null,
  idempotency_key     text        not null,
  request_fingerprint text        not null,
  status              text        not null default 'IN_PROGRESS',
  response_status     integer,
  response_body       jsonb,
  created_at          timestamptz not null default now(),
  completed_at        timestamptz,
  constraint idempotency_records_pkey primary key (tenant_id, id),
  constraint idempotency_records_tenant_fkey foreign key (tenant_id)
    references tenancy.tenants (id),
  constraint idempotency_records_key_unique unique (tenant_id, actor_id, idempotency_key),
  constraint idempotency_records_key_length check (char_length(idempotency_key) between 1 and 255),
  constraint idempotency_records_fingerprint_format check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  constraint idempotency_records_status_check check (status in ('IN_PROGRESS', 'COMPLETED')),
  constraint idempotency_records_completion_check check (
    (status = 'COMPLETED') = (completed_at is not null and response_status is not null)
  ),
  constraint idempotency_records_response_status_range check (
    response_status is null or response_status between 100 and 599
  )
);

alter table kernel.idempotency_records enable row level security;
alter table kernel.idempotency_records force row level security;

create policy tenant_isolation on kernel.idempotency_records
  for all to app_runtime
  using (tenant_id = kernel.current_tenant_id())
  with check (tenant_id = kernel.current_tenant_id());

grant select, insert on kernel.idempotency_records to app_runtime;
grant update (status, response_status, response_body, completed_at)
  on kernel.idempotency_records to app_runtime;
