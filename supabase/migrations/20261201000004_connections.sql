create table public.connections (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id) on delete cascade,
  provider          text not null check (provider in ('xero', 'mailbox', 'sage')),
  external_org_id   text,
  external_org_name text,
  scopes            text[] not null default '{}',
  status            public.connection_status not null default 'connected',
  last_synced_at    timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tenant_id, provider),
  unique (id, tenant_id)
);
create trigger connections_updated_at before update on public.connections
  for each row execute function public.set_updated_at();

-- Ciphertext lives apart from the connection row so that no client-facing
-- policy or grant can ever reach it. Only the service role (server code) can.
create table public.connection_secrets (
  connection_id    uuid primary key,
  tenant_id        uuid not null,
  encrypted_tokens text not null,
  updated_at       timestamptz not null default now(),
  foreign key (connection_id, tenant_id)
    references public.connections (id, tenant_id) on delete cascade
);
create trigger connection_secrets_updated_at before update on public.connection_secrets
  for each row execute function public.set_updated_at();

alter table public.connections enable row level security;
alter table public.connection_secrets enable row level security;

create policy connections_select on public.connections
  for select to authenticated
  using (public.is_member(tenant_id));

-- connection_secrets: RLS is on and there are deliberately no policies for any client role.
