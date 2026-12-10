-- Module entitlements, part 2 of 2: enforcement (plan approved 2026-12-10). Push this only after 0047 is applied
-- and the code that reads entitlements is deployed, and after the check in docs/module-entitlements.md
-- ("Release checklist", steps 7 and 11) return what they should.
--
-- 1. Every accounts payable table that signed-in people can reach gets one more RESTRICTIVE rule: the row's organisation must have accounts
--    payable, live today. Restrictive rules are ANDed with every existing rule (membership, roles, two-step
--    verification), so nothing existing is weakened. The test is "tenant_id in (select public.module_tenants('ap'))":
--    an uncorrelated subquery, evaluated once per query rather than once per row. (ai_spend_reservations and
--    inbound_attachments are server-only: no grants and no policies at all, so nobody signed in reaches them.)
-- 2. The audit trail (invoice_events): entries about an invoice are accounts payable data and are hidden without the
--    module; organisation-level entries (team, settings, entitlements) stay visible.
-- 3. Every accounts payable database function a signed-in person can call keeps its code under the name
--    <name>__ap (no longer callable by them) and gets a thin replacement that checks the module first.
--
-- Rolling back: docs/module-entitlements.md, "Rolling back 0048" (drops these rules and wrappers, renames the
-- originals back, in one transaction). No data is changed by this migration.

-- ------------------------------------------------------------------ 1 and 2: the row rules

do $$
declare t text;
begin
  foreach t in array array[
    'invoices', 'invoice_lines', 'invoice_notes', 'invoice_approvals', 'invoice_bank_details',
    'approval_requests', 'bank_verifications', 'xero_postings', 'ai_calls',
    'inbound_messages', 'inbound_forwarding_codes', 'departments', 'department_members',
    'suppliers', 'supplier_bank_accounts', 'coding_rules', 'supplier_coding_history']
  loop
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated '
      'using (tenant_id in (select public.module_tenants(''ap''))) '
      'with check (tenant_id in (select public.module_tenants(''ap'')))',
      t || '_requires_ap_module', t);
  end loop;
end;
$$;

create policy invoice_events_invoice_entries_require_ap_module on public.invoice_events
  as restrictive for all to authenticated
  using (invoice_id is null or tenant_id in (select public.module_tenants('ap')))
  with check (invoice_id is null or tenant_id in (select public.module_tenants('ap')));

-- ------------------------------------------------------------------ 3: the functions

-- The organisation behind an invoice, a department request, a department or a tenant id; refuse if the caller
-- belongs to it and it does not have accounts payable. Anything else passes through unchanged, so the original
-- function gives its usual answer: an id that does not exist, or that belongs to an organisation the caller is not
-- in, still gets "not found" (or "insufficient privilege"), never a message that would reveal it exists.
create function public.require_module_for(p_kind text, p_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_tenant uuid;
begin
  if p_kind = 'invoice' then select i.tenant_id into v_tenant from public.invoices i where i.id = p_id;
  elsif p_kind = 'request' then select r.tenant_id into v_tenant from public.approval_requests r where r.id = p_id;
  elsif p_kind = 'department' then select d.tenant_id into v_tenant from public.departments d where d.id = p_id;
  elsif p_kind = 'tenant' then v_tenant := p_id;
  else raise exception 'Unknown kind %.', p_kind;
  end if;
  if v_tenant is not null and public.is_member(v_tenant) then perform public.require_module(v_tenant, 'ap'); end if;
end;
$$;
revoke execute on function public.require_module_for(text, uuid) from public, anon, authenticated;
grant execute on function public.require_module_for(text, uuid) to service_role;

-- acknowledge_xero_bank_change
alter function public.acknowledge_xero_bank_change(uuid) rename to acknowledge_xero_bank_change__ap;
revoke execute on function public.acknowledge_xero_bank_change__ap(uuid) from public, anon, authenticated;
create function public.acknowledge_xero_bank_change(p_invoice uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('invoice', p_invoice);
  return public.acknowledge_xero_bank_change__ap(p_invoice);
end;
$$;
revoke execute on function public.acknowledge_xero_bank_change(uuid) from public, anon;
grant execute on function public.acknowledge_xero_bank_change(uuid) to authenticated, service_role;

-- approve_invoice
alter function public.approve_invoice(uuid, text, boolean) rename to approve_invoice__ap;
revoke execute on function public.approve_invoice__ap(uuid, text, boolean) from public, anon, authenticated;
create function public.approve_invoice(p_invoice uuid, p_comment text DEFAULT NULL::text, p_post boolean DEFAULT true)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('invoice', p_invoice);
  return public.approve_invoice__ap(p_invoice, p_comment, p_post);
end;
$$;
revoke execute on function public.approve_invoice(uuid, text, boolean) from public, anon;
grant execute on function public.approve_invoice(uuid, text, boolean) to authenticated, service_role;

-- assign_invoice
alter function public.assign_invoice(uuid, uuid) rename to assign_invoice__ap;
revoke execute on function public.assign_invoice__ap(uuid, uuid) from public, anon, authenticated;
create function public.assign_invoice(p_invoice uuid, p_assignee uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('invoice', p_invoice);
  return public.assign_invoice__ap(p_invoice, p_assignee);
end;
$$;
revoke execute on function public.assign_invoice(uuid, uuid) from public, anon;
grant execute on function public.assign_invoice(uuid, uuid) to authenticated, service_role;

-- authorize_budget_holder_invite
alter function public.authorize_budget_holder_invite(uuid, text, text, text) rename to authorize_budget_holder_invite__ap;
revoke execute on function public.authorize_budget_holder_invite__ap(uuid, text, text, text) from public, anon, authenticated;
create function public.authorize_budget_holder_invite(p_tenant uuid, p_email text, p_name text, p_department text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('tenant', p_tenant);
  return public.authorize_budget_holder_invite__ap(p_tenant, p_email, p_name, p_department);
end;
$$;
revoke execute on function public.authorize_budget_holder_invite(uuid, text, text, text) from public, anon;
grant execute on function public.authorize_budget_holder_invite(uuid, text, text, text) to authenticated, service_role;

-- cancel_department_request
alter function public.cancel_department_request(uuid, text) rename to cancel_department_request__ap;
revoke execute on function public.cancel_department_request__ap(uuid, text) from public, anon, authenticated;
create function public.cancel_department_request(p_request uuid, p_comment text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('request', p_request);
  return public.cancel_department_request__ap(p_request, p_comment);
end;
$$;
revoke execute on function public.cancel_department_request(uuid, text) from public, anon;
grant execute on function public.cancel_department_request(uuid, text) to authenticated, service_role;

-- department_approve
alter function public.department_approve(uuid, text) rename to department_approve__ap;
revoke execute on function public.department_approve__ap(uuid, text) from public, anon, authenticated;
create function public.department_approve(p_request uuid, p_comment text DEFAULT NULL::text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('request', p_request);
  return public.department_approve__ap(p_request, p_comment);
end;
$$;
revoke execute on function public.department_approve(uuid, text) from public, anon;
grant execute on function public.department_approve(uuid, text) to authenticated, service_role;

-- department_reject
alter function public.department_reject(uuid, text) rename to department_reject__ap;
revoke execute on function public.department_reject__ap(uuid, text) from public, anon, authenticated;
create function public.department_reject(p_request uuid, p_comment text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('request', p_request);
  return public.department_reject__ap(p_request, p_comment);
end;
$$;
revoke execute on function public.department_reject(uuid, text) from public, anon;
grant execute on function public.department_reject(uuid, text) to authenticated, service_role;

-- hold_invoice
alter function public.hold_invoice(uuid, text) rename to hold_invoice__ap;
revoke execute on function public.hold_invoice__ap(uuid, text) from public, anon, authenticated;
create function public.hold_invoice(p_invoice uuid, p_note text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('invoice', p_invoice);
  return public.hold_invoice__ap(p_invoice, p_note);
end;
$$;
revoke execute on function public.hold_invoice(uuid, text) from public, anon;
grant execute on function public.hold_invoice(uuid, text) to authenticated, service_role;

-- inbound_token_for_admin
alter function public.inbound_token_for_admin(uuid) rename to inbound_token_for_admin__ap;
revoke execute on function public.inbound_token_for_admin__ap(uuid) from public, anon, authenticated;
create function public.inbound_token_for_admin(p_tenant uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('tenant', p_tenant);
  return public.inbound_token_for_admin__ap(p_tenant);
end;
$$;
revoke execute on function public.inbound_token_for_admin(uuid) from public, anon;
grant execute on function public.inbound_token_for_admin(uuid) to authenticated, service_role;

-- log_event
alter function public.log_event(uuid, uuid, text, jsonb) rename to log_event__ap;
revoke execute on function public.log_event__ap(uuid, uuid, text, jsonb) from public, anon, authenticated;
create function public.log_event(p_tenant uuid, p_invoice uuid, p_event_type text, p_detail jsonb DEFAULT '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_invoice is not null then perform public.require_module_for('tenant', p_tenant); end if;
  return public.log_event__ap(p_tenant, p_invoice, p_event_type, p_detail);
end;
$$;
revoke execute on function public.log_event(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.log_event(uuid, uuid, text, jsonb) to authenticated, service_role;

-- portal_document_path
alter function public.portal_document_path(uuid) rename to portal_document_path__ap;
revoke execute on function public.portal_document_path__ap(uuid) from public, anon, authenticated;
create function public.portal_document_path(p_request uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('request', p_request);
  return public.portal_document_path__ap(p_request);
end;
$$;
revoke execute on function public.portal_document_path(uuid) from public, anon;
grant execute on function public.portal_document_path(uuid) to authenticated, service_role;

-- portal_invoice
alter function public.portal_invoice(uuid) rename to portal_invoice__ap;
revoke execute on function public.portal_invoice__ap(uuid) from public, anon, authenticated;
create function public.portal_invoice(p_request uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('request', p_request);
  return public.portal_invoice__ap(p_request);
end;
$$;
revoke execute on function public.portal_invoice(uuid) from public, anon;
grant execute on function public.portal_invoice(uuid) to authenticated, service_role;

-- portal_requests
alter function public.portal_requests() rename to portal_requests__ap;
revoke execute on function public.portal_requests__ap() from public, anon, authenticated;
create function public.portal_requests()
returns TABLE(request_id uuid, state text, invoice_number text, supplier text, invoice_date date, currency text, gross numeric, department text, requested_by text, requested_at timestamp with time zone, decided_at timestamp with time zone)
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Only requests from organisations that have accounts payable.
  return query
    select q.* from public.portal_requests__ap() q
    where q.request_id in (select r.id from public.approval_requests r where r.tenant_id in (select public.module_tenants('ap')));
end;
$$;
revoke execute on function public.portal_requests() from public, anon;
grant execute on function public.portal_requests() to authenticated, service_role;

-- posting_xero_message
alter function public.posting_xero_message(uuid) rename to posting_xero_message__ap;
revoke execute on function public.posting_xero_message__ap(uuid) from public, anon, authenticated;
create function public.posting_xero_message(p_invoice uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('invoice', p_invoice);
  return public.posting_xero_message__ap(p_invoice);
end;
$$;
revoke execute on function public.posting_xero_message(uuid) from public, anon;
grant execute on function public.posting_xero_message(uuid) to authenticated, service_role;

-- reject_invoice
alter function public.reject_invoice(uuid, text) rename to reject_invoice__ap;
revoke execute on function public.reject_invoice__ap(uuid, text) from public, anon, authenticated;
create function public.reject_invoice(p_invoice uuid, p_comment text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('invoice', p_invoice);
  return public.reject_invoice__ap(p_invoice, p_comment);
end;
$$;
revoke execute on function public.reject_invoice(uuid, text) from public, anon;
grant execute on function public.reject_invoice(uuid, text) to authenticated, service_role;

-- release_hold
alter function public.release_hold(uuid) rename to release_hold__ap;
revoke execute on function public.release_hold__ap(uuid) from public, anon, authenticated;
create function public.release_hold(p_invoice uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('invoice', p_invoice);
  return public.release_hold__ap(p_invoice);
end;
$$;
revoke execute on function public.release_hold(uuid) from public, anon;
grant execute on function public.release_hold(uuid) to authenticated, service_role;

-- remove_budget_holder
alter function public.remove_budget_holder(uuid, uuid) rename to remove_budget_holder__ap;
revoke execute on function public.remove_budget_holder__ap(uuid, uuid) from public, anon, authenticated;
create function public.remove_budget_holder(p_tenant uuid, p_user uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('tenant', p_tenant);
  return public.remove_budget_holder__ap(p_tenant, p_user);
end;
$$;
revoke execute on function public.remove_budget_holder(uuid, uuid) from public, anon;
grant execute on function public.remove_budget_holder(uuid, uuid) to authenticated, service_role;

-- rename_department
alter function public.rename_department(uuid, text) rename to rename_department__ap;
revoke execute on function public.rename_department__ap(uuid, text) from public, anon, authenticated;
create function public.rename_department(p_department uuid, p_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('department', p_department);
  return public.rename_department__ap(p_department, p_name);
end;
$$;
revoke execute on function public.rename_department(uuid, text) from public, anon;
grant execute on function public.rename_department(uuid, text) to authenticated, service_role;

-- request_department_approval
alter function public.request_department_approval(uuid, uuid, uuid, text) rename to request_department_approval__ap;
revoke execute on function public.request_department_approval__ap(uuid, uuid, uuid, text) from public, anon, authenticated;
create function public.request_department_approval(p_invoice uuid, p_assignee uuid, p_department uuid, p_note text DEFAULT NULL::text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('invoice', p_invoice);
  return public.request_department_approval__ap(p_invoice, p_assignee, p_department, p_note);
end;
$$;
revoke execute on function public.request_department_approval(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.request_department_approval(uuid, uuid, uuid, text) to authenticated, service_role;

-- retry_posting
alter function public.retry_posting(uuid) rename to retry_posting__ap;
revoke execute on function public.retry_posting__ap(uuid) from public, anon, authenticated;
create function public.retry_posting(p_invoice uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('invoice', p_invoice);
  return public.retry_posting__ap(p_invoice);
end;
$$;
revoke execute on function public.retry_posting(uuid) from public, anon;
grant execute on function public.retry_posting(uuid) to authenticated, service_role;

-- rotate_inbound_token
alter function public.rotate_inbound_token(uuid) rename to rotate_inbound_token__ap;
revoke execute on function public.rotate_inbound_token__ap(uuid) from public, anon, authenticated;
create function public.rotate_inbound_token(p_tenant uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('tenant', p_tenant);
  return public.rotate_inbound_token__ap(p_tenant);
end;
$$;
revoke execute on function public.rotate_inbound_token(uuid) from public, anon;
grant execute on function public.rotate_inbound_token(uuid) to authenticated, service_role;

-- send_back_to_review
alter function public.send_back_to_review(uuid, text) rename to send_back_to_review__ap;
revoke execute on function public.send_back_to_review__ap(uuid, text) from public, anon, authenticated;
create function public.send_back_to_review(p_invoice uuid, p_comment text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('invoice', p_invoice);
  return public.send_back_to_review__ap(p_invoice, p_comment);
end;
$$;
revoke execute on function public.send_back_to_review(uuid, text) from public, anon;
grant execute on function public.send_back_to_review(uuid, text) to authenticated, service_role;

-- set_budget_holder_department
alter function public.set_budget_holder_department(uuid, uuid, text) rename to set_budget_holder_department__ap;
revoke execute on function public.set_budget_holder_department__ap(uuid, uuid, text) from public, anon, authenticated;
create function public.set_budget_holder_department(p_tenant uuid, p_user uuid, p_department text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('tenant', p_tenant);
  return public.set_budget_holder_department__ap(p_tenant, p_user, p_department);
end;
$$;
revoke execute on function public.set_budget_holder_department(uuid, uuid, text) from public, anon;
grant execute on function public.set_budget_holder_department(uuid, uuid, text) to authenticated, service_role;

-- tenant_approvers
alter function public.tenant_approvers(uuid) rename to tenant_approvers__ap;
revoke execute on function public.tenant_approvers__ap(uuid) from public, anon, authenticated;
create function public.tenant_approvers(p_tenant uuid)
returns TABLE(user_id uuid, full_name text, role membership_role)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('tenant', p_tenant);
  return query select * from public.tenant_approvers__ap(p_tenant);
end;
$$;
revoke execute on function public.tenant_approvers(uuid) from public, anon;
grant execute on function public.tenant_approvers(uuid) to authenticated, service_role;

-- tenant_budget_holders
alter function public.tenant_budget_holders(uuid) rename to tenant_budget_holders__ap;
revoke execute on function public.tenant_budget_holders__ap(uuid) from public, anon, authenticated;
create function public.tenant_budget_holders(p_tenant uuid)
returns TABLE(user_id uuid, full_name text, departments jsonb)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('tenant', p_tenant);
  return query select * from public.tenant_budget_holders__ap(p_tenant);
end;
$$;
revoke execute on function public.tenant_budget_holders(uuid) from public, anon;
grant execute on function public.tenant_budget_holders(uuid) to authenticated, service_role;

-- verify_bank_details
alter function public.verify_bank_details(uuid, text, text, boolean) rename to verify_bank_details__ap;
revoke execute on function public.verify_bank_details__ap(uuid, text, text, boolean) from public, anon, authenticated;
create function public.verify_bank_details(p_invoice uuid, p_method text, p_note text, p_keep_existing boolean DEFAULT false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('invoice', p_invoice);
  return public.verify_bank_details__ap(p_invoice, p_method, p_note, p_keep_existing);
end;
$$;
revoke execute on function public.verify_bank_details(uuid, text, text, boolean) from public, anon;
grant execute on function public.verify_bank_details(uuid, text, text, boolean) to authenticated, service_role;

-- why_cannot_approve
alter function public.why_cannot_approve(uuid) rename to why_cannot_approve__ap;
revoke execute on function public.why_cannot_approve__ap(uuid) from public, anon, authenticated;
create function public.why_cannot_approve(p_invoice uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_module_for('invoice', p_invoice);
  return public.why_cannot_approve__ap(p_invoice);
end;
$$;
revoke execute on function public.why_cannot_approve(uuid) from public, anon;
grant execute on function public.why_cannot_approve(uuid) to authenticated, service_role;

