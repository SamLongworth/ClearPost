create table public.tenant_settings (
  tenant_id             uuid primary key references public.tenants (id) on delete cascade,
  retention_days        integer not null default 7 check (retention_days >= 1),
  approval_threshold    numeric(14,2) check (approval_threshold is null or approval_threshold >= 0),
  auto_ready_confidence smallint not null default 90 check (auto_ready_confidence between 0 and 100),
  updated_at            timestamptz not null default now()
);
create trigger tenant_settings_updated_at before update on public.tenant_settings
  for each row execute function public.set_updated_at();

create function public.create_default_tenant_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.tenant_settings (tenant_id) values (new.id);
  return new;
end;
$$;
revoke execute on function public.create_default_tenant_settings() from public, anon, authenticated;

create trigger tenants_default_settings after insert on public.tenants
  for each row execute function public.create_default_tenant_settings();

alter table public.tenant_settings enable row level security;

create policy tenant_settings_select on public.tenant_settings
  for select to authenticated
  using (public.is_member(tenant_id));

create policy tenant_settings_update on public.tenant_settings
  for update to authenticated
  using (public.has_role(tenant_id, array['admin']::public.membership_role[]))
  with check (public.has_role(tenant_id, array['admin']::public.membership_role[]));
