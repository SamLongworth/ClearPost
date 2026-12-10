-- Bank details are never stored in plain text. Each is kept as:
--   *_encrypted  AES-256-GCM ciphertext (ENCRYPTION_KEYS, versioned)
--   bank_hash    keyed HMAC-SHA256 (BANK_HASH_KEY) of the normalised details, for comparison
--   display      masked text for the UI, for example "Sort code 99-01-23, account ending 1234"
-- No client role can read the ciphertext or the hash.

-- Supplier bank detail columns move out of suppliers: a supplier can have several accounts,
-- and each needs its own verification record.
alter table public.suppliers
  drop constraint suppliers_check,
  drop column bank_account_encrypted,
  drop column bank_account_key_version,
  drop column bank_account_hash,
  add column tax_number     text,   -- VAT number from Xero (TaxNumber)
  add column company_number text;   -- Companies House number from Xero (CompanyNumber)

create index suppliers_tenant_tax_idx on public.suppliers (tenant_id, tax_number) where tax_number is not null;
grant select (tax_number, company_number) on public.suppliers to authenticated;

create table public.supplier_bank_accounts (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete cascade,
  supplier_id        uuid not null,
  bank_encrypted     text not null,
  key_version        smallint not null check (key_version > 0),
  bank_hash          text not null,
  hash_key_version   smallint not null check (hash_key_version > 0),
  display            text not null,
  status             text not null default 'unverified' check (status in ('unverified', 'verified', 'superseded')),
  source             text not null check (source in ('xero', 'invoice', 'manual')),
  first_invoice_id   uuid,
  verified_by        uuid references auth.users (id) on delete set null,
  verified_at        timestamptz,
  verified_note      text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (tenant_id, supplier_id, bank_hash),
  foreign key (supplier_id, tenant_id) references public.suppliers (id, tenant_id) on delete cascade,
  check (status <> 'verified' or (verified_at is not null and verified_note is not null and length(btrim(verified_note)) > 0))
);
create index supplier_bank_accounts_lookup_idx on public.supplier_bank_accounts (tenant_id, supplier_id, status);
create trigger supplier_bank_accounts_updated_at before update on public.supplier_bank_accounts
  for each row execute function public.set_updated_at();

create table public.invoice_bank_details (
  invoice_id       uuid primary key,
  tenant_id        uuid not null references public.tenants (id) on delete cascade,
  bank_encrypted   text not null,
  key_version      smallint not null check (key_version > 0),
  bank_hash        text not null,
  hash_key_version smallint not null check (hash_key_version > 0),
  display          text not null,
  created_at       timestamptz not null default now(),
  foreign key (invoice_id, tenant_id) references public.invoices (id, tenant_id) on delete cascade
);

alter table public.supplier_bank_accounts enable row level security;
alter table public.invoice_bank_details enable row level security;

create policy supplier_bank_accounts_select on public.supplier_bank_accounts
  for select to authenticated using (public.is_member(tenant_id));
create policy invoice_bank_details_select on public.invoice_bank_details
  for select to authenticated using (public.is_member(tenant_id));

revoke all on public.supplier_bank_accounts, public.invoice_bank_details from anon, authenticated;
-- Display and verification columns only. Never the ciphertext or the hash.
grant select (id, tenant_id, supplier_id, display, status, source, first_invoice_id, verified_by, verified_at, verified_note, created_at, updated_at)
  on public.supplier_bank_accounts to authenticated;
grant select (invoice_id, tenant_id, display, created_at) on public.invoice_bank_details to authenticated;
