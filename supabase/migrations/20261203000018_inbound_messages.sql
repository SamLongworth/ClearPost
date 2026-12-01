-- One row per inbound email. Postmark retries deliveries, so the provider message id is unique
-- per tenant and makes intake idempotent. The subject line and body are never stored.
create table public.inbound_messages (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references public.tenants (id) on delete cascade,
  provider              text not null default 'postmark',
  provider_message_id   text not null,
  received_at           timestamptz not null default now(),
  from_address          text,
  attachment_count      smallint not null default 0,
  accepted_count        smallint not null default 0,
  status                text not null check (status in ('processed', 'ignored', 'too_large', 'error')),
  reason                text,             -- our own short plain-English reason
  alert_acknowledged_at timestamptz,
  alert_acknowledged_by uuid references auth.users (id) on delete set null,
  created_at            timestamptz not null default now(),
  unique (tenant_id, provider, provider_message_id),
  unique (id, tenant_id)
);
create index inbound_messages_alerts_idx on public.inbound_messages (tenant_id, created_at desc)
  where status in ('too_large', 'error') and alert_acknowledged_at is null;

alter table public.invoices
  add column inbound_message_id uuid,
  add constraint invoices_inbound_message_fk
    foreign key (inbound_message_id, tenant_id) references public.inbound_messages (id, tenant_id);

alter table public.inbound_messages enable row level security;

create policy inbound_messages_select on public.inbound_messages
  for select to authenticated using (public.is_member(tenant_id));

-- Admins and approvers can acknowledge an alert (only those two columns are writable).
create policy inbound_messages_acknowledge on public.inbound_messages
  for update to authenticated
  using (public.has_role(tenant_id, array['admin', 'approver']::public.membership_role[]))
  with check (public.has_role(tenant_id, array['admin', 'approver']::public.membership_role[]) and alert_acknowledged_by = (select auth.uid()));
create policy inbound_messages_acknowledge_requires_mfa on public.inbound_messages
  as restrictive for update to authenticated
  using (public.is_aal2()) with check (public.is_aal2());

revoke all on public.inbound_messages from anon, authenticated;
grant select on public.inbound_messages to authenticated;
grant update (alert_acknowledged_at, alert_acknowledged_by) on public.inbound_messages to authenticated;
