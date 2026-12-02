-- Week 3, stage 3b: bank details from Xero, keeping earlier accounts, re-checking (docs/week3-plan.md).
--
--  * Suppliers remember whether a sync has seen their Xero bank details (so the first sync is a baseline,
--    not a "change"), and whether Xero holds details Clearpost cannot read. Xero's raw text is never stored.
--  * A Xero-sourced account that replaced different details carries xero_changed_at; invoices matching it
--    warn until an admin acknowledges the change (acknowledge_xero_bank_change) or for 7 days.
--  * verify_bank_details gains p_keep_existing: the supplier still uses its earlier account too.
--  * log_event refuses the new system event types.

alter table public.suppliers
  add column xero_bank_seen_at    timestamptz,
  add column xero_bank_unreadable boolean not null default false;
grant select (xero_bank_seen_at, xero_bank_unreadable) on public.suppliers to authenticated;

alter table public.supplier_bank_accounts
  add column xero_changed_at        timestamptz,
  add column change_acknowledged_at timestamptz,
  add column change_acknowledged_by uuid references auth.users (id) on delete set null;
grant select (xero_changed_at, change_acknowledged_at, change_acknowledged_by) on public.supplier_bank_accounts to authenticated;

alter table public.bank_verifications add column keep_existing boolean not null default false;
grant select (keep_existing) on public.bank_verifications to authenticated;

-- The append-only guard from 0027, now covering keep_existing too.
create or replace function public.bank_verifications_immutable()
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
     or new.keep_existing is distinct from old.keep_existing or new.created_at is distinct from old.created_at then
    raise exception 'a recorded bank verification cannot be changed' using errcode = '42501';
  end if;
  if old.state <> 'pending' and new.state is distinct from old.state then
    raise exception 'a finished bank verification cannot change state' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ------------------------------------------------------------------ verifying, with "keep the earlier account too"

drop function public.verify_bank_details(uuid, text, text);
create function public.verify_bank_details(p_invoice uuid, p_method text, p_note text, p_keep_existing boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv  public.invoices := public.decision_target(p_invoice, array['admin', 'approver']::public.membership_role[]);
  v_uid  uuid := (select auth.uid());
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_keep boolean := coalesce(p_keep_existing, false);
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

  insert into public.bank_verifications (tenant_id, invoice_id, supplier_id, verified_by, method, note, display, bank_hash, hash_key_version, keep_existing)
    values (v_inv.tenant_id, v_inv.id, v_inv.supplier_id, v_uid, p_method, v_note, v_bank.display, v_bank.bank_hash, v_bank.hash_key_version, v_keep)
    returning id into v_id;

  update public.invoices
     set bank_verified_by = v_uid, status = 'needs_review', checked_at = null,
         error = 'Bank details verified by an admin. The checks are running again.'
   where id = v_inv.id;

  insert into public.jobs (tenant_id, type, payload, idempotency_key)
    values (v_inv.tenant_id, 'invoice.bank_verify', jsonb_build_object('verificationId', v_id, 'invoiceId', v_inv.id), 'invoice.bank_verify:' || v_id)
    on conflict (tenant_id, idempotency_key) do nothing;

  v_how := case p_method when 'phone_known_number' then 'phone call to a number already held' when 'in_person' then 'in person' else 'other (see note)' end;
  perform public.write_decision_event(v_inv, 'invoice.bank_verified', jsonb_build_object(
    'summary', 'Bank details verified (' || v_how || '): ' || v_bank.display || case when v_keep then '. Earlier account kept on file' else '' end,
    'method', p_method, 'display', v_bank.display, 'note', true, 'keep_existing', v_keep, 'verification_id', v_id));
  return 'needs_review';
end;
$$;

-- ------------------------------------------------------------------ acknowledging a change of bank details in Xero

create function public.acknowledge_xero_bank_change(p_invoice uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv  public.invoices := public.decision_target(p_invoice, array['admin', 'approver']::public.membership_role[]);
  v_uid  uuid := (select auth.uid());
  v_bank public.invoice_bank_details;
  v_acc  public.supplier_bank_accounts;
begin
  if not public.has_role(v_inv.tenant_id, array['admin']::public.membership_role[]) then
    raise exception 'Only an admin can acknowledge a change of bank details.' using errcode = '42501';
  end if;
  if v_inv.status not in ('needs_review', 'ready', 'flagged') then
    raise exception 'Only an invoice awaiting approval can be used to acknowledge a change.' using errcode = '42501';
  end if;
  select * into v_bank from public.invoice_bank_details where invoice_id = v_inv.id and tenant_id = v_inv.tenant_id;
  select * into v_acc from public.supplier_bank_accounts a
   where a.tenant_id = v_inv.tenant_id and a.supplier_id = v_inv.supplier_id and a.bank_hash = v_bank.bank_hash
     and a.source = 'xero' and a.status = 'unverified' and a.xero_changed_at is not null and a.change_acknowledged_at is null
   for update;
  if v_inv.supplier_id is null or v_bank.invoice_id is null or v_acc.id is null then
    raise exception 'There is no unacknowledged change of bank details in Xero for this invoice.' using errcode = '42501';
  end if;

  update public.supplier_bank_accounts set change_acknowledged_at = clock_timestamp(), change_acknowledged_by = v_uid where id = v_acc.id;
  perform public.write_decision_event(v_inv, 'invoice.xero_bank_change_acknowledged', jsonb_build_object(
    'summary', 'Change of bank details in Xero acknowledged: ' || v_acc.display, 'display', v_acc.display, 'account_id', v_acc.id));
  -- The supplier's open invoices are checked again (this one included).
  insert into public.jobs (tenant_id, type, payload, idempotency_key)
    values (v_inv.tenant_id, 'supplier.bank_recheck', jsonb_build_object('supplierId', v_inv.supplier_id, 'cause', 'ack:' || v_acc.id), 'supplier.bank_recheck:ack:' || v_acc.id)
    on conflict (tenant_id, idempotency_key) do nothing;
  return 'acknowledged';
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
                      'invoice.xero_bank_change_acknowledged',
                      -- written only by posting (stage 2)
                      'invoice.posting_started', 'invoice.posting_waiting', 'invoice.posting_adopted', 'invoice.posted_to_xero',
                      'invoice.attachment_added', 'invoice.posting_retried', 'invoice.xero_draft_created', 'invoice.xero_draft_adopted',
                      -- written only by bank verification and the Xero bank sync (stage 3)
                      'invoice.bank_account_verified', 'invoice.bank_verification_failed', 'invoice.checks_rerun',
                      'xero.bank_details_changed')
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
  execute 'revoke execute on function public.verify_bank_details(uuid, text, text, boolean) from public, anon';
  execute 'grant execute on function public.verify_bank_details(uuid, text, text, boolean) to authenticated';
  execute 'revoke execute on function public.acknowledge_xero_bank_change(uuid) from public, anon';
  execute 'grant execute on function public.acknowledge_xero_bank_change(uuid) to authenticated';
end;
$$;
