-- Department approver portal (phase 2), part 2 of 2 (docs/department-approval-plan.md, approved 2026-12-02).
--
--  * Budget holders (membership role budget_holder) read NO table directly. Every tenant table gets a
--    restrictive staff-only policy; the portal reads only through the portal_* functions below, which return
--    what the portal screen needs and nothing else (never bank details, model confidence or internal fields).
--  * can_view_invoice stays the single "may this user see this invoice" rule: AP staff see their tenant's
--    invoices; a budget holder sees only invoices with a request assigned to them.
--  * Requests go to a named budget holder (the department is a label). The budget holder approves (comment
--    optional) or rejects (comment required) only through these functions. A department approval is recorded
--    (invoice_approvals.kind = 'department') but does not approve the invoice: AP still approves and posts,
--    with every segregation rule. A rejection sends the invoice back to AP as needs review.
--  * While a request is pending the invoice cannot be edited or approved by AP; rejecting it or sending it
--    back cancels the request. Every step is audited, and emails are queued as jobs (content built by the app).

-- ------------------------------------------------------------------ helpers

-- AP staff: the roles that use the main app. Allow-list: any other role (budget_holder included) is not staff.
create function public.is_staff(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_role(p_tenant, array['admin', 'approver', 'viewer']::public.membership_role[]);
$$;

-- ------------------------------------------------------------------ tables

create table public.departments (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete cascade,
  name       text not null check (length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now(),
  unique (tenant_id, name),
  unique (id, tenant_id)
);

create table public.department_members (
  department_id uuid not null,
  tenant_id     uuid not null,
  user_id       uuid not null references auth.users (id) on delete cascade,
  created_at    timestamptz not null default now(),
  primary key (department_id, user_id),
  foreign key (department_id, tenant_id) references public.departments (id, tenant_id) on delete cascade
);

create table public.approval_requests (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id) on delete cascade,
  invoice_id       uuid not null,
  requested_by     uuid not null references auth.users (id),
  assignee         uuid not null references auth.users (id),
  department_id    uuid not null,
  note             text check (note is null or length(note) <= 1000),
  state            text not null default 'pending' check (state in ('pending', 'approved', 'rejected', 'cancelled')),
  decision_comment text check (decision_comment is null or length(decision_comment) <= 1000),
  cancelled_by     uuid references auth.users (id),
  decided_at       timestamptz,
  created_at       timestamptz not null default clock_timestamp(),
  foreign key (invoice_id, tenant_id) references public.invoices (id, tenant_id) on delete cascade,
  foreign key (department_id, tenant_id) references public.departments (id, tenant_id),
  check (state <> 'rejected' or (decision_comment is not null and length(btrim(decision_comment)) > 0)),
  check (state = 'pending' or decided_at is not null)
);
create unique index approval_requests_one_pending on public.approval_requests (invoice_id) where state = 'pending';
create index approval_requests_assignee_idx on public.approval_requests (assignee, state, created_at desc);
create index approval_requests_invoice_idx on public.approval_requests (tenant_id, invoice_id, created_at desc);

-- What was asked never changes; only the functions below move a pending request on, once. Never deleted.
create function public.approval_requests_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'approval_requests is append-only (DELETE not permitted)' using errcode = '42501';
  end if;
  if new.tenant_id is distinct from old.tenant_id or new.invoice_id is distinct from old.invoice_id
     or new.requested_by is distinct from old.requested_by or new.assignee is distinct from old.assignee
     or new.department_id is distinct from old.department_id or new.note is distinct from old.note
     or new.created_at is distinct from old.created_at then
    raise exception 'a recorded approval request cannot be changed' using errcode = '42501';
  end if;
  if old.state <> 'pending' and (new.state is distinct from old.state or new.decision_comment is distinct from old.decision_comment
                                 or new.decided_at is distinct from old.decided_at or new.cancelled_by is distinct from old.cancelled_by) then
    raise exception 'a decided or cancelled approval request cannot change' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.approval_requests_immutable() from public, anon, authenticated;
create trigger approval_requests_immutable before update or delete on public.approval_requests
  for each row execute function public.approval_requests_immutable();

-- Every email the app sends (the outbox in development; the send queue from stage D). Server only.
create table public.email_outbox (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete cascade,
  template     text not null check (template in ('approval_requested', 'approval_decided', 'approval_cancelled', 'budget_holder_invitation')),
  to_user_id   uuid references auth.users (id) on delete set null,
  to_address   text not null check (length(to_address) <= 320),
  subject      text not null check (length(subject) <= 200),
  body_text    text not null check (length(body_text) <= 4000),
  link         text check (link is null or length(link) <= 2000),
  invoice_id   uuid,
  request_id   uuid references public.approval_requests (id) on delete set null,
  state        text not null default 'queued' check (state in ('outbox', 'queued', 'sent', 'failed')),
  error        text check (error is null or length(error) <= 300),
  created_at   timestamptz not null default now(),
  sent_at      timestamptz,
  link_cleared boolean not null default false
);
create index email_outbox_state_idx on public.email_outbox (state, created_at);

alter table public.departments enable row level security;
alter table public.department_members enable row level security;
alter table public.approval_requests enable row level security;
alter table public.email_outbox enable row level security;
revoke all on public.departments, public.department_members, public.approval_requests, public.email_outbox from anon, authenticated;

create policy departments_select on public.departments for select to authenticated using (public.is_staff(tenant_id) and public.is_aal2());
create policy department_members_select on public.department_members for select to authenticated using (public.is_staff(tenant_id) and public.is_aal2());
create policy approval_requests_select on public.approval_requests for select to authenticated using (public.can_view_invoice(tenant_id, invoice_id));
grant select on public.departments, public.department_members, public.approval_requests to authenticated;
-- email_outbox: no policy and no grant. Only the server reads or writes it.

-- ------------------------------------------------------------------ who sees what

-- The single rule. AP staff see their tenant's invoices; a budget holder only invoices with a request
-- assigned to them. Both with two-step verification.
create or replace function public.can_view_invoice(p_tenant uuid, p_invoice uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_aal2() and (
    public.is_staff(p_tenant)
    or (public.has_role(p_tenant, array['budget_holder']::public.membership_role[])
        and exists (select 1 from public.approval_requests r
                    where r.tenant_id = p_tenant and r.invoice_id = p_invoice and r.assignee = (select auth.uid())))
  );
$$;

-- Budget holders read no table directly. Every table with a tenant_id that signed-in users have any grant on
-- (column grants included), except memberships (each user sees their own row), gets a restrictive staff-only
-- policy, ANDed with whatever else applies, now or later. Server-only tables (no grants: connection_secrets,
-- ai_spend_reservations, jobs, email_outbox) keep no policies at all.
do $$
declare t text;
begin
  for t in
    select c.relname from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
    where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'memberships'
      and has_any_column_privilege('authenticated', c.oid, 'SELECT')
  loop
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (public.is_staff(tenant_id)) with check (public.is_staff(tenant_id))',
                   t || '_staff_only', t);
  end loop;
end;
$$;

-- ------------------------------------------------------------------ while a request is pending

create function public.pending_request_for(p_invoice uuid)
returns public.approval_requests
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.approval_requests where invoice_id = p_invoice and state = 'pending' limit 1;
$$;
revoke execute on function public.pending_request_for(uuid) from public, anon, authenticated;

create function public.department_label(p_department uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select d.name from public.departments d where d.id = p_department), 'the budget holder');
$$;
revoke execute on function public.department_label(uuid) from public, anon, authenticated;

-- Editing is refused while a request is pending (decision 5). Runs as the caller (not security definer), so
-- current_user tells a person's direct edit (authenticated) from the decision functions (security definer,
-- running as their owner) and the server, which are not affected. Staff, the only people who can edit an
-- invoice, can read their tenant's requests and departments.
create function public.invoices_frozen_while_requested()
returns trigger
language plpgsql
set search_path = ''
as $$
declare v_dept text; v_invoice uuid;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  -- Separate branches: PL/pgSQL resolves new.<field> only on the branch that runs.
  if tg_table_name = 'invoices' then v_invoice := new.id; else v_invoice := new.invoice_id; end if;
  select coalesce(d.name, 'the budget holder') into v_dept
    from public.approval_requests r left join public.departments d on d.id = r.department_id
   where r.invoice_id = v_invoice and r.state = 'pending'
   limit 1;
  if found then
    raise exception 'This invoice is waiting for approval from %. Cancel the request before changing it.', v_dept using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.invoices_frozen_while_requested() from public, anon, authenticated;
create trigger invoices_frozen_while_requested before update on public.invoices
  for each row execute function public.invoices_frozen_while_requested();
create trigger invoice_lines_frozen_while_requested before update on public.invoice_lines
  for each row execute function public.invoices_frozen_while_requested();

-- The target of AP's decision functions (0025), now "not found" for anyone who is not AP staff, so a budget
-- holder learns nothing about an invoice from them.
create or replace function public.decision_target(p_invoice uuid, p_roles public.membership_role[])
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
  if not found or not public.is_staff(v_inv.tenant_id) then
    raise exception 'Invoice not found.' using errcode = '42501';
  end if;
  if not public.has_role(v_inv.tenant_id, p_roles) then
    raise exception 'You do not have permission to do this.' using errcode = '42501';
  end if;
  return v_inv;
end;
$$;

-- AP approval waits for a pending request (the phase 1 rules, plus that).
create or replace function public.approval_blocker(v_inv public.invoices, v_uid uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_req public.approval_requests := public.pending_request_for(v_inv.id);
begin
  if v_inv.status = 'flagged' then return 'A flagged invoice cannot be approved. Resolve the failed check first.'; end if;
  if v_inv.status in ('received', 'extracting') then return 'The document is still being read.'; end if;
  if v_inv.status in ('approved', 'posting', 'posted') then return 'This invoice has already been approved.'; end if;
  if v_inv.status = 'rejected' then return 'This invoice was rejected.'; end if;
  if v_inv.status not in ('ready', 'needs_review') then return 'This invoice cannot be approved in its current state.'; end if;
  if v_inv.checked_at is null then return 'The checks have not run yet.'; end if;
  if v_inv.held_at is not null then return 'This invoice is on hold. Release the hold first.'; end if;
  if v_req.id is not null then return 'Waiting for approval from ' || public.department_label(v_req.department_id) || '.'; end if;
  if v_inv.uploaded_by = v_uid then return 'You uploaded this invoice, so someone else must approve it.'; end if;
  if v_inv.coded_by = v_uid then return 'You changed the coding of this invoice, so someone else must approve it.'; end if;
  if v_inv.bank_verified_by = v_uid then return 'You verified the bank details on this invoice, so someone else must approve it.'; end if;
  if v_inv.nominal_suggested is null then return 'Choose a nominal code before approving.'; end if;
  if v_inv.supplier_id is null then return 'The supplier is not linked to a Xero contact. Create the contact in Xero, then sync.'; end if;
  return null;
end;
$$;

-- ------------------------------------------------------------------ emails and request events

-- Emails are queued as jobs; the app builds them from fixed templates (only a link, the invoice number and
-- the supplier name). The audit trail records that one was queued, never its content.
create function public.queue_request_email(v_req public.approval_requests, p_template text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.jobs (tenant_id, type, payload, idempotency_key)
    values (v_req.tenant_id, 'email.send', jsonb_build_object('template', p_template, 'requestId', v_req.id),
            'email.send:' || p_template || ':' || v_req.id)
    on conflict (tenant_id, idempotency_key) do nothing;
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
    values (v_req.tenant_id, v_req.invoice_id, 'system', null, 'invoice.approval_email_queued',
            jsonb_build_object('summary', case p_template when 'approval_requested' then 'Approval request email queued'
                                                          when 'approval_decided' then 'Decision email queued to the requester'
                                                          else 'Cancellation email queued' end,
                               'template', p_template, 'request_id', v_req.id));
end;
$$;
revoke execute on function public.queue_request_email(public.approval_requests, text) from public, anon, authenticated;

-- Cancels the pending request (if any) of an invoice that AP rejects or sends back. Audited, and the budget
-- holder is told.
create function public.cancel_pending_request(v_inv public.invoices, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_req public.approval_requests;
begin
  update public.approval_requests
     set state = 'cancelled', cancelled_by = (select auth.uid()), decided_at = clock_timestamp(), decision_comment = left(p_reason, 1000)
   where invoice_id = v_inv.id and state = 'pending'
  returning * into v_req;
  if v_req.id is null then return; end if;
  perform public.write_decision_event(v_inv, 'invoice.approval_request_cancelled', jsonb_build_object(
    'summary', 'Approval request to ' || public.department_label(v_req.department_id) || ' cancelled', 'request_id', v_req.id, 'comment', true));
  perform public.queue_request_email(v_req, 'approval_cancelled');
end;
$$;
revoke execute on function public.cancel_pending_request(public.invoices, text) from public, anon, authenticated;

-- ------------------------------------------------------------------ AP: send, cancel, and the phase 1 decisions

create function public.request_department_approval(p_invoice uuid, p_assignee uuid, p_department uuid, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv  public.invoices := public.decision_target(p_invoice, array['admin', 'approver']::public.membership_role[]);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_req  public.approval_requests;
  v_pending public.approval_requests := public.pending_request_for(v_inv.id);
begin
  if v_note is not null and length(v_note) > 1000 then raise exception 'The note is too long (1,000 characters at most).' using errcode = '22001'; end if;
  if v_inv.status not in ('ready', 'needs_review') or v_inv.checked_at is null then
    raise exception 'Only an invoice awaiting approval, with its checks run, can be sent for approval.' using errcode = '42501';
  end if;
  if v_inv.held_at is not null then raise exception 'Release the hold before sending the invoice for approval.' using errcode = '42501'; end if;
  if v_pending.id is not null then
    raise exception 'This invoice is already waiting for approval from %.', public.department_label(v_pending.department_id) using errcode = '42501';
  end if;
  if p_assignee is null or not exists (select 1 from public.memberships m where m.tenant_id = v_inv.tenant_id and m.user_id = p_assignee and m.role = 'budget_holder') then
    raise exception 'Choose a budget holder in this organisation.' using errcode = '42501';
  end if;
  if p_department is null or not exists (select 1 from public.department_members dm where dm.department_id = p_department and dm.tenant_id = v_inv.tenant_id and dm.user_id = p_assignee) then
    raise exception 'Choose one of that budget holder''s departments.' using errcode = '42501';
  end if;
  if p_assignee in (v_inv.uploaded_by, v_inv.coded_by, v_inv.bank_verified_by) then
    raise exception 'That person uploaded, coded or verified this invoice, so they cannot approve it.' using errcode = '42501';
  end if;

  insert into public.approval_requests (tenant_id, invoice_id, requested_by, assignee, department_id, note)
    values (v_inv.tenant_id, v_inv.id, (select auth.uid()), p_assignee, p_department, v_note)
    returning * into v_req;
  perform public.write_decision_event(v_inv, 'invoice.approval_requested', jsonb_build_object(
    'summary', 'Sent to ' || public.department_label(p_department) || ' for approval', 'request_id', v_req.id,
    'assignee', p_assignee, 'department_id', p_department, 'note', v_note is not null));
  perform public.queue_request_email(v_req, 'approval_requested');
  return v_req.id;
end;
$$;

create function public.cancel_department_request(p_request uuid, p_comment text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req     public.approval_requests;
  v_inv     public.invoices;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  select * into v_req from public.approval_requests where id = p_request for update;
  if v_req.id is null or not public.is_staff(v_req.tenant_id) then raise exception 'Request not found.' using errcode = '42501'; end if;
  v_inv := public.decision_target(v_req.invoice_id, array['admin', 'approver']::public.membership_role[]);
  if v_req.requested_by <> (select auth.uid()) and not public.has_role(v_req.tenant_id, array['admin']::public.membership_role[]) then
    raise exception 'Only the person who sent this request, or an admin, can cancel it.' using errcode = '42501';
  end if;
  if v_req.state <> 'pending' then raise exception 'Only a pending request can be cancelled.' using errcode = '42501'; end if;
  if v_comment is null then raise exception 'Add a comment saying why the request is cancelled.' using errcode = '22023'; end if;
  if length(v_comment) > 1000 then raise exception 'The comment is too long (1,000 characters at most).' using errcode = '22001'; end if;
  update public.approval_requests
     set state = 'cancelled', cancelled_by = (select auth.uid()), decided_at = clock_timestamp(), decision_comment = v_comment
   where id = v_req.id
  returning * into v_req;
  perform public.write_decision_event(v_inv, 'invoice.approval_request_cancelled', jsonb_build_object(
    'summary', 'Approval request to ' || public.department_label(v_req.department_id) || ' cancelled', 'request_id', v_req.id, 'comment', true));
  perform public.queue_request_email(v_req, 'approval_cancelled');
  return 'cancelled';
end;
$$;

-- reject_invoice and send_back_to_review from 0025/0026, now cancelling a pending request first.
create or replace function public.reject_invoice(p_invoice uuid, p_comment text)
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
  perform public.cancel_pending_request(v_inv, 'The accounts team rejected the invoice.');
  insert into public.invoice_approvals (tenant_id, invoice_id, approver_id, decision, comment, kind)
  values (v_inv.tenant_id, v_inv.id, (select auth.uid()), 'rejected', v_comment, 'ap');
  update public.invoices set status = 'rejected' where id = v_inv.id;
  perform public.write_decision_event(v_inv, 'invoice.rejected', jsonb_build_object('summary', 'Rejected', 'comment', true));
  return 'rejected';
end;
$$;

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
  perform public.cancel_pending_request(v_inv, 'The accounts team sent the invoice back to review.');
  update public.invoices
     set status = 'needs_review', error = left('Sent back to review: ' || v_comment, 1000),
         approver_id = null, approved_at = null, post_requested_at = null
   where id = v_inv.id;
  perform public.write_decision_event(v_inv, 'invoice.sent_back', jsonb_build_object('summary', 'Sent back to review', 'comment', true));
  return 'needs_review';
end;
$$;

-- ------------------------------------------------------------------ the portal (budget holders only)

-- The caller's own request, checked: signed in, two-step verified, a budget holder in that tenant, and the
-- assignee. Anything else is "not found", so a budget holder learns nothing about other requests.
create function public.portal_target(p_request uuid)
returns public.approval_requests
language plpgsql
security definer
set search_path = ''
as $$
declare v_req public.approval_requests;
begin
  if (select auth.uid()) is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not public.is_aal2() then raise exception 'Two-step verification is required.' using errcode = '42501'; end if;
  select * into v_req from public.approval_requests where id = p_request;
  if v_req.id is null or v_req.assignee <> (select auth.uid())
     or not public.has_role(v_req.tenant_id, array['budget_holder']::public.membership_role[])
     or not public.can_view_invoice(v_req.tenant_id, v_req.invoice_id) then
    raise exception 'Request not found.' using errcode = '42501';
  end if;
  return v_req;
end;
$$;
revoke execute on function public.portal_target(uuid) from public, anon, authenticated;

-- Why this budget holder cannot decide this request now, or null.
create function public.portal_blocker(v_req public.approval_requests, v_inv public.invoices)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when v_req.state <> 'pending' then 'This request has already been decided or was cancelled.'
    when v_inv.status not in ('ready', 'needs_review') or v_inv.checked_at is null then 'This invoice can no longer be approved here.'
    when v_inv.held_at is not null then 'The accounts team has put this invoice on hold. Try again later.'
    when (select auth.uid()) in (v_inv.uploaded_by, v_inv.coded_by, v_inv.bank_verified_by) then 'You uploaded, coded or verified this invoice, so someone else must approve it.'
    else null
  end;
$$;
revoke execute on function public.portal_blocker(public.approval_requests, public.invoices) from public, anon, authenticated;

create function public.member_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(u.email, '@', 1)) from auth.users u where u.id = p_user;
$$;
revoke execute on function public.member_name(uuid) from public, anon, authenticated;

-- The caller's requests, newest first with pending ones on top: only what the portal list shows.
create function public.portal_requests()
returns table (request_id uuid, state text, invoice_number text, supplier text, invoice_date date, currency text, gross numeric,
               department text, requested_by text, requested_at timestamptz, decided_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.state, i.invoice_number, i.supplier_name_raw, i.invoice_date, i.currency::text, i.gross,
         public.department_label(r.department_id), public.member_name(r.requested_by), r.created_at, r.decided_at
  from public.approval_requests r
  join public.invoices i on i.id = r.invoice_id and i.tenant_id = r.tenant_id
  where r.assignee = (select auth.uid())
    and public.is_aal2()
    and public.has_role(r.tenant_id, array['budget_holder']::public.membership_role[])
  order by (r.state = 'pending') desc, r.created_at desc
  limit 500;
$$;

-- One request with its invoice: supplier, number, dates, amounts, lines and the check status (each check's
-- result only, never its reason), plus the request. Never bank details, confidence, extraction, coding
-- reasons, cost, errors or Xero ids.
create function public.portal_invoice(p_request uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_req public.approval_requests := public.portal_target(p_request);
  v_inv public.invoices;
begin
  select * into v_inv from public.invoices where id = v_req.invoice_id and tenant_id = v_req.tenant_id;
  return jsonb_build_object(
    'request', jsonb_build_object(
      'id', v_req.id, 'state', v_req.state, 'department', public.department_label(v_req.department_id),
      'requestedBy', public.member_name(v_req.requested_by), 'requestedAt', v_req.created_at, 'note', v_req.note,
      'decidedAt', v_req.decided_at, 'decisionComment', v_req.decision_comment,
      'blocker', public.portal_blocker(v_req, v_inv)),
    'invoice', jsonb_build_object(
      'supplier', v_inv.supplier_name_raw, 'invoiceNumber', v_inv.invoice_number, 'invoiceDate', v_inv.invoice_date,
      'dueDate', v_inv.due_date, 'currency', v_inv.currency, 'net', v_inv.net, 'vat', v_inv.vat, 'gross', v_inv.gross,
      'docType', v_inv.doc_type, 'status', v_inv.status, 'hasDocument', v_inv.file_path is not null,
      'checks', coalesce((select jsonb_agg(jsonb_build_object('check', c->>'check', 'result', c->>'result'))
                          from jsonb_array_elements(coalesce(v_inv.checks->'results', '[]'::jsonb)) c), '[]'::jsonb)),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('lineNo', l.line_no, 'description', l.description, 'quantity', l.quantity,
                                                           'unitAmount', l.unit_amount, 'net', l.net, 'vat', l.vat) order by l.line_no)
                       from public.invoice_lines l where l.invoice_id = v_inv.id and l.tenant_id = v_inv.tenant_id), '[]'::jsonb));
end;
$$;

-- For the portal's document route: the stored file's path, only for the assignee of the request.
create function public.portal_document_path(p_request uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_req public.approval_requests := public.portal_target(p_request);
begin
  return (select i.file_path from public.invoices i where i.id = v_req.invoice_id and i.tenant_id = v_req.tenant_id);
end;
$$;

create function public.department_approve(p_request uuid, p_comment text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req     public.approval_requests := public.portal_target(p_request);
  v_inv     public.invoices;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_blocker text;
begin
  select * into v_inv from public.invoices where id = v_req.invoice_id for update;
  select * into v_req from public.approval_requests where id = v_req.id for update;
  v_blocker := public.portal_blocker(v_req, v_inv);
  if v_blocker is not null then raise exception '%', v_blocker using errcode = '42501'; end if;
  if v_comment is not null and length(v_comment) > 1000 then raise exception 'The comment is too long (1,000 characters at most).' using errcode = '22001'; end if;

  update public.approval_requests set state = 'approved', decided_at = clock_timestamp(), decision_comment = v_comment where id = v_req.id
    returning * into v_req;
  -- Recorded as a department approval. It does not approve the invoice: AP still approves and posts.
  insert into public.invoice_approvals (tenant_id, invoice_id, approver_id, decision, comment, kind, request_id)
    values (v_inv.tenant_id, v_inv.id, (select auth.uid()), 'approved', v_comment, 'department', v_req.id);
  perform public.write_decision_event(v_inv, 'invoice.department_approved', jsonb_build_object(
    'summary', 'Approved by ' || public.department_label(v_req.department_id), 'request_id', v_req.id, 'comment', v_comment is not null));
  perform public.queue_request_email(v_req, 'approval_decided');
  return 'approved';
end;
$$;

create function public.department_reject(p_request uuid, p_comment text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req     public.approval_requests := public.portal_target(p_request);
  v_inv     public.invoices;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_blocker text;
  v_label   text;
begin
  if v_comment is null then raise exception 'Add a comment saying why you are rejecting this invoice.' using errcode = '22023'; end if;
  if length(v_comment) > 1000 then raise exception 'The comment is too long (1,000 characters at most).' using errcode = '22001'; end if;
  select * into v_inv from public.invoices where id = v_req.invoice_id for update;
  select * into v_req from public.approval_requests where id = v_req.id for update;
  v_blocker := public.portal_blocker(v_req, v_inv);
  if v_blocker is not null then raise exception '%', v_blocker using errcode = '42501'; end if;
  v_label := public.department_label(v_req.department_id);

  update public.approval_requests set state = 'rejected', decided_at = clock_timestamp(), decision_comment = v_comment where id = v_req.id
    returning * into v_req;
  insert into public.invoice_approvals (tenant_id, invoice_id, approver_id, decision, comment, kind, request_id)
    values (v_inv.tenant_id, v_inv.id, (select auth.uid()), 'rejected', v_comment, 'department', v_req.id);
  -- Back to AP as needs review, with the reason; AP decides whether to reject outright (decision 2).
  update public.invoices set status = 'needs_review', error = left('Rejected by ' || v_label || ': ' || v_comment, 1000) where id = v_inv.id;
  perform public.write_decision_event(v_inv, 'invoice.department_rejected', jsonb_build_object(
    'summary', 'Rejected by ' || v_label, 'request_id', v_req.id, 'comment', true));
  perform public.queue_request_email(v_req, 'approval_decided');
  return 'rejected';
end;
$$;

-- ------------------------------------------------------------------ names and people

-- Staff see every member's name, as before. A budget holder sees only their own name and the names of the
-- people who sent them requests. Anyone else sees nothing.
create or replace function public.tenant_member_names(p_tenant uuid)
returns table (user_id uuid, full_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, public.member_name(m.user_id)
  from public.memberships m
  where m.tenant_id = p_tenant
    and (
      public.is_staff(p_tenant)
      or (public.has_role(p_tenant, array['budget_holder']::public.membership_role[])
          and (m.user_id = (select auth.uid())
               or m.user_id in (select r.requested_by from public.approval_requests r where r.tenant_id = p_tenant and r.assignee = (select auth.uid()))))
    );
$$;

create or replace function public.tenant_approvers(p_tenant uuid)
returns table (user_id uuid, full_name text, role public.membership_role)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, public.member_name(m.user_id), m.role
  from public.memberships m
  where m.tenant_id = p_tenant
    and m.role in ('admin', 'approver')
    and public.is_staff(p_tenant)
    and public.is_aal2()
  order by 2;
$$;

-- For AP's "Send for approval" picker: budget holders and their departments. Staff only.
create function public.tenant_budget_holders(p_tenant uuid)
returns table (user_id uuid, full_name text, departments jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, public.member_name(m.user_id),
         coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name)
                   from public.department_members dm join public.departments d on d.id = dm.department_id
                   where dm.user_id = m.user_id and dm.tenant_id = p_tenant), '[]'::jsonb)
  from public.memberships m
  where m.tenant_id = p_tenant and m.role = 'budget_holder' and public.is_staff(p_tenant) and public.is_aal2()
  order by 2;
$$;

-- An admin authorises an invitation (the server then creates the user and the invitation with the service
-- role, and sends it through the outbox). Returns the department's id, creating the department if new.
create function public.authorize_budget_holder_invite(p_tenant uuid, p_email text, p_name text, p_department text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name  text := nullif(btrim(coalesce(p_name, '')), '');
  v_dept  text := nullif(btrim(coalesce(p_department, '')), '');
  v_id    uuid;
begin
  if (select auth.uid()) is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not public.is_aal2() then raise exception 'Two-step verification is required.' using errcode = '42501'; end if;
  if not public.has_role(p_tenant, array['admin']::public.membership_role[]) then
    raise exception 'Only an admin can invite budget holders.' using errcode = '42501';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 320 then raise exception 'Enter a valid email address.' using errcode = '22023'; end if;
  if v_name is null or length(v_name) > 120 then raise exception 'Enter the person''s name.' using errcode = '22023'; end if;
  if v_dept is null or length(v_dept) > 80 then raise exception 'Enter a department.' using errcode = '22023'; end if;
  if exists (select 1 from public.memberships m join auth.users u on u.id = m.user_id where m.tenant_id = p_tenant and lower(u.email) = v_email) then
    raise exception 'That person is already a member of this organisation.' using errcode = '42501';
  end if;
  insert into public.departments (tenant_id, name) values (p_tenant, v_dept) on conflict (tenant_id, name) do nothing;
  select id into v_id from public.departments where tenant_id = p_tenant and name = v_dept;
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
    values (p_tenant, null, 'user', (select auth.uid()), 'tenant.budget_holder_invited',
            jsonb_build_object('summary', 'Budget holder invited to ' || v_dept, 'department_id', v_id));
  return v_id;
end;
$$;

create function public.remove_budget_holder(p_tenant uuid, p_user uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_inv public.invoices; v_req public.approval_requests;
begin
  if (select auth.uid()) is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not public.is_aal2() then raise exception 'Two-step verification is required.' using errcode = '42501'; end if;
  if not public.has_role(p_tenant, array['admin']::public.membership_role[]) then
    raise exception 'Only an admin can remove budget holders.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.memberships where tenant_id = p_tenant and user_id = p_user and role = 'budget_holder') then
    raise exception 'That person is not a budget holder in this organisation.' using errcode = '42501';
  end if;
  for v_req in select * from public.approval_requests where tenant_id = p_tenant and assignee = p_user and state = 'pending' loop
    select * into v_inv from public.invoices where id = v_req.invoice_id;
    perform public.cancel_pending_request(v_inv, 'The budget holder was removed from the organisation.');
  end loop;
  delete from public.department_members where tenant_id = p_tenant and user_id = p_user;
  delete from public.memberships where tenant_id = p_tenant and user_id = p_user;
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
    values (p_tenant, null, 'user', (select auth.uid()), 'tenant.budget_holder_removed',
            jsonb_build_object('summary', 'Budget holder removed', 'user_id', p_user));
  return 'removed';
end;
$$;

-- ------------------------------------------------------------------ audit: system and decision events cannot be forged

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
                      'xero.bank_details_changed',
                      -- written only by department approval (phase 2)
                      'invoice.approval_requested', 'invoice.approval_request_cancelled', 'invoice.department_approved',
                      'invoice.department_rejected', 'invoice.approval_email_queued')
     or p_event_type like 'system.%' or p_event_type like 'tenant.%' then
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

-- ------------------------------------------------------------------ grants

do $$
declare f text;
begin
  foreach f in array array[
    'is_staff(uuid)',
    'request_department_approval(uuid, uuid, uuid, text)', 'cancel_department_request(uuid, text)',
    'portal_requests()', 'portal_invoice(uuid)', 'portal_document_path(uuid)',
    'department_approve(uuid, text)', 'department_reject(uuid, text)',
    'tenant_budget_holders(uuid)', 'authorize_budget_holder_invite(uuid, text, text, text)', 'remove_budget_holder(uuid, uuid)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
