create table public.tenants (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(btrim(name)) > 0),
  slug          text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]*$'),
  inbound_token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  is_sample     boolean not null default false,  -- demo tenants show a "Sample data" marker in the UI
  created_at    timestamptz not null default now()
);

create table public.memberships (
  user_id    uuid not null references auth.users (id) on delete cascade,
  tenant_id  uuid not null references public.tenants (id) on delete cascade,
  role       public.membership_role not null,
  created_at timestamptz not null default now(),
  primary key (user_id, tenant_id)
);
create index memberships_tenant_idx on public.memberships (tenant_id);

-- These read memberships, so they come after the table. security definer lets
-- policies on other tables call them without recursing into memberships RLS.
create function public.is_member(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.tenant_id = p_tenant and m.user_id = (select auth.uid())
  );
$$;

create function public.has_role(p_tenant uuid, p_roles public.membership_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.tenant_id = p_tenant
      and m.user_id = (select auth.uid())
      and m.role = any (p_roles)
  );
$$;

revoke execute on function public.is_member(uuid) from public, anon;
revoke execute on function public.has_role(uuid, public.membership_role[]) from public, anon;
grant execute on function public.is_member(uuid) to authenticated, service_role;
grant execute on function public.has_role(uuid, public.membership_role[]) to authenticated, service_role;

alter table public.tenants enable row level security;
alter table public.memberships enable row level security;

create policy tenants_select on public.tenants
  for select to authenticated
  using (public.is_member(id));

-- A user sees their own memberships; admins see everyone in their tenant.
create policy memberships_select on public.memberships
  for select to authenticated
  using (user_id = (select auth.uid()) or public.has_role(tenant_id, array['admin']::public.membership_role[]));
