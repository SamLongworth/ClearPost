create table public.invoice_lines (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete cascade,
  invoice_id   uuid not null,
  line_no      smallint not null check (line_no > 0),
  description  text,
  quantity     numeric(14,4),
  unit_amount  numeric(14,4),
  net          numeric(14,2),
  vat          numeric(14,2),
  vat_rate     numeric(5,2),          -- percent as printed on the invoice, e.g. 20.00
  nominal      text,                  -- must be a code in the tenant's chart (checked in code)
  tax_type     text,                  -- must be a tax_type in the tenant's tax_rates (checked in code)
  tracking     jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (invoice_id, line_no),
  foreign key (invoice_id, tenant_id) references public.invoices (id, tenant_id) on delete cascade
);
create index invoice_lines_invoice_idx on public.invoice_lines (invoice_id);
create trigger invoice_lines_updated_at before update on public.invoice_lines
  for each row execute function public.set_updated_at();

alter table public.invoice_lines enable row level security;

create policy invoice_lines_select on public.invoice_lines
  for select to authenticated using (public.is_member(tenant_id));

-- Admins and approvers may change coding only. Lines are created by the pipeline (service role).
create policy invoice_lines_update on public.invoice_lines
  for update to authenticated
  using (public.has_role(tenant_id, array['admin', 'approver']::public.membership_role[]))
  with check (public.has_role(tenant_id, array['admin', 'approver']::public.membership_role[]));

-- Posted invoices are frozen: their lines cannot be edited by users.
create policy invoice_lines_update_not_posted on public.invoice_lines
  as restrictive for update to authenticated
  using (
    public.is_aal2()
    and not exists (
      select 1 from public.invoices i
      where i.id = invoice_lines.invoice_id and i.tenant_id = invoice_lines.tenant_id and i.status = 'posted'
    )
  )
  with check (public.is_aal2());

revoke all on public.invoice_lines from anon, authenticated;
grant select on public.invoice_lines to authenticated;
grant update (nominal, tax_type, tracking) on public.invoice_lines to authenticated;
