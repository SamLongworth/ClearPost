-- Week 3, stage 3: bank verification (docs/week3-plan.md, "Stage 3: bank verification").
--
--  * verify_bank_details(): admins only, with two-step verification. It records the verification (who, when,
--    how, a note, the masked details) and the verifier on the invoice, writes the audit event, sends the
--    invoice back to needs_review with its checks cleared (so it cannot be approved until they run again) and
--    queues the invoice.bank_verify job, in one transaction.
--  * The job (server) re-seals the details under the supplier's own record, supersedes the supplier's other
--    accounts, and runs the checks again. Re-sealing needs the encryption keys, which the database never has.
--  * bank_verifications is append-only for what was recorded; only the server may move its state on.
--  * log_event refuses the new system event types, and two stage 2 types it was missing.

create table public.bank_verifications (
  id                      uuid primary key default gen_random_uuid(),
  tenant_id               uuid not null references public.tenants (id) on delete cascade,
  invoice_id              uuid not null,
  supplier_id             uuid not null,
  verified_by             uuid not null references auth.users (id),
  method                  text not null check (method in ('phone_known_number', 'in_person', 'other')),
  note                    text not null check (length(btrim(note)) between 1 and 1000),
  display                 text not null,
  bank_hash               text not null,
  hash_key_version        smallint not null check (hash_key_version > 0),
  state                   text not null default 'pending' check (state in ('pending', 'applied', 'failed')),
  supplier_bank_account_id uuid references public.supplier_bank_accounts (id) on delete set null,
  applied_at              timestamptz,
  created_at              timestamptz not null default now(),
  foreign key (invoice_id, tenant_id) references public.invoices (id, tenant_id) on delete cascade,
  foreign key (supplier_id, tenant_id) references public.suppliers (id, tenant_id) on delete cascade
);
create index bank_verifications_invoice_idx on public.bank_verifications (tenant_id, invoice_id, created_at desc);
-- At most one verification being applied per invoice.
create unique index bank_verifications_one_pending on public.bank_verifications (invoice_id) where state = 'pending';

-- What was recorded never changes; the server only moves state on (pending -> applied or failed).
create function public.bank_verifications_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'bank_verifications is append-only (DELETE not permitted)' using errcode = '42501';
  end if;
  if new.tenant_id is distinct from old.tenant_id or new.invoice_id is distinct from old.invoice_id
     or new.supplier_id is distinct from old.supplier_id or new.verified_by is distinct from old.verified_by
     or new.method is distinct from old.method or new.note is distinct from old.note or new.display is distinct from old.display
     or new.bank_hash is distinct from old.bank_hash or new.hash_key_version is distinct from old.hash_key_version
     or new.created_at is distinct from old.created_at then
    raise exception 'a recorded bank verification cannot be changed' using errcode = '42501';
  end if;
  if old.state <> 'pending' and new.state is distinct from old.state then
    raise exception 'a finished bank verification cannot change state' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.bank_verifications_immutable() from public, anon, authenticated;
create trigger bank_verifications_immutable before update or delete on public.bank_verifications
  for each row execute function public.bank_verifications_immutable();

alter table public.bank_verifications enable row level security;
revoke all on public.bank_verifications from anon, authenticated;
create policy bank_verifications_select on public.bank_verifications for select to authenticated using (public.can_view_invoice(tenant_id, invoice_id));
create policy bank_verifications_select_requires_mfa on public.bank_verifications as restrictive for select to authenticated using (public.is_aal2());
-- Never the hash.
grant select (id, tenant_id, invoice_id, supplier_id, verified_by, method, note, display, state, applied_at, created_at)
  on public.bank_verifications to authenticated;

-- ------------------------------------------------------------------ verifying

create function public.verify_bank_details(p_invoice uuid, p_method text, p_note text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv  public.invoices := public.decision_target(p_invoice, array['admin', 'approver']::public.membership_role[]);
  v_uid  uuid := (select auth.uid());
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_bank public.invoice_bank_details;
  v_id   uuid;
  v_how  text;
begin
  if not public.has_role(v_inv.tenant_id, array['admin']::public.membership_role[]) then
    raise exception 'Only an admin can verify bank details.' using errcode = '42501';
  end if;
  if p_method is null or p_method not in ('phone_known_number', 'in_person', 'other') then
    raise exception 'Choose how you confirmed the bank details.' using errcode = '22023';
  end if;
  if v_note is null then raise exception 'Add a note saying how you confirmed the bank details.' using errcode = '22023'; end if;
  if length(v_note) > 1000 then raise exception 'The note is too long (1,000 characters at most).' using errcode = '22001'; end if;
  if v_inv.status not in ('needs_review', 'ready', 'flagged') then
    raise exception 'Bank details can only be verified on an invoice awaiting approval.' using errcode = '42501';
  end if;
  if exists (select 1 from public.bank_verifications b where b.invoice_id = v_inv.id and b.state = 'pending') then
    raise exception 'A bank verification for this invoice is already being applied.' using errcode = '42501';
  end if;
  if v_inv.checked_at is null then raise exception 'The checks have not run yet.' using errcode = '42501'; end if;
  if v_inv.supplier_id is null then
    raise exception 'The invoice is not linked to a supplier, so there is no supplier record to verify against.' using errcode = '42501';
  end if;
  select * into v_bank from public.invoice_bank_details where invoice_id = v_inv.id and tenant_id = v_inv.tenant_id;
  if not found then raise exception 'This invoice has no readable bank details to verify.' using errcode = '42501'; end if;
  if not exists (
    select 1 from jsonb_array_elements(coalesce(v_inv.checks->'results', '[]'::jsonb)) r
    where r->>'check' = 'bank' and r->>'result' in ('warn', 'fail')
  ) then
    raise exception 'The bank check did not raise anything to verify.' using errcode = '42501';
  end if;

  insert into public.bank_verifications (tenant_id, invoice_id, supplier_id, verified_by, method, note, display, bank_hash, hash_key_version)
    values (v_inv.tenant_id, v_inv.id, v_inv.supplier_id, v_uid, p_method, v_note, v_bank.display, v_bank.bank_hash, v_bank.hash_key_version)
    returning id into v_id;

  -- The verifier is recorded (so they cannot approve it), and the checks must run again before anyone can.
  update public.invoices
     set bank_verified_by = v_uid, status = 'needs_review', checked_at = null,
         error = 'Bank details verified by an admin. The checks are running again.'
   where id = v_inv.id;

  insert into public.jobs (tenant_id, type, payload, idempotency_key)
    values (v_inv.tenant_id, 'invoice.bank_verify', jsonb_build_object('verificationId', v_id, 'invoiceId', v_inv.id), 'invoice.bank_verify:' || v_id)
    on conflict (tenant_id, idempotency_key) do nothing;

  v_how := case p_method when 'phone_known_number' then 'phone call to a number already held' when 'in_person' then 'in person' else 'other (see note)' end;
  perform public.write_decision_event(v_inv, 'invoice.bank_verified', jsonb_build_object(
    'summary', 'Bank details verified (' || v_how || '): ' || v_bank.display,
    'method', p_method, 'display', v_bank.display, 'note', true, 'verification_id', v_id));
  return 'needs_review';
end;
$$;

-- ------------------------------------------------------------------ audit: system events cannot be forged

create or replace function public.log_event(p_tenant uuid, p_invoice uuid, p_event_type text, p_detail jsonb default '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_id  bigint;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not public.is_aal2() then
    raise exception 'two-step verification required' using errcode = '42501';
  end if;
  if not public.has_role(p_tenant, array['admin', 'approver']::public.membership_role[]) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if p_event_type in ('invoice.received', 'invoice.extracted', 'invoice.extraction_failed', 'invoice.checked', 'invoice.duplicate_detected',
                      'invoice.unreadable', 'invoice.posted', 'invoice.posting_failed', 'xero.needs_reauth', 'xero.sync_completed',
                      -- written only by the decision functions
                      'invoice.approved', 'invoice.rejected', 'invoice.sent_back', 'invoice.assigned', 'invoice.unassigned',
                      'invoice.held', 'invoice.hold_released', 'invoice.post_requested', 'invoice.bank_verified',
                      -- written only by posting (stage 2)
                      'invoice.posting_started', 'invoice.posting_waiting', 'invoice.posting_adopted', 'invoice.posted_to_xero',
                      'invoice.attachment_added', 'invoice.posting_retried', 'invoice.xero_draft_created', 'invoice.xero_draft_adopted',
                      -- written only by bank verification (stage 3)
                      'invoice.bank_account_verified', 'invoice.bank_verification_failed')
     or p_event_type like 'system.%' then
    raise exception 'that event type is written by the system' using errcode = '42501';
  end if;
  if p_invoice is not null and not exists (
    select 1 from public.invoices i where i.id = p_invoice and i.tenant_id = p_tenant
  ) then
    raise exception 'invoice not found in tenant' using errcode = '42501';
  end if;

  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
  values (p_tenant, p_invoice, 'user', v_uid, p_event_type, coalesce(p_detail, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;

do $$
begin
  execute 'revoke execute on function public.verify_bank_details(uuid, text, text) from public, anon';
  execute 'grant execute on function public.verify_bank_details(uuid, text, text) to authenticated';
end;
$$;
