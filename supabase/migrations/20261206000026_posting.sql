-- Week 3, stage 2: posting approved invoices to Xero (docs/week3-plan.md, section 2 and 3).
--
--  * xero_postings: one row per invoice, checkpointed as posting proceeds (the Xero document id is saved the
--    moment Xero returns it), so a retry continues where it stopped and never creates a second document.
--  * Approving with "post now" queues the posting job (trigger below). retry_posting() is the only way to
--    post again after a failure: aal2, admin or approver, audited.
--  * Xero's own validation text is visible to admins and approvers only (posting_xero_message()).
--  * A failed invoice is frozen like an approved one. To change it, send it back to review (now allowed
--    from failed), change it, and approve it again.

create table public.xero_postings (
  invoice_id       uuid primary key,
  tenant_id        uuid not null references public.tenants (id) on delete cascade,
  attempt          integer not null default 1 check (attempt >= 1),
  state            text not null default 'queued' check (state in ('queued', 'working', 'created', 'attached', 'done', 'failed')),
  xero_document_id text check (xero_document_id is null or xero_document_id ~ '^[0-9a-fA-F-]{36}$'),
  xero_type        text check (xero_type is null or xero_type in ('ACCPAY', 'ACCPAYCREDIT')),
  adopted          boolean not null default false,
  failure_code     text check (failure_code is null or length(failure_code) <= 40),
  failure_reason   text check (failure_reason is null or length(failure_reason) <= 500),
  xero_message     text check (xero_message is null or length(xero_message) <= 300),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (invoice_id, tenant_id) references public.invoices (id, tenant_id) on delete cascade
);
create trigger xero_postings_updated_at before update on public.xero_postings
  for each row execute function public.set_updated_at();

alter table public.xero_postings enable row level security;
revoke all on public.xero_postings from anon, authenticated;
create policy xero_postings_select on public.xero_postings for select to authenticated using (public.can_view_invoice(tenant_id, invoice_id));
create policy xero_postings_select_requires_mfa on public.xero_postings as restrictive for select to authenticated using (public.is_aal2());
-- Everything except Xero's own message, which only admins and approvers may read (function below).
grant select (invoice_id, tenant_id, attempt, state, xero_document_id, xero_type, adopted, failure_code, failure_reason, created_at, updated_at)
  on public.xero_postings to authenticated;

create function public.posting_xero_message(p_invoice uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.xero_message
  from public.xero_postings p
  where p.invoice_id = p_invoice
    and public.is_aal2()
    and public.has_role(p.tenant_id, array['admin', 'approver']::public.membership_role[]);
$$;

-- ------------------------------------------------------------------ queueing the posting

create function public.queue_posting()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_attempt integer;
begin
  if new.post_requested_at is not null and old.post_requested_at is null and new.status = 'approved' then
    -- A re-approval after a failed posting starts the next attempt (keeping any Xero document id found).
    insert into public.xero_postings (invoice_id, tenant_id) values (new.id, new.tenant_id)
      on conflict (invoice_id) do update
        set attempt = case when public.xero_postings.state = 'failed' then public.xero_postings.attempt + 1 else public.xero_postings.attempt end,
            state = case when public.xero_postings.state = 'failed' then 'queued' else public.xero_postings.state end,
            failure_code = null, failure_reason = null, xero_message = null
      returning attempt into v_attempt;
    insert into public.jobs (tenant_id, type, payload, idempotency_key)
      values (new.tenant_id, 'invoice.post', jsonb_build_object('invoiceId', new.id), 'invoice.post:' || new.id || ':' || v_attempt)
      on conflict (tenant_id, idempotency_key) do nothing;
  end if;
  return new;
end;
$$;
revoke execute on function public.queue_posting() from public, anon, authenticated;
create trigger invoices_queue_posting after update of post_requested_at on public.invoices
  for each row execute function public.queue_posting();

-- Retry a failed posting: the next attempt continues from what the last one saved.
create function public.retry_posting(p_invoice uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices := public.decision_target(p_invoice, array['admin', 'approver']::public.membership_role[]);
  v_attempt integer;
begin
  if v_inv.status <> 'failed' or v_inv.approved_at is null then
    raise exception 'Only an approved invoice whose posting failed can be retried.' using errcode = '42501';
  end if;
  update public.xero_postings
     set attempt = attempt + 1, state = 'queued', failure_code = null, failure_reason = null, xero_message = null
   where invoice_id = v_inv.id
  returning attempt into v_attempt;
  if v_attempt is null then
    insert into public.xero_postings (invoice_id, tenant_id) values (v_inv.id, v_inv.tenant_id) returning attempt into v_attempt;
  end if;
  update public.invoices set status = 'approved', error = null where id = v_inv.id;
  insert into public.jobs (tenant_id, type, payload, idempotency_key)
    values (v_inv.tenant_id, 'invoice.post', jsonb_build_object('invoiceId', v_inv.id), 'invoice.post:' || v_inv.id || ':' || v_attempt)
    on conflict (tenant_id, idempotency_key) do nothing;
  perform public.write_decision_event(v_inv, 'invoice.posting_retried', jsonb_build_object('summary', 'Posting to Xero retried', 'attempt', v_attempt));
  return 'queued';
end;
$$;

-- Send back to review also from failed, so a failed invoice can be corrected and approved again.
create or replace function public.send_back_to_review(p_invoice uuid, p_comment text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices := public.decision_target(p_invoice, array['admin', 'approver']::public.membership_role[]);
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  if v_comment is null then raise exception 'Add a comment saying what needs reviewing.' using errcode = '22023'; end if;
  if v_inv.status not in ('ready', 'failed') then raise exception 'Only a ready invoice, or one whose posting failed, can be sent back to review.' using errcode = '42501'; end if;
  update public.invoices
     set status = 'needs_review', error = left('Sent back to review: ' || v_comment, 1000),
         approver_id = null, approved_at = null, post_requested_at = null
   where id = v_inv.id;
  perform public.write_decision_event(v_inv, 'invoice.sent_back', jsonb_build_object('summary', 'Sent back to review', 'comment', true));
  return 'needs_review';
end;
$$;

-- A failed invoice is frozen too (it was approved as it stands).
create or replace function public.invoice_lines_record_coder()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_status public.invoice_status;
begin
  if current_user = 'authenticated' or (select auth.role()) = 'authenticated' then
    select status into v_status from public.invoices where id = new.invoice_id and tenant_id = new.tenant_id;
    if v_status in ('approved', 'posting', 'posted', 'rejected', 'failed') then
      raise exception 'this invoice can no longer be changed' using errcode = '42501';
    end if;
    if new.nominal is distinct from old.nominal or new.tax_type is distinct from old.tax_type or new.tracking is distinct from old.tracking then
      update public.invoices set coded_by = (select auth.uid()) where id = new.invoice_id and tenant_id = new.tenant_id;
    end if;
  end if;
  return new;
end;
$$;

-- The invoice guard from 0025, with failed added to the frozen statuses.
create or replace function public.invoices_protect_decided()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new; -- the server (service role), the decision functions below (security definer) and migrations
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'received' or new.checks <> '{}'::jsonb or new.extraction is not null or new.supplier_match is not null
       or new.coding_source is not null or new.coding_confidence is not null or new.coding_reason is not null or new.checked_at is not null
       or new.confidence is not null or new.model_used is not null or coalesce(new.cost_pence, 0) <> 0 or new.error is not null
       or new.approver_id is not null or new.approved_at is not null or new.second_approver_id is not null or new.second_approved_at is not null
       or new.coded_by is not null or new.bank_verified_by is not null or new.assigned_approver_id is not null or new.assigned_by is not null
       or new.assigned_at is not null or new.held_at is not null or new.held_by is not null or new.hold_note is not null
       or new.post_requested_at is not null then
      raise exception 'a new invoice starts as received; checks, decisions and statuses are set by the system' using errcode = '42501';
    end if;
    new.uploaded_by := (select auth.uid()); -- who uploaded it, recorded by the database
    return new;
  end if;

  -- Statuses change only through the decision functions, never by a direct update.
  if new.status is distinct from old.status then
    raise exception 'use approve, reject, send back or hold: statuses are not changed directly' using errcode = '42501';
  end if;

  if new.checks is distinct from old.checks
     or new.extraction is distinct from old.extraction
     or new.supplier_match is distinct from old.supplier_match
     or new.coding_source is distinct from old.coding_source
     or new.coding_confidence is distinct from old.coding_confidence
     or new.coding_reason is distinct from old.coding_reason
     or new.checked_at is distinct from old.checked_at
     or new.confidence is distinct from old.confidence
     or new.model_used is distinct from old.model_used
     or new.cost_pence is distinct from old.cost_pence
     or new.error is distinct from old.error
     or new.approver_id is distinct from old.approver_id
     or new.approved_at is distinct from old.approved_at
     or new.second_approver_id is distinct from old.second_approver_id
     or new.second_approved_at is distinct from old.second_approved_at
     or new.uploaded_by is distinct from old.uploaded_by
     or new.coded_by is distinct from old.coded_by
     or new.bank_verified_by is distinct from old.bank_verified_by
     or new.assigned_approver_id is distinct from old.assigned_approver_id
     or new.assigned_by is distinct from old.assigned_by
     or new.assigned_at is distinct from old.assigned_at
     or new.held_at is distinct from old.held_at
     or new.held_by is distinct from old.held_by
     or new.hold_note is distinct from old.hold_note
     or new.post_requested_at is distinct from old.post_requested_at then
    raise exception 'checks, readings and decisions are set by the system' using errcode = '42501';
  end if;

  -- An approved, posting, posted, rejected or failed invoice is frozen.
  if old.status in ('approved', 'posting', 'posted', 'rejected', 'failed') then
    raise exception 'this invoice can no longer be changed' using errcode = '42501';
  end if;

  -- Whoever changes the coding is recorded, and so can no longer approve this invoice.
  if new.nominal_suggested is distinct from old.nominal_suggested
     or new.tax_type_suggested is distinct from old.tax_type_suggested
     or new.tracking_suggested is distinct from old.tracking_suggested then
    new.coded_by := (select auth.uid());
  end if;

  -- Editing what the checks looked at sends a ready invoice back to review.
  if old.status = 'ready' and (
       new.supplier_name_raw is distinct from old.supplier_name_raw or new.supplier_id is distinct from old.supplier_id
       or new.invoice_number is distinct from old.invoice_number or new.invoice_date is distinct from old.invoice_date
       or new.currency is distinct from old.currency or new.net is distinct from old.net or new.vat is distinct from old.vat
       or new.gross is distinct from old.gross or new.doc_type is distinct from old.doc_type or new.vat_number is distinct from old.vat_number) then
    new.status := 'needs_review';
    new.error := 'Edited after the checks ran. Review the changes before approving.';
  end if;
  return new;
end;
$$;
revoke execute on function public.invoices_protect_decided() from public, anon, authenticated;

do $$
begin
  execute 'revoke execute on function public.retry_posting(uuid) from public, anon';
  execute 'grant execute on function public.retry_posting(uuid) to authenticated';
  execute 'revoke execute on function public.posting_xero_message(uuid) from public, anon';
  execute 'grant execute on function public.posting_xero_message(uuid) to authenticated';
end;
$$;
