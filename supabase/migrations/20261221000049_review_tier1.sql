-- End-to-end review, Tier 1 fixes (10 December 2026). Each part names the finding it fixes; docs/security-review.md
-- has the full list. Nothing here deletes data.

-- ================================================================== 1. "needs a password" is server-only
-- The flag moves from user_metadata (writable by the person themselves, so a stolen session could set it and
-- change the password without the current one) to app_metadata (server only). The app sets the password through
-- the admin API after checking it (lib/auth/firstPassword.ts).
update auth.users
   set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('needs_password', true)
 where coalesce((raw_user_meta_data ->> 'needs_password')::boolean, false);
update auth.users
   set raw_user_meta_data = raw_user_meta_data - 'needs_password'
 where raw_user_meta_data ? 'needs_password';

create or replace function public.tenant_members_admin(p_tenant uuid)
returns table (user_id uuid, full_name text, email text, role public.membership_role, two_step boolean, invited_pending boolean, last_sign_in_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_aal2() or not public.has_role(p_tenant, array['admin']::public.membership_role[]) then
    raise exception 'Only an admin can see the team.' using errcode = '42501';
  end if;
  return query
    select m.user_id, public.member_name(m.user_id), u.email::text, m.role,
           exists (select 1 from auth.mfa_factors f where f.user_id = m.user_id and f.status = 'verified'),
           coalesce((u.raw_app_meta_data ->> 'needs_password')::boolean, false),
           u.last_sign_in_at
    from public.memberships m join auth.users u on u.id = m.user_id
    where m.tenant_id = p_tenant and m.role in ('admin', 'approver', 'viewer')
    order by public.member_name(m.user_id);
end;
$$;
revoke execute on function public.tenant_members_admin(uuid) from public, anon;
grant execute on function public.tenant_members_admin(uuid) to authenticated;

-- ================================================================== 3. the audit trail: an allowed list
-- log_event (signed-in people) refused a list of system event types, so every new system event had to be added to
-- it, and two added in 0047 ('module.entitlement_changed', 'invoice.approval_cleared') were not: an admin could
-- forge them. Now the opposite: a person may write only the event types the app writes on their behalf; every
-- other type, including any added later, is the system's. (The module check stays in the wrapper, 0048.)
create or replace function public.log_event__ap(p_tenant uuid, p_invoice uuid, p_event_type text, p_detail jsonb default '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_id     bigint;
  v_detail jsonb := coalesce(p_detail, '{}'::jsonb);
  v_format text;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not public.is_aal2() then
    raise exception 'two-step verification required' using errcode = '42501';
  end if;

  -- The only event types a person writes (app/api/invoices/upload/complete, modules/ap/actions.ts saveCoding,
  -- modules/ap/auditExportData.ts, app/api/xero/callback and disconnect).
  if p_event_type not in ('invoice.uploaded', 'invoice.coding_changed', 'invoice.audit_exported', 'xero.connected', 'xero.disconnected') then
    raise exception 'that event type is written by the system' using errcode = '42501';
  end if;

  if p_event_type = 'invoice.audit_exported' then
    -- Any staff member who can see this invoice; budget holders never (is_staff excludes them).
    if p_invoice is null or not public.is_staff(p_tenant) or not public.can_view_invoice(p_tenant, p_invoice) then
      raise exception 'insufficient privilege' using errcode = '42501';
    end if;
    v_format := v_detail->>'format';
    if v_format is null or v_format not in ('csv', 'print') then
      raise exception 'Say which format was exported: csv or print.' using errcode = '22023';
    end if;
    v_detail := jsonb_build_object(
      'summary', case v_format when 'csv' then 'Audit trail exported as CSV' else 'Audit trail opened for printing' end,
      'format', v_format);
  elsif not public.has_role(p_tenant, array['admin', 'approver']::public.membership_role[]) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;

  -- Invoice events need their invoice; Xero events are organisation-level.
  if p_event_type in ('invoice.uploaded', 'invoice.coding_changed') and p_invoice is null then
    raise exception 'that event needs its invoice' using errcode = '22023';
  end if;
  if p_event_type in ('xero.connected', 'xero.disconnected') and p_invoice is not null then
    raise exception 'that event is not about an invoice' using errcode = '22023';
  end if;
  if p_invoice is not null and not exists (
    select 1 from public.invoices i where i.id = p_invoice and i.tenant_id = p_tenant
  ) then
    raise exception 'invoice not found in tenant' using errcode = '42501';
  end if;

  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
  values (p_tenant, p_invoice, 'user', v_uid, p_event_type, v_detail)
  returning id into v_id;
  return v_id;
end;
$$;

-- ================================================================== 4. no renaming people in other organisations
-- A name is stored once per person (member_profiles) and shown in every organisation they belong to. An admin
-- may rename only someone whose every organisation they also administer; otherwise the name would change in an
-- organisation they have no say in (the impersonation that security finding 2 set out to stop).
create or replace function public.set_member_name(p_tenant uuid, p_user uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_old  text;
begin
  perform public.require_team_admin(p_tenant);
  if not exists (select 1 from public.memberships where tenant_id = p_tenant and user_id = p_user) then raise exception 'That person is not in this organisation.' using errcode = '22023'; end if;
  if exists (
    select 1 from public.memberships m
    where m.user_id = p_user and m.tenant_id <> p_tenant
      and not exists (select 1 from public.memberships a where a.tenant_id = m.tenant_id and a.user_id = (select auth.uid()) and a.role = 'admin')
  ) then
    raise exception 'That person also belongs to another organisation, so their name can only be changed by Clearpost.' using errcode = '22023';
  end if;
  if v_name is null or length(v_name) > 120 then raise exception 'Enter a name of up to 120 characters.' using errcode = '22023'; end if;
  v_old := public.member_name(p_user);
  if v_old = v_name then return; end if;
  insert into public.member_profiles (user_id, full_name, updated_at, updated_by) values (p_user, v_name, now(), (select auth.uid()))
    on conflict (user_id) do update set full_name = excluded.full_name, updated_at = now(), updated_by = excluded.updated_by;
  perform public.audit_team(p_tenant, 'tenant.member_renamed', v_old || ' is now shown as ' || v_name, p_user);
end;
$$;
revoke execute on function public.set_member_name(uuid, uuid, text) from public, anon;
grant execute on function public.set_member_name(uuid, uuid, text) to authenticated;

-- ================================================================== 5 and 6. segregation of duties; a person's coding is kept
-- The invoice guard from 0026, changed in two places:
--   * The figures the checks looked at (supplier, number, dates, currency, amounts, document type, VAT number) can
--     no longer be edited directly by a signed-in person. Before, an edit only sent a ready invoice back to review:
--     the checks were not run again and the editor was not recorded, so they could approve their own edit (review
--     Tier 1, finding 5). The app never edits these; a correction is made by sending the invoice back to review.
--   * Coding chosen by a person is recorded as coding_source 'manual' (confidence 100), so later automatic checks
--     keep it instead of replacing it (finding 6). Whoever codes is still recorded and cannot approve.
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
    new.coding_source := 'manual';
    new.coding_confidence := 100;
    new.coding_reason := null;
  end if;

  -- What the checks looked at is set by reading the document, never edited directly (finding 5).
  if new.supplier_name_raw is distinct from old.supplier_name_raw or new.supplier_id is distinct from old.supplier_id
     or new.invoice_number is distinct from old.invoice_number or new.invoice_date is distinct from old.invoice_date
     or new.due_date is distinct from old.due_date
     or new.currency is distinct from old.currency or new.net is distinct from old.net or new.vat is distinct from old.vat
     or new.gross is distinct from old.gross or new.doc_type is distinct from old.doc_type or new.vat_number is distinct from old.vat_number then
    raise exception 'the supplier, number, dates, currency and amounts come from reading the document; to correct one, send the invoice back to review' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.invoices_protect_decided() from public, anon, authenticated;

-- Coding rules are written by the system (learned) and the operator, never directly by a signed-in person: a rule's
-- author could otherwise approve the invoices their own rule coded, because rules code invoices through the server
-- and record no coder (finding 5). The app has no screen that writes rules.
drop policy if exists coding_rules_insert on public.coding_rules;
drop policy if exists coding_rules_update on public.coding_rules;
drop policy if exists coding_rules_insert_requires_mfa on public.coding_rules;
drop policy if exists coding_rules_update_requires_mfa on public.coding_rules;
revoke insert, update, delete on public.coding_rules from anon, authenticated;

-- ================================================================== 7. duplicates found wherever they are
-- The duplicate check compared each invoice with only the 2,000 most recent ones, so a resent copy of an older
-- invoice was never compared. It now also looks up earlier invoices with the same invoice number directly; this
-- column holds the number in the form the check compares (upper case, letters and digits only:
-- lib/checks/engine.ts normNumber), with an index. The same-total lookup uses (tenant_id, gross, invoice_date).
alter table public.invoices
  add column invoice_number_norm text generated always as (regexp_replace(upper(coalesce(invoice_number, '')), '[^A-Z0-9]', '', 'g')) stored;
create index invoices_number_norm_idx on public.invoices (tenant_id, invoice_number_norm) where invoice_number_norm <> '';
create index invoices_gross_date_idx on public.invoices (tenant_id, gross, invoice_date);
