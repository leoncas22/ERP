-- 0005 · Identity, sessions, MFA and security audit (P0.4; ADR-006; 08 §12.1–12.3; 09 §5.6–5.9).
--
-- Global IAM tables (one identity across tenants, IAM-07). They hold no tenant business data.
-- Credentials are stored only in non-reversible or encrypted form:
--   * passwords: argon2id PHC strings (never plaintext, never logged);
--   * session access / refresh tokens: SHA-256 of 256-bit random tokens (the token itself
--     exists only in the client's HttpOnly cookie);
--   * TOTP secrets: AES-256-GCM ciphertext under a versioned application key (key_id);
--   * recovery codes: salted SHA-256 of 80-bit random codes.
-- Memberships are tenant-owned (tenant_id, RLS) and additionally visible to their own identity
-- through the identity context (app.identity_id), which is how a signed-in user's tenants are
-- listed before any tenant is selected. Neither context comes from the client.

create schema iam;
revoke all on schema iam from public;
grant usage on schema iam to app_runtime;

-- The signed-in identity of the current transaction, set by withIdentityTransaction with
-- set_config('app.identity_id', id, true) after the server validated the session. Fails closed.
create function iam.current_identity_id() returns uuid
  language plpgsql
  stable
  parallel safe
  set search_path = pg_catalog
as $$
declare
  v text := current_setting('app.identity_id', true);
begin
  if v is null or v = '' then
    raise exception 'identity context is not set'
      using errcode = '42501',
            hint = 'Identity-scoped data is only accessible inside withIdentityTransaction.';
  end if;
  return v::uuid;
end
$$;
revoke all on function iam.current_identity_id() from public;
grant execute on function iam.current_identity_id() to app_runtime;

-- Identities (IAM-02, IAM-07). Email is stored normalized (trimmed, lower case).
create table iam.identities (
  id                  uuid        not null default gen_random_uuid(),
  email               text        not null,
  display_name        text        not null,
  password_hash       text        not null,
  password_changed_at timestamptz not null default now(),
  status              text        not null default 'ACTIVE',
  preferred_language  text        not null default 'en',
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint identities_pkey primary key (id),
  constraint identities_email_key unique (email),
  constraint identities_email_format check (
    email = lower(btrim(email)) and char_length(email) <= 254
    and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  ),
  constraint identities_display_name_not_blank check (
    char_length(btrim(display_name)) between 1 and 120
  ),
  constraint identities_password_hash_argon2id check (password_hash like '$argon2id$%'),
  constraint identities_status_check check (status in ('ACTIVE', 'DISABLED')),
  constraint identities_language_check check (preferred_language in ('en', 'id'))
);

grant select, insert on iam.identities to app_runtime;
grant update (password_hash, password_changed_at, preferred_language, updated_at)
  on iam.identities to app_runtime;

-- Memberships (IAM-02, IAM-05, IAM-07). `privileged` marks Tenant Owner / Tenant Administrator
-- for the MFA requirement (IAM-06) until role assignments exist (P0.5 derives it from roles).
create table iam.memberships (
  tenant_id   uuid        not null default kernel.current_tenant_id(),
  id          uuid        not null default gen_random_uuid(),
  identity_id uuid        not null,
  status      text        not null default 'ACTIVE',
  privileged  boolean     not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint memberships_pkey primary key (tenant_id, id),
  constraint memberships_identity_key unique (tenant_id, identity_id),
  constraint memberships_tenant_fkey foreign key (tenant_id) references tenancy.tenants (id),
  constraint memberships_identity_fkey foreign key (identity_id) references iam.identities (id),
  constraint memberships_status_check check (status in ('ACTIVE', 'DISABLED'))
);
create index memberships_identity_idx on iam.memberships (identity_id);

alter table iam.memberships enable row level security;
alter table iam.memberships force row level security;

-- Tenant context: the tenant's memberships. Otherwise: the signed-in identity's own memberships.
-- With neither context, current_identity_id() raises (fail closed).
create policy memberships_select on iam.memberships
  for select to app_runtime
  using (
    case when coalesce(current_setting('app.tenant_id', true), '') <> ''
      then tenant_id = kernel.current_tenant_id()
      else identity_id = iam.current_identity_id()
    end
  );
create policy memberships_insert on iam.memberships
  for insert to app_runtime
  with check (tenant_id = kernel.current_tenant_id());
create policy memberships_update on iam.memberships
  for update to app_runtime
  using (tenant_id = kernel.current_tenant_id())
  with check (tenant_id = kernel.current_tenant_id());

grant select, insert on iam.memberships to app_runtime;
grant update (status, privileged, updated_at) on iam.memberships to app_runtime;

-- Sessions (ADR-006, 08 §12.2). Opaque tokens, stored as hashes only.
--   access token : short-lived, presented on every request (cookie, Path=/)
--   refresh token: rotated on every use (cookie, Path=/api/v1/auth/refresh); its expiry is the
--                  idle timeout; reuse of a rotated token revokes the session (theft detection)
create table iam.sessions (
  id                  uuid        not null default gen_random_uuid(),
  identity_id         uuid        not null,
  access_token_hash   bytea       not null,
  access_expires_at   timestamptz not null,
  refresh_token_hash  bytea       not null,
  refresh_expires_at  timestamptz not null,
  absolute_expires_at timestamptz not null,
  auth_state          text        not null,
  mfa_verified_at     timestamptz,
  active_tenant_id    uuid,
  ip                  inet,
  user_agent          text,
  created_at          timestamptz not null default now(),
  rotated_at          timestamptz not null default now(),
  revoked_at          timestamptz,
  revoked_reason      text,
  constraint sessions_pkey primary key (id),
  constraint sessions_access_token_key unique (access_token_hash),
  constraint sessions_refresh_token_key unique (refresh_token_hash),
  constraint sessions_identity_fkey foreign key (identity_id) references iam.identities (id),
  constraint sessions_tenant_fkey foreign key (active_tenant_id) references tenancy.tenants (id),
  constraint sessions_token_hash_length check (
    octet_length(access_token_hash) = 32 and octet_length(refresh_token_hash) = 32
  ),
  constraint sessions_auth_state_check check (auth_state in (
    'MFA_PENDING', 'MFA_ENROLLMENT_REQUIRED', 'MFA_REENROLLMENT_REQUIRED', 'AUTHENTICATED'
  )),
  constraint sessions_expiry_order check (
    access_expires_at <= absolute_expires_at and refresh_expires_at <= absolute_expires_at
  ),
  constraint sessions_user_agent_length check (user_agent is null or char_length(user_agent) <= 512),
  constraint sessions_revoked_reason_check check (
    (revoked_at is null and revoked_reason is null)
    or (revoked_at is not null and revoked_reason ~ '^[a-z][a-z_]{2,39}$')
  )
);
create index sessions_identity_active_idx on iam.sessions (identity_id) where revoked_at is null;

grant select, insert on iam.sessions to app_runtime;
grant update (access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at,
              auth_state, mfa_verified_at, active_tenant_id, rotated_at, revoked_at,
              revoked_reason)
  on iam.sessions to app_runtime;

-- Refresh tokens that were already rotated. Presenting one again revokes its session.
create table iam.rotated_refresh_tokens (
  token_hash bytea       not null,
  session_id uuid        not null,
  rotated_at timestamptz not null default now(),
  constraint rotated_refresh_tokens_pkey primary key (token_hash),
  constraint rotated_refresh_tokens_session_fkey foreign key (session_id) references iam.sessions (id),
  constraint rotated_refresh_tokens_hash_length check (octet_length(token_hash) = 32)
);
create index rotated_refresh_tokens_session_idx on iam.rotated_refresh_tokens (session_id);
grant select, insert on iam.rotated_refresh_tokens to app_runtime;

-- TOTP factors (RFC 6238; MFA-01). At most one ACTIVE and one PENDING (enrollment in
-- progress) per identity. The secret is AES-256-GCM encrypted by the application (08 §12.6).
create table iam.totp_factors (
  id               uuid        not null default gen_random_uuid(),
  identity_id      uuid        not null,
  status           text        not null,
  key_id           text        not null,
  secret_encrypted bytea       not null,
  last_used_step   bigint,
  created_at       timestamptz not null default now(),
  confirmed_at     timestamptz,
  constraint totp_factors_pkey primary key (id),
  constraint totp_factors_identity_fkey foreign key (identity_id) references iam.identities (id),
  constraint totp_factors_status_check check (status in ('PENDING', 'ACTIVE')),
  constraint totp_factors_confirmed_check check ((status = 'ACTIVE') = (confirmed_at is not null)),
  constraint totp_factors_key_id_format check (key_id ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  -- 12-byte IV + 16-byte tag + at least 20 bytes of secret
  constraint totp_factors_ciphertext_length check (octet_length(secret_encrypted) >= 48)
);
create unique index totp_factors_one_per_status on iam.totp_factors (identity_id, status);

grant select, insert, delete on iam.totp_factors to app_runtime;
grant update (status, confirmed_at, last_used_step) on iam.totp_factors to app_runtime;

-- Recovery codes (MFA-01, MFA-02): 10 per set, single use, salted hashes only.
create table iam.recovery_codes (
  id          uuid        not null default gen_random_uuid(),
  identity_id uuid        not null,
  salt        bytea       not null,
  code_hash   bytea       not null,
  created_at  timestamptz not null default now(),
  used_at     timestamptz,
  constraint recovery_codes_pkey primary key (id),
  constraint recovery_codes_identity_fkey foreign key (identity_id) references iam.identities (id),
  constraint recovery_codes_lengths check (octet_length(salt) = 16 and octet_length(code_hash) = 32)
);
create index recovery_codes_identity_idx on iam.recovery_codes (identity_id);

grant select, insert, delete on iam.recovery_codes to app_runtime;
grant update (used_at) on iam.recovery_codes to app_runtime;

-- Rate-limit counters (NFR-SEC-07, MFA-09; 08 §12.6). Layout required by the
-- rate-limiter-flexible PostgreSQL store; keys are SHA-256 digests, never raw emails or IPs.
create table iam.rate_limits (
  key    varchar(255) not null,
  points integer      not null default 0,
  expire bigint,
  constraint rate_limits_pkey primary key (key)
);
grant select, insert, update, delete on iam.rate_limits to app_runtime;

-- Security audit trail (AUD-01: authentication and MFA events; MFA-10). Global because most
-- authentication events happen before a tenant is selected. Same data-protection rules as
-- audit.audit_events (09 §10): allow-listed, redacted metadata; no secrets; append-only.
-- The runtime role may only INSERT (no read path exists before the audit UI, P0.5).
create table audit.security_events (
  id                  uuid        not null,
  occurred_at         timestamptz not null default now(),
  actor_type          text        not null,
  actor_id            text,
  action              text        not null,
  outcome             text        not null,
  target_type         text        not null,
  target_id           text,
  context_tenant_id   uuid,
  correlation_id      text        not null,
  ip                  inet,
  user_agent          text,
  metadata            jsonb       not null default '{}'::jsonb,
  constraint security_events_pkey primary key (id),
  constraint security_events_actor_check check (
    (actor_type = 'user'
      and actor_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    or (actor_type = 'anonymous' and actor_id is null)
    or (actor_type = 'service' and actor_id ~ '^system:[a-z][a-z0-9-]{1,48}$')
  ),
  constraint security_events_action_format check (
    action ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,3}$'
  ),
  constraint security_events_outcome_check check (outcome in ('success', 'failure')),
  constraint security_events_target_type_format check (
    target_type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,3}$'
  ),
  constraint security_events_target_id_length check (
    target_id is null or char_length(target_id) between 1 and 100
  ),
  constraint security_events_correlation_id_format check (
    correlation_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
  ),
  constraint security_events_user_agent_length check (
    user_agent is null or char_length(user_agent) <= 512
  ),
  constraint security_events_metadata_object check (jsonb_typeof(metadata) = 'object')
);
create index security_events_target_idx
  on audit.security_events (target_type, target_id, occurred_at desc);
create index security_events_time_idx on audit.security_events (occurred_at desc);

grant insert on audit.security_events to app_runtime;

-- Generalized immutability trigger (replaces the 0004 body; same behavior, names the table).
create or replace function audit.reject_mutation() returns trigger
  language plpgsql
  set search_path = pg_catalog
as $$
begin
  raise exception '%.% is append-only (% rejected)', tg_table_schema, tg_table_name, tg_op
    using errcode = 'P0001';
end;
$$;

create trigger security_events_no_update_delete
  before update or delete on audit.security_events
  for each row execute function audit.reject_mutation();

create trigger security_events_no_truncate
  before truncate on audit.security_events
  for each statement execute function audit.reject_mutation();
