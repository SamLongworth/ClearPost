-- Stage C: live email intake (docs/inbound-email.md). Builds on 0018 (inbound_messages).
--
--  1. The intake address is admin-only. Its secret part (tenants.inbound_token) is no longer readable by every
--     member: signed-in users keep every other tenant column, and admins with two-step verification read the
--     token through inbound_token_for_admin().
--  2. inbound_messages gains the outcomes the handler now records (receiving, duplicate, rate_limited,
--     too_many_attachments, forwarding_confirmation), a hash of the email's own Message-ID header (never the
--     header itself) and an index for the hourly limit per address.
--  3. inbound_attachments: one row per accepted attachment, unique per tenant and file hash, so the same file
--     can never become two invoices (Postmark retries, the same email forwarded twice, two mailboxes forwarding
--     one email). Server only.
--  4. inbound_forwarding_codes: Gmail's forwarding confirmation codes, shown only to the owning tenant's admins.
--  5. invoices.discarded_at / discard_reason: an emailed attachment that the reading flow says is not an
--     invoice is dropped. It is closed as "rejected" (every approval and posting guard already treats that as
--     final), marked discarded, hidden from the queue, search and metrics, and its file deleted. The row stays
--     only because the audit trail and the AI cost records refer to it.
--
-- Retention (docs/inbound-email.md, "What is kept and for how long"): subject, body and headers are never stored;
-- sender addresses on inbound_messages are cleared after 30 days and forwarding codes deleted after 7 days by the
-- daily retention job.

-- ---------------------------------------------------------------- 1. the token is admin-only
revoke select on public.tenants from authenticated;
grant select (id, name, slug, is_sample, created_at, live_posting_enabled, live_posting_changed_at) on public.tenants to authenticated;

create function public.inbound_token_for_admin(p_tenant uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_token text;
begin
  if not public.has_role(p_tenant, array['admin']::public.membership_role[]) or not public.is_aal2() then
    raise exception 'only an admin with two-step verification can see the intake address' using errcode = '42501';
  end if;
  select inbound_token into v_token from public.tenants where id = p_tenant;
  return v_token;
end;
$$;
revoke execute on function public.inbound_token_for_admin(uuid) from public, anon;
grant execute on function public.inbound_token_for_admin(uuid) to authenticated;

-- ---------------------------------------------------------------- 2. inbound_messages
alter table public.inbound_messages drop constraint inbound_messages_status_check;
alter table public.inbound_messages add constraint inbound_messages_status_check check (status in (
  'receiving', 'processed', 'ignored', 'too_large', 'too_many_attachments', 'rate_limited', 'duplicate', 'forwarding_confirmation', 'error'
));
alter table public.inbound_messages
  add column email_message_hash text check (email_message_hash ~ '^[0-9a-f]{64}$'),
  add column sender_cleared_at  timestamptz;
create index inbound_messages_tenant_received_idx on public.inbound_messages (tenant_id, received_at desc);
create index inbound_messages_email_hash_idx on public.inbound_messages (tenant_id, email_message_hash) where email_message_hash is not null;

drop index public.inbound_messages_alerts_idx;
create index inbound_messages_alerts_idx on public.inbound_messages (tenant_id, created_at desc)
  where status in ('too_large', 'too_many_attachments', 'rate_limited', 'error') and alert_acknowledged_at is null;

-- ---------------------------------------------------------------- 3. inbound_attachments (server only)
create table public.inbound_attachments (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete cascade,
  sha256             text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  inbound_message_id uuid not null,
  invoice_id         uuid not null, -- the invoice this attachment became (created just after this row)
  created_at         timestamptz not null default now(),
  unique (tenant_id, sha256),
  foreign key (inbound_message_id, tenant_id) references public.inbound_messages (id, tenant_id) on delete cascade
);
alter table public.inbound_attachments enable row level security;
-- No policies and no grants: only the server (service role) reads or writes it.
revoke all on public.inbound_attachments from anon, authenticated;

-- ---------------------------------------------------------------- 4. inbound_forwarding_codes
create table public.inbound_forwarding_codes (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete cascade,
  inbound_message_id uuid not null,
  provider           text not null default 'gmail' check (provider in ('gmail')),
  code               text not null check (code ~ '^[0-9]{6,12}$'),
  for_address        text check (length(for_address) <= 320),
  received_at        timestamptz not null default now(),
  unique (inbound_message_id),
  foreign key (inbound_message_id, tenant_id) references public.inbound_messages (id, tenant_id) on delete cascade
);
create index inbound_forwarding_codes_tenant_idx on public.inbound_forwarding_codes (tenant_id, received_at desc);
alter table public.inbound_forwarding_codes enable row level security;

create policy inbound_forwarding_codes_select on public.inbound_forwarding_codes
  for select to authenticated
  using (public.has_role(tenant_id, array['admin']::public.membership_role[]));
create policy inbound_forwarding_codes_select_requires_mfa on public.inbound_forwarding_codes
  as restrictive for select to authenticated
  using (public.is_aal2());

revoke all on public.inbound_forwarding_codes from anon, authenticated;
grant select on public.inbound_forwarding_codes to authenticated;

-- ---------------------------------------------------------------- 5. dropped (not an invoice)
alter table public.invoices
  add column discarded_at   timestamptz,
  add column discard_reason text check (length(discard_reason) <= 300),
  add constraint invoices_discarded_is_rejected check (discarded_at is null or status = 'rejected');

-- Signed-in users can never mark, unmark or re-word a dropped document (the server does it).
create function public.invoices_protect_discard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.discarded_at is not null or new.discard_reason is not null then
      raise exception 'only the system drops a document' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.discarded_at is distinct from old.discarded_at or new.discard_reason is distinct from old.discard_reason then
    raise exception 'only the system drops a document' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.invoices_protect_discard() from public, anon, authenticated;
create trigger invoices_protect_discard before insert or update on public.invoices
  for each row execute function public.invoices_protect_discard();
