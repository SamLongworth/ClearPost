-- Week 3, stage 1: approval. Decisions recorded in docs/week3-plan.md (2026-12-01).
--
--  * Approving, rejecting, sending back, assigning and holding happen only through the functions below:
--    security definer, two-step verification (aal2) required, rules checked and the audit event written in
--    one transaction. Users can no longer change an invoice's status directly.
--  * Segregation of duties: whoever uploaded the invoice, last changed its coding, or verified a bank change
--    on it can never approve it. The database records who did each, users cannot set those columns.
--  * An assigned invoice is approved by its assignee; an admin may override only with a comment, and the
--    decision is marked as an override.
--  * Every invoice read goes through can_view_invoice() (phase 2 narrows it for department approvers), and
--    reading tenant data needs two-step verification for every role.
--  * invoice_approvals holds every decision, append-only, with room for second approvals and department
--    approvals later.

-- ------------------------------------------------------------------ columns

alter table public.invoices
  add column uploaded_by          uuid references auth.users (id) on delete set null,
  add column coded_by             uuid references auth.users (id) on delete set null,
  add column bank_verified_by     uuid references auth.users (id) on delete set null,
  add column assigned_approver_id uuid references auth.users (id) on delete set null,
  add column assigned_by          uuid references auth.users (id) on delete set null,
  add column assigned_at          timestamptz,
  add column held_at              timestamptz,
  add column held_by              uuid references auth.users (id) on delete set null,
  add column hold_note            text check (hold_note is null or length(hold_note) <= 1000),
  add column post_requested_at    timestamptz;

-- ------------------------------------------------------------------ approvals (append-only)

create table public.invoice_approvals (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  invoice_id  uuid not null,
  approver_id uuid not null references auth.users (id) on delete restrict,
  decision    text not null check (decision in ('approved', 'rejected')),
  comment     text check (comment is null or length(comment) <= 1000),
  kind        text not null default 'ap' check (kind in ('ap', 'department')),  -- 'department': phase 2
  request_id  uuid,                                                            -- phase 2 approval request
  override    boolean not null default false,
  created_at  timestamptz not null default clock_timestamp(),
  foreign key (invoice_id, tenant_id) references public.invoices (id, tenant_id) on delete cascade
);
create index invoice_approvals_invoice_idx on public.invoice_approvals (invoice_id, created_at);

create function public.invoice_approvals_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'approval records cannot be changed' using errcode = '23001';
end;
$$;
create trigger invoice_approvals_no_update before update or delete on public.invoice_approvals
  for each row when (pg_trigger_depth() < 1) execute function public.invoice_approvals_immutable();
create trigger invoice_approvals_no_truncate before truncate on public.invoice_approvals
  for each statement execute function public.invoice_approvals_immutable();

alter table public.invoice_approvals enable row level security;
revoke all on public.invoice_approvals from anon, authenticated;
revoke update, delete, truncate on public.invoice_approvals from service_role;

-- ------------------------------------------------------------------ who may see an invoice

-- Phase 1: any member, with two-step verification. Phase 2 narrows this for department approvers only.
create function public.can_view_invoice(p_tenant uuid, p_invoice uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_member(p_tenant) and public.is_aal2();
$$;
revoke execute on function public.can_view_invoice(uuid, uuid) from public, anon;
grant execute on function public.can_view_invoice(uuid, uuid) to authenticated;

drop policy invoices_select on public.invoices;
create policy invoices_select on public.invoices for select to authenticated using (public.can_view_invoice(tenant_id, id));
drop policy invoice_lines_select on public.invoice_lines;
create policy invoice_lines_select on public.invoice_lines for select to authenticated using (public.can_view_invoice(tenant_id, invoice_id));
drop policy invoice_events_select on public.invoice_events;
create policy invoice_events_select on public.invoice_events for select to authenticated using (public.can_view_invoice(tenant_id, invoice_id));
drop policy invoice_bank_details_select on public.invoice_bank_details;
create policy invoice_bank_details_select on public.invoice_bank_details for select to authenticated using (public.can_view_invoice(tenant_id, invoice_id));
create policy invoice_approvals_select on public.invoice_approvals for select to authenticated using (public.can_view_invoice(tenant_id, invoice_id));
grant select on public.invoice_approvals to authenticated;

-- Tenant data needs two-step verification for every role (viewers too). memberships, tenants and
-- module_entitlements stay readable so the app can send an unenrolled user to enrol.
do $$
declare t text;
begin
  foreach t in array array['invoices', 'invoice_lines', 'invoice_events', 'invoice_bank_details', 'invoice_approvals', 'ai_calls',
                           'inbound_messages', 'suppliers', 'supplier_bank_accounts', 'coding_rules', 'supplier_coding_history',
                           'nominal_accounts', 'tax_rates', 'tracking_options']
  loop
    execute format('create policy %I on public.%I as restrictive for select to authenticated using (public.is_aal2())', t || '_select_requires_mfa', t);
  end loop;
end;
$$;

-- ------------------------------------------------------------------ the guard on direct writes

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

  -- An approved, posting, posted or rejected invoice is frozen.
  if old.status in ('approved', 'posting', 'posted', 'rejected') then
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

-- Recoding a line counts as coding the invoice; lines of a decided invoice are frozen.
create function public.invoice_lines_record_coder()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_status public.invoice_status;
begin
  if current_user = 'authenticated' or (select auth.role()) = 'authenticated' then
    select status into v_status from public.invoices where id = new.invoice_id and tenant_id = new.tenant_id;
    if v_status in ('approved', 'posting', 'posted', 'rejected') then
      raise exception 'this invoice can no longer be changed' using errcode = '42501';
    end if;
    if new.nominal is distinct from old.nominal or new.tax_type is distinct from old.tax_type or new.tracking is distinct from old.tracking then
      update public.invoices set coded_by = (select auth.uid()) where id = new.invoice_id and tenant_id = new.tenant_id;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.invoice_lines_record_coder() from public, anon, authenticated;
create trigger invoice_lines_record_coder before update on public.invoice_lines
  for each row execute function public.invoice_lines_record_coder();

-- ------------------------------------------------------------------ the decision functions

-- Common checks: signed in, two-step verified, a member with one of the roles; returns the locked invoice.
create function public.decision_target(p_invoice uuid, p_roles public.membership_role[])
returns public.invoices
language plpgsql
security definer
set search_path = ''
as $$
declare v_inv public.invoices;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not public.is_aal2() then
    raise exception 'Two-step verification is required.' using errcode = '42501';
  end if;
  select * into v_inv from public.invoices where id = p_invoice for update;
  if not found or not public.is_member(v_inv.tenant_id) then
    raise exception 'Invoice not found.' using errcode = '42501';
  end if;
  if not public.has_role(v_inv.tenant_id, p_roles) then
    raise exception 'You do not have permission to do this.' using errcode = '42501';
  end if;
  return v_inv;
end;
$$;
revoke execute on function public.decision_target(uuid, public.membership_role[]) from public, anon, authenticated;

-- Why this user cannot approve this invoice, or null. The same rules the detail screen shows.
create function public.approval_blocker(v_inv public.invoices, v_uid uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if v_inv.status = 'flagged' then return 'A flagged invoice cannot be approved. Resolve the failed check first.'; end if;
  if v_inv.status in ('received', 'extracting') then return 'The document is still being read.'; end if;
  if v_inv.status in ('approved', 'posting', 'posted') then return 'This invoice has already been approved.'; end if;
  if v_inv.status = 'rejected' then return 'This invoice was rejected.'; end if;
  if v_inv.status not in ('ready', 'needs_review') then return 'This invoice cannot be approved in its current state.'; end if;
  if v_inv.checked_at is null then return 'The checks have not run yet.'; end if;
  if v_inv.held_at is not null then return 'This invoice is on hold. Release the hold first.'; end if;
  if v_inv.uploaded_by = v_uid then return 'You uploaded this invoice, so someone else must approve it.'; end if;
  if v_inv.coded_by = v_uid then return 'You changed the coding of this invoice, so someone else must approve it.'; end if;
  if v_inv.bank_verified_by = v_uid then return 'You verified the bank details on this invoice, so someone else must approve it.'; end if;
  if v_inv.nominal_suggested is null then return 'Choose a nominal code before approving.'; end if;
  if v_inv.supplier_id is null then return 'The supplier is not linked to a Xero contact. Create the contact in Xero, then sync.'; end if;
  return null;
end;
$$;
revoke execute on function public.approval_blocker(public.invoices, uuid) from public, anon, authenticated;

create function public.write_decision_event(v_inv public.invoices, p_type text, p_detail jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
  values (v_inv.tenant_id, v_inv.id, 'user', (select auth.uid()), p_type, p_detail);
$$;
revoke execute on function public.write_decision_event(public.invoices, text, jsonb) from public, anon, authenticated;

create function public.approve_invoice(p_invoice uuid, p_comment text default null, p_post boolean default true)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices := public.decision_target(p_invoice, array['admin', 'approver']::public.membership_role[]);
  v_uid uuid := (select auth.uid());
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_blocker text := public.approval_blocker(v_inv, v_uid);
  v_override boolean := false;
begin
  if v_blocker is not null then raise exception '%', v_blocker using errcode = '42501'; end if;
  if v_comment is not null and length(v_comment) > 1000 then raise exception 'The comment is too long.' using errcode = '22001'; end if;
  if v_inv.assigned_approver_id is not null and v_inv.assigned_approver_id <> v_uid then
    if not public.has_role(v_inv.tenant_id, array['admin']::public.membership_role[]) then
      raise exception 'This invoice is assigned to another approver.' using errcode = '42501';
    end if;
    if v_comment is null then
      raise exception 'This invoice is assigned to someone else. Add a comment to approve it as an admin override.' using errcode = '42501';
    end if;
    v_override := true;
  end if;

  insert into public.invoice_approvals (tenant_id, invoice_id, approver_id, decision, comment, kind, override)
  values (v_inv.tenant_id, v_inv.id, v_uid, 'approved', v_comment, 'ap', v_override);
  update public.invoices
     set status = 'approved', approver_id = v_uid, approved_at = clock_timestamp(),
         post_requested_at = case when p_post then clock_timestamp() else null end
   where id = v_inv.id;
  perform public.write_decision_event(v_inv, 'invoice.approved', jsonb_build_object(
    'summary', case when v_override then 'Approved (admin override of the assigned approver)' else 'Approved' end,
    'override', v_override, 'comment', v_comment is not null, 'post_requested', p_post));
  if p_post then
    perform public.write_decision_event(v_inv, 'invoice.post_requested', jsonb_build_object('summary', 'Posting to Xero requested'));
  end if;
  return 'approved';
end;
$$;

create function public.reject_invoice(p_invoice uuid, p_comment text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices := public.decision_target(p_invoice, array['admin', 'approver']::public.membership_role[]);
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  if v_comment is null then raise exception 'Add a comment saying why the invoice is rejected.' using errcode = '22023'; end if;
  if length(v_comment) > 1000 then raise exception 'The comment is too long.' using errcode = '22001'; end if;
  if v_inv.status in ('approved', 'posting', 'posted', 'rejected') then
    raise exception 'An approved, posted or rejected invoice cannot be rejected.' using errcode = '42501';
  end if;
  insert into public.invoice_approvals (tenant_id, invoice_id, approver_id, decision, comment, kind)
  values (v_inv.tenant_id, v_inv.id, (select auth.uid()), 'rejected', v_comment, 'ap');
  update public.invoices set status = 'rejected' where id = v_inv.id;
  perform public.write_decision_event(v_inv, 'invoice.rejected', jsonb_build_object('summary', 'Rejected', 'comment', true));
  return 'rejected';
end;
$$;

create function public.send_back_to_review(p_invoice uuid, p_comment text)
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
  if v_inv.status <> 'ready' then raise exception 'Only a ready invoice can be sent back to review.' using errcode = '42501'; end if;
  update public.invoices set status = 'needs_review', error = left('Sent back to review: ' || v_comment, 1000) where id = v_inv.id;
  perform public.write_decision_event(v_inv, 'invoice.sent_back', jsonb_build_object('summary', 'Sent back to review', 'comment', true));
  return 'needs_review';
end;
$$;

create function public.assign_invoice(p_invoice uuid, p_assignee uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices := public.decision_target(p_invoice, array['admin', 'approver']::public.membership_role[]);
begin
  if v_inv.status not in ('needs_review', 'ready', 'flagged') then
    raise exception 'Only an invoice awaiting approval can be assigned.' using errcode = '42501';
  end if;
  if p_assignee is not null then
    if not exists (select 1 from public.memberships m where m.tenant_id = v_inv.tenant_id and m.user_id = p_assignee and m.role in ('admin', 'approver')) then
      raise exception 'Assign the invoice to an admin or approver in this organisation.' using errcode = '42501';
    end if;
    if p_assignee in (v_inv.uploaded_by, v_inv.coded_by, v_inv.bank_verified_by) then
      raise exception 'That person uploaded, coded or verified this invoice, so they cannot approve it.' using errcode = '42501';
    end if;
  end if;
  update public.invoices
     set assigned_approver_id = p_assignee,
         assigned_by = case when p_assignee is null then null else (select auth.uid()) end,
         assigned_at = case when p_assignee is null then null else clock_timestamp() end
   where id = v_inv.id;
  perform public.write_decision_event(v_inv, case when p_assignee is null then 'invoice.unassigned' else 'invoice.assigned' end,
    jsonb_build_object('summary', case when p_assignee is null then 'Assignment removed' else 'Assigned for approval' end, 'assignee', p_assignee));
  return 'assigned';
end;
$$;

create function public.hold_invoice(p_invoice uuid, p_note text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices := public.decision_target(p_invoice, array['admin', 'approver']::public.membership_role[]);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_note is null then raise exception 'Add a note saying why the invoice is on hold.' using errcode = '22023'; end if;
  if length(v_note) > 1000 then raise exception 'The note is too long.' using errcode = '22001'; end if;
  if v_inv.status not in ('needs_review', 'ready', 'flagged') then raise exception 'Only an invoice awaiting approval can be held.' using errcode = '42501'; end if;
  if v_inv.held_at is not null then raise exception 'This invoice is already on hold.' using errcode = '42501'; end if;
  update public.invoices set held_at = clock_timestamp(), held_by = (select auth.uid()), hold_note = v_note where id = v_inv.id;
  perform public.write_decision_event(v_inv, 'invoice.held', jsonb_build_object('summary', 'Held: contacting the supplier', 'note', true));
  return 'held';
end;
$$;

create function public.release_hold(p_invoice uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices := public.decision_target(p_invoice, array['admin', 'approver']::public.membership_role[]);
begin
  if v_inv.held_at is null then raise exception 'This invoice is not on hold.' using errcode = '42501'; end if;
  update public.invoices set held_at = null, held_by = null, hold_note = null where id = v_inv.id;
  perform public.write_decision_event(v_inv, 'invoice.hold_released', jsonb_build_object('summary', 'Hold released'));
  return 'released';
end;
$$;

-- For the detail screen: why the signed-in user cannot approve, or null. Never a decision itself.
create function public.why_cannot_approve(p_invoice uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_inv public.invoices; v_uid uuid := (select auth.uid());
begin
  if v_uid is null then return 'Sign in to approve.'; end if;
  select * into v_inv from public.invoices where id = p_invoice;
  if not found or not public.is_member(v_inv.tenant_id) then return 'Invoice not found.'; end if;
  if not public.is_aal2() then return 'Two-step verification is required.'; end if;
  if not public.has_role(v_inv.tenant_id, array['admin', 'approver']::public.membership_role[]) then return 'Only admins and approvers can approve invoices.'; end if;
  return coalesce(public.approval_blocker(v_inv, v_uid),
    case when v_inv.assigned_approver_id is not null and v_inv.assigned_approver_id <> v_uid
         then case when public.has_role(v_inv.tenant_id, array['admin']::public.membership_role[])
                   then null else 'This invoice is assigned to another approver.' end end);
end;
$$;

-- Who an invoice can be assigned to: the tenant's admins and approvers, by name (for the assign control).
create function public.tenant_approvers(p_tenant uuid)
returns table (user_id uuid, full_name text, role public.membership_role)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id,
         coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(u.email, '@', 1)),
         m.role
  from public.memberships m
  join auth.users u on u.id = m.user_id
  where m.tenant_id = p_tenant
    and m.role in ('admin', 'approver')
    and public.is_member(p_tenant)
    and public.is_aal2();
$$;

do $$
declare f text;
begin
  foreach f in array array['tenant_approvers(uuid)', 'approve_invoice(uuid, text, boolean)','reject_invoice(uuid, text)', 'send_back_to_review(uuid, text)',
                           'assign_invoice(uuid, uuid)', 'hold_invoice(uuid, text)', 'release_hold(uuid)', 'why_cannot_approve(uuid)']
  loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;

-- ------------------------------------------------------------------ audit: decision events cannot be forged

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
                      'invoice.attachment_added', 'invoice.posting_retried')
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
