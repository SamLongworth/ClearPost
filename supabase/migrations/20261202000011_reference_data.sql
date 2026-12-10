-- Reference data synced from Xero. Written only by server code (service role).

create table public.suppliers (
  id                     uuid primary key default gen_random_uuid(),
  tenant_id              uuid not null references public.tenants (id) on delete cascade,
  xero_contact_id        text not null,
  name                   text not null,
  is_supplier            boolean not null default false,
  is_customer            boolean not null default false,
  default_nominal        text,
  default_tax_type       text,
  bank_account_encrypted text,      -- ciphertext only (populated from Week 2)
  bank_account_key_version smallint,
  bank_account_hash      text,      -- keyed hash for comparison (populated from Week 2)
  active                 boolean not null default true,
  xero_updated_at        timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (tenant_id, xero_contact_id),
  unique (id, tenant_id),
  check ((bank_account_encrypted is null) = (bank_account_key_version is null))
);
create index suppliers_tenant_name_idx on public.suppliers (tenant_id, lower(name));
create trigger suppliers_updated_at before update on public.suppliers
  for each row execute function public.set_updated_at();

create table public.nominal_accounts (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete cascade,
  xero_account_id text not null,
  code            text,             -- Xero bank accounts can have no code
  name            text not null,
  type            text,
  class           text,
  status          text not null default 'ACTIVE',
  tax_type        text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, xero_account_id)
);
create index nominal_accounts_tenant_code_idx on public.nominal_accounts (tenant_id, code);
create trigger nominal_accounts_updated_at before update on public.nominal_accounts
  for each row execute function public.set_updated_at();

create table public.tax_rates (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references public.tenants (id) on delete cascade,
  tax_type              text not null,
  name                  text not null,
  effective_rate        numeric(7,4),
  status                text not null default 'ACTIVE',
  can_apply_to_expenses boolean,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (tenant_id, tax_type)
);
create trigger tax_rates_updated_at before update on public.tax_rates
  for each row execute function public.set_updated_at();

create table public.tracking_options (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id) on delete cascade,
  xero_category_id text not null,
  category_name    text not null,
  category_status  text not null default 'ACTIVE',
  xero_option_id   text not null,
  option_name      text not null,
  option_status    text not null default 'ACTIVE',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (tenant_id, xero_option_id)
);
create trigger tracking_options_updated_at before update on public.tracking_options
  for each row execute function public.set_updated_at();

-- invoices.supplier_id now points at a supplier in the same tenant.
alter table public.invoices
  add constraint invoices_supplier_fk
  foreign key (supplier_id, tenant_id) references public.suppliers (id, tenant_id);

alter table public.suppliers enable row level security;
alter table public.nominal_accounts enable row level security;
alter table public.tax_rates enable row level security;
alter table public.tracking_options enable row level security;

create policy suppliers_select on public.suppliers
  for select to authenticated using (public.is_member(tenant_id));
create policy nominal_accounts_select on public.nominal_accounts
  for select to authenticated using (public.is_member(tenant_id));
create policy tax_rates_select on public.tax_rates
  for select to authenticated using (public.is_member(tenant_id));
create policy tracking_options_select on public.tracking_options
  for select to authenticated using (public.is_member(tenant_id));

revoke all on public.suppliers, public.nominal_accounts, public.tax_rates, public.tracking_options from anon, authenticated;
grant select on public.nominal_accounts, public.tax_rates, public.tracking_options to authenticated;
-- Bank detail columns are deliberately left out: no client role can read them.
grant select (
  id, tenant_id, xero_contact_id, name, is_supplier, is_customer, default_nominal,
  default_tax_type, active, xero_updated_at, created_at, updated_at
) on public.suppliers to authenticated;
