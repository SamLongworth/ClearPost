-- Exporting an invoice's audit trail is itself recorded on that trail (invoice.audit_exported).
--
-- The export is open to every STAFF member who can view the invoice: admins, approvers AND viewers. Until
-- now log_event() let only admins and approvers write events, so a viewer's export could not be recorded.
-- This keeps log_event() as the one way people write events and adds exactly one case:
--
--   * invoice.audit_exported may be written by any staff member (never a budget holder) who can view that
--     invoice (can_view_invoice), with two-step verification, as before;
--   * its detail is built HERE from the format alone ('csv' or 'print'); nothing else the caller sends is
--     kept, so it cannot carry free text;
--   * every other event type keeps the existing rules unchanged (admins and approvers only; the system's
--     own event types refused).
--
-- The table stays append-only; nothing else changes.

create or replace function public.log_event(p_tenant uuid, p_invoice uuid, p_event_type text, p_detail jsonb default '{}'::jsonb)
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
                      'xero.bank_details_changed',
                      -- written only by department approval (phase 2)
                      'invoice.approval_requested', 'invoice.approval_request_cancelled', 'invoice.department_approved',
                      'invoice.department_rejected', 'invoice.approval_email_queued',
                      -- written only by retention (Week 4 stage A)
                      'invoice.file_deleted')
     or p_event_type like 'system.%' or p_event_type like 'tenant.%' then
    raise exception 'that event type is written by the system' using errcode = '42501';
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

revoke execute on function public.log_event(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.log_event(uuid, uuid, text, jsonb) to authenticated;
