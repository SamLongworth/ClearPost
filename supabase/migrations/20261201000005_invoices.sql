create table public.invoices (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants (id) on delete cascade,
  source               public.invoice_source not null,
  file_path            text,
  file_sha256          text check (file_sha256 is null or file_sha256 ~ '^[0-9a-f]{64}$'),
  received_at          timestamptz not null default now(),
  doc_type             public.doc_type not null default 'invoice',
  status               public.invoice_status not null default 'received',
  supplier_id          uuid,  -- FK to suppliers is added when that table exists (Week 1, Days 3 to 4)
  supplier_name_raw    text,
  invoice_number       text,
  invoice_date         date,
  due_date             date,
  currency             char(3) not null default 'GBP',
  net                  numeric(14,2),
  vat                  numeric(14,2),
  gross                numeric(14,2),
  nominal_suggested    text,
  tax_type_suggested   text,
  tracking_suggested   jsonb,
  confidence           smallint check (confidence between 0 and 100),
  checks               jsonb not null default '{}'::jsonb,
  extraction           jsonb,
  model_used           text,
  cost_pence           integer check (cost_pence >= 0),
  approver_id          uuid references auth.users (id) on delete set null,
  approved_at          timestamptz,
  second_approver_id   uuid references auth.users (id) on delete set null,  -- reserved, unused in v1
  second_approved_at   timestamptz,
  xero_invoice_id      text,
  posted_at            timestamptz,
  error                text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (id, tenant_id)
);
create index invoices_tenant_status_idx on public.invoices (tenant_id, status);
create index invoices_tenant_received_idx on public.invoices (tenant_id, received_at desc);
create index invoices_tenant_sha_idx on public.invoices (tenant_id, file_sha256) where file_sha256 is not null;
create index invoices_tenant_supplier_number_idx on public.invoices (tenant_id, supplier_name_raw, invoice_number);
create trigger invoices_updated_at before update on public.invoices
  for each row execute function public.set_updated_at();

alter table public.invoices enable row level security;

create policy invoices_select on public.invoices
  for select to authenticated
  using (public.is_member(tenant_id));

-- Admins and approvers may create and edit invoices. Viewers are read-only.
-- Users can never set posting fields (the posting worker uses the service role),
-- and an approver_id, if set, must be the signed-in user: nobody can approve as someone else.
create policy invoices_insert on public.invoices
  for insert to authenticated
  with check (
    public.has_role(tenant_id, array['admin', 'approver']::public.membership_role[])
    and (approver_id is null or approver_id = (select auth.uid()))
    and second_approver_id is null
    and xero_invoice_id is null
    and posted_at is null
  );

create policy invoices_update on public.invoices
  for update to authenticated
  using (public.has_role(tenant_id, array['admin', 'approver']::public.membership_role[]))
  with check (
    public.has_role(tenant_id, array['admin', 'approver']::public.membership_role[])
    and (approver_id is null or approver_id = (select auth.uid()))
    and second_approver_id is null
    and xero_invoice_id is null
    and posted_at is null
  );
