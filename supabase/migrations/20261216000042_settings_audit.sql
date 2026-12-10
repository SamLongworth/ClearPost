-- Stage E: organisation settings, and closing the audit trail to forged system names.
--
--  1. log_event: the event names written only by the server since stage C/D (email intake, dropped documents)
--     and the new settings.changed join the system-only list, so a signed-in user can never write a fake
--     "Email dropped" or "Settings changed" line. (Admins and approvers may still log their own actions.)
--  2. Every change to tenant_settings writes settings.changed to the audit trail, with who changed what, by a
--     trigger: however the change is made, it is recorded.
--  3. Sensible bounds: documents kept 1 to 365 days after posting; the coding confidence needed for "ready" 50 to 100.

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
                      'invoice.file_deleted',
                      -- written only by email intake (stage C) and settings (stage E)
                      'invoice.discarded', 'settings.changed')
     or p_event_type like 'system.%' or p_event_type like 'tenant.%' or p_event_type like 'email.%' then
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

-- ---------------------------------------------------------------- 2. settings changes are audited
create function public.tenant_settings_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_parts text[] := array[]::text[];
begin
  if new.retention_days is distinct from old.retention_days then
    v_parts := v_parts || format('documents kept %s days after posting or rejection (was %s)', new.retention_days, old.retention_days);
  end if;
  if new.auto_ready_confidence is distinct from old.auto_ready_confidence then
    v_parts := v_parts || format('coding confidence needed for ready %s%% (was %s%%)', new.auto_ready_confidence, old.auto_ready_confidence);
  end if;
  if new.approval_threshold is distinct from old.approval_threshold then
    v_parts := v_parts || format('approval threshold %s (was %s)', coalesce(new.approval_threshold::text, 'none'), coalesce(old.approval_threshold::text, 'none'));
  end if;
  if array_length(v_parts, 1) is null then
    return new;
  end if;
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
  values (new.tenant_id, null, case when v_uid is null then 'system' else 'user' end::public.actor_type, v_uid, 'settings.changed',
          jsonb_build_object('summary', 'Settings changed: ' || array_to_string(v_parts, '; ') || '.',
                             'retention_days', new.retention_days, 'auto_ready_confidence', new.auto_ready_confidence));
  return new;
end;
$$;
revoke execute on function public.tenant_settings_audit() from public, anon, authenticated;
create trigger tenant_settings_audit after update on public.tenant_settings
  for each row execute function public.tenant_settings_audit();

-- ---------------------------------------------------------------- 3. bounds
alter table public.tenant_settings
  add constraint tenant_settings_retention_bounds check (retention_days between 1 and 365),
  add constraint tenant_settings_confidence_bounds check (auto_ready_confidence between 50 and 100);
