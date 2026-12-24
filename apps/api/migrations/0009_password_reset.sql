-- 0009 · Password reset (P0.5d; 09 §5.14; FR-IAM-09; strategy §8.12).
--
-- iam.password_reset_tokens is global like the other credential tables of 0005: a reset
-- belongs to a person, not to a tenant. Every request inserts one row, also for an address
-- without an account (identity_id null), so a request does the same work in both cases and its
-- duration says nothing. The worker drops rows without an account when it handles them.
--
-- Only the SHA-256 digest of the link's token is stored. The worker creates the token when it
-- sends the email, so the token exists in the email and nowhere else.

create table iam.password_reset_tokens (
  id           uuid        not null default gen_random_uuid(),
  identity_id  uuid,
  -- Null until the email is being sent, and again once the link has been used.
  token_digest bytea,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  used_at      timestamptz,
  constraint password_reset_tokens_pkey primary key (id),
  constraint password_reset_tokens_identity_fkey foreign key (identity_id)
    references iam.identities (id),
  constraint password_reset_tokens_digest_key unique (token_digest),
  constraint password_reset_tokens_digest_length check (
    token_digest is null or octet_length(token_digest) = 32
  ),
  -- A link always belongs to an account, and a used link has no digest left to match.
  constraint password_reset_tokens_digest_state check (
    token_digest is null or (identity_id is not null and used_at is null)
  )
);
create index password_reset_tokens_identity_idx on iam.password_reset_tokens (identity_id);

grant select, insert, delete on iam.password_reset_tokens to app_runtime;
grant update (token_digest, used_at) on iam.password_reset_tokens to app_runtime;
