-- Department approval, stage 4 (founder's additions of 2026-12-02).
--
--  * Removing a budget holder revokes their access at once (the membership goes, so every portal function
--    and policy refuses them) and handles their pending requests: each is cancelled (audited, cancellation
--    email queued) and its invoice returns to AP as needs review with the reason. The server also stops the
--    account signing in again if it belongs to no other organisation.
--  * Departments are labels only. Renaming one, or moving a budget holder to another, never changes who can
--    see what: visibility depends only on who a request is assigned to (can_view_invoice), never on a
--    department. Both are admin-only and audited.

create or replace function public.remove_budget_holder(p_tenant uuid, p_user uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv  public.invoices;
  v_req  public.approval_requests;
  v_name text := public.member_name(p_user);
  v_reason text;
begin
  if (select auth.uid()) is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not public.is_aal2() then raise exception 'Two-step verification is required.' using errcode = '42501'; end if;
  if not public.has_role(p_tenant, array['admin']::public.membership_role[]) then
    raise exception 'Only an admin can remove budget holders.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.memberships where tenant_id = p_tenant and user_id = p_user and role = 'budget_holder') then
    raise exception 'That person is not a budget holder in this organisation.' using errcode = '42501';
  end if;
  v_reason := 'Approval request cancelled: ' || coalesce(v_name, 'the budget holder') || ' was removed as a budget holder. Send it to someone else or approve it.';

  for v_req in select * from public.approval_requests where tenant_id = p_tenant and assignee = p_user and state = 'pending' for update loop
    select * into v_inv from public.invoices where id = v_req.invoice_id for update;
    perform public.cancel_pending_request(v_inv, 'The budget holder was removed from the organisation.');
    -- Back to AP as needs review, with the reason.
    update public.invoices set status = 'needs_review', error = left(v_reason, 1000)
     where id = v_inv.id and status in ('ready', 'needs_review');
  end loop;

  delete from public.department_members where tenant_id = p_tenant and user_id = p_user;
  delete from public.memberships where tenant_id = p_tenant and user_id = p_user;
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
    values (p_tenant, null, 'user', (select auth.uid()), 'tenant.budget_holder_removed',
            jsonb_build_object('summary', 'Budget holder removed: ' || coalesce(v_name, 'unknown'), 'user_id', p_user));
  return 'removed';
end;
$$;

-- Rename a department (a label). Who can see what does not change.
create function public.rename_department(p_department uuid, p_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dept public.departments;
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
  if (select auth.uid()) is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not public.is_aal2() then raise exception 'Two-step verification is required.' using errcode = '42501'; end if;
  select * into v_dept from public.departments where id = p_department for update;
  if v_dept.id is null or not public.is_staff(v_dept.tenant_id) then raise exception 'Department not found.' using errcode = '42501'; end if;
  if not public.has_role(v_dept.tenant_id, array['admin']::public.membership_role[]) then
    raise exception 'Only an admin can rename departments.' using errcode = '42501';
  end if;
  if v_name is null or length(v_name) > 80 then raise exception 'Enter a department name (80 characters at most).' using errcode = '22023'; end if;
  if exists (select 1 from public.departments where tenant_id = v_dept.tenant_id and name = v_name and id <> v_dept.id) then
    raise exception 'There is already a department with that name.' using errcode = '42501';
  end if;
  update public.departments set name = v_name where id = v_dept.id;
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
    values (v_dept.tenant_id, null, 'user', (select auth.uid()), 'tenant.department_renamed',
            jsonb_build_object('summary', 'Department renamed from ' || v_dept.name || ' to ' || v_name, 'department_id', v_dept.id));
  return 'renamed';
end;
$$;

-- Move a budget holder to a department (created if new). Their existing requests keep their label and stay
-- theirs; only new requests use the new department.
create function public.set_budget_holder_department(p_tenant uuid, p_user uuid, p_department text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := nullif(btrim(coalesce(p_department, '')), '');
  v_id   uuid;
begin
  if (select auth.uid()) is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not public.is_aal2() then raise exception 'Two-step verification is required.' using errcode = '42501'; end if;
  if not public.has_role(p_tenant, array['admin']::public.membership_role[]) then
    raise exception 'Only an admin can change a budget holder''s department.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.memberships where tenant_id = p_tenant and user_id = p_user and role = 'budget_holder') then
    raise exception 'That person is not a budget holder in this organisation.' using errcode = '42501';
  end if;
  if v_name is null or length(v_name) > 80 then raise exception 'Enter a department (80 characters at most).' using errcode = '22023'; end if;
  insert into public.departments (tenant_id, name) values (p_tenant, v_name) on conflict (tenant_id, name) do nothing;
  select id into v_id from public.departments where tenant_id = p_tenant and name = v_name;
  delete from public.department_members where tenant_id = p_tenant and user_id = p_user;
  insert into public.department_members (department_id, tenant_id, user_id) values (v_id, p_tenant, p_user);
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
    values (p_tenant, null, 'user', (select auth.uid()), 'tenant.budget_holder_department_changed',
            jsonb_build_object('summary', public.member_name(p_user) || ' moved to ' || v_name, 'user_id', p_user, 'department_id', v_id));
  return v_id;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['rename_department(uuid, text)', 'set_budget_holder_department(uuid, uuid, text)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
