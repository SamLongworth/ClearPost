create table public.module_entitlements (
  tenant_id  uuid not null references public.tenants (id) on delete cascade,
  module_key text not null check (module_key ~ '^[a-z][a-z0-9_]*$'),
  status     public.entitlement_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, module_key)
);
create trigger module_entitlements_updated_at before update on public.module_entitlements
  for each row execute function public.set_updated_at();

alter table public.module_entitlements enable row level security;

-- Read-only for members. Entitlements are changed by the operator.
create policy module_entitlements_select on public.module_entitlements
  for select to authenticated
  using (public.is_member(tenant_id));
