create table public.coding_rules (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  supplier_id uuid,
  match_text  text check (match_text is null or length(btrim(match_text)) > 0),  -- description contains (case-insensitive)
  nominal     text not null,
  tax_type    text,
  tracking    jsonb,
  source      text not null check (source in ('learned', 'manual')),
  active      boolean not null default true,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  foreign key (supplier_id, tenant_id) references public.suppliers (id, tenant_id) on delete cascade,
  check (supplier_id is not null or match_text is not null)
);
create index coding_rules_tenant_idx on public.coding_rules (tenant_id, supplier_id) where active;
create trigger coding_rules_updated_at before update on public.coding_rules
  for each row execute function public.set_updated_at();

-- What each supplier's bills have been coded to before: counts only, no amounts.
-- Built from Xero bill history and from invoices posted through Clearpost.
create table public.supplier_coding_history (
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  supplier_id uuid not null,
  nominal     text not null,
  tax_type    text not null default '',
  uses        integer not null check (uses > 0),
  last_used   date,
  updated_at  timestamptz not null default now(),
  primary key (tenant_id, supplier_id, nominal, tax_type),
  foreign key (supplier_id, tenant_id) references public.suppliers (id, tenant_id) on delete cascade
);
create trigger supplier_coding_history_updated_at before update on public.supplier_coding_history
  for each row execute function public.set_updated_at();

alter table public.coding_rules enable row level security;
alter table public.supplier_coding_history enable row level security;

create policy coding_rules_select on public.coding_rules
  for select to authenticated using (public.is_member(tenant_id));
create policy coding_rules_insert on public.coding_rules
  for insert to authenticated
  with check (public.has_role(tenant_id, array['admin', 'approver']::public.membership_role[]));
create policy coding_rules_update on public.coding_rules
  for update to authenticated
  using (public.has_role(tenant_id, array['admin', 'approver']::public.membership_role[]))
  with check (public.has_role(tenant_id, array['admin', 'approver']::public.membership_role[]));
create policy coding_rules_insert_requires_mfa on public.coding_rules
  as restrictive for insert to authenticated with check (public.is_aal2());
create policy coding_rules_update_requires_mfa on public.coding_rules
  as restrictive for update to authenticated using (public.is_aal2()) with check (public.is_aal2());

create policy supplier_coding_history_select on public.supplier_coding_history
  for select to authenticated using (public.is_member(tenant_id));

revoke all on public.coding_rules, public.supplier_coding_history from anon, authenticated;
grant select on public.coding_rules, public.supplier_coding_history to authenticated;
grant insert (tenant_id, supplier_id, match_text, nominal, tax_type, tracking, source, active, created_by) on public.coding_rules to authenticated;
grant update (supplier_id, match_text, nominal, tax_type, tracking, active) on public.coding_rules to authenticated;
