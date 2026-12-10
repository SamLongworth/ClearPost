-- Token storage details and connection state for the Xero integration.

-- key_version: which encryption key sealed encrypted_tokens, so keys can rotate.
-- version: optimistic-concurrency counter, so two refreshes cannot overwrite each other.
alter table public.connection_secrets
  add column key_version smallint not null default 1 check (key_version > 0),
  add column version integer not null default 0,
  add column access_token_expires_at timestamptz,
  add column refresh_token_issued_at timestamptz;
alter table public.connection_secrets alter column key_version drop default;

alter table public.connections
  add column external_connection_id text,             -- Xero's connection id (not a secret)
  add column connected_by uuid references auth.users (id) on delete set null,
  add column sync_cursors jsonb not null default '{}'::jsonb,
  add column last_full_sync_at timestamptz,
  add column last_sync_error text,                    -- our own short message, never a response body
  add column rate_limited_until timestamptz;

-- One Xero organisation can belong to only one tenant at a time.
create unique index connections_one_tenant_per_org
  on public.connections (provider, external_org_id)
  where external_org_id is not null and status <> 'disconnected';
