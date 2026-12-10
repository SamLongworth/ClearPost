-- Closes the status bypasses found by testing migration 0023 (supabase/tests/database/130_status_bypass.test.sql):
--   1. flagged -> needs_review -> approved in two steps;
--   2. approving an invoice the checks have not run on (received -> needs_review -> approved, or the interim
--      needs_review left by extraction before the checks finished);
--   3. editing the figures on a ready invoice and approving it without the checks seeing the new figures;
--   4. writing audit events with the names the system uses (for example a fake "invoice.checked").
-- The server (service role) is unaffected.

create or replace function public.invoices_protect_decided()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new; -- the server (service role) and migrations
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'received' or new.checks <> '{}'::jsonb or new.extraction is not null or new.supplier_match is not null
       or new.coding_source is not null or new.coding_confidence is not null or new.coding_reason is not null or new.checked_at is not null
       or new.confidence is not null or new.model_used is not null or coalesce(new.cost_pence, 0) <> 0 or new.error is not null then
      raise exception 'a new invoice starts as received; checks and statuses are set by the system' using errcode = '42501';
    end if;
    return new;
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
     or new.error is distinct from old.error then
    raise exception 'checks and readings are set by the system' using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    -- The only status changes a person can make:
    --   approve a checked invoice that is ready or needs review (never flagged);
    --   send a ready invoice back to review;
    --   reject anything not yet approved or posted.
    if new.status = 'approved' then
      if old.status not in ('ready', 'needs_review') or old.checked_at is null then
        raise exception 'only a checked invoice that is ready or needs review can be approved' using errcode = '42501';
      end if;
    elsif new.status = 'needs_review' then
      if old.status <> 'ready' then
        raise exception 'only a ready invoice can be sent back to review' using errcode = '42501';
      end if;
    elsif new.status = 'rejected' then
      if old.status in ('approved', 'posting', 'posted', 'rejected') then
        raise exception 'an approved, posted or rejected invoice cannot be rejected' using errcode = '42501';
      end if;
    else
      raise exception 'that status is set by the system' using errcode = '42501';
    end if;
  end if;

  -- Editing what the checks looked at sends a ready invoice back to review: the checks never saw the new figures.
  if old.status = 'ready' and new.status = 'ready' and (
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

-- Audit events: people may not write the event types the system writes, so nobody can forge a system entry.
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
                      'invoice.unreadable', 'invoice.posted', 'invoice.posting_failed', 'xero.needs_reauth', 'xero.sync_completed')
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
