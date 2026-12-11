-- End-to-end review, Tier 3 (11 December 2026): the last admin. set_member_role and remove_member counted the
-- organisation's admins without stopping a second change at the same moment, so two admins removing (or demoting)
-- each other at once could both pass "an organisation needs at least one admin" and leave none. Each now takes a
-- per-organisation lock first, so changes to one organisation's team happen one after the other. The rest of
-- each function is as in 0044.
create or replace function public.set_member_role(p_tenant uuid, p_user uuid, p_role public.membership_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_old public.membership_role;
begin
  perform public.require_team_admin(p_tenant);
  -- One team change at a time per organisation (review Tier 3): the admin count below cannot race.
  perform pg_advisory_xact_lock(hashtextextended('clearpost.team:' || p_tenant::text, 0));
  if p_user = (select auth.uid()) then raise exception 'You cannot change your own role. Ask another admin.' using errcode = '42501'; end if;
  if p_role is null or p_role not in ('admin', 'approver', 'viewer') then raise exception 'Choose admin, approver or viewer.' using errcode = '22023'; end if;
  select role into v_old from public.memberships where tenant_id = p_tenant and user_id = p_user for update;
  if v_old is null or v_old not in ('admin', 'approver', 'viewer') then raise exception 'That person is not in this team.' using errcode = '22023'; end if;
  if v_old = p_role then return; end if;
  if v_old = 'admin' and (select count(*) from public.memberships where tenant_id = p_tenant and role = 'admin') <= 1 then
    raise exception 'An organisation needs at least one admin.' using errcode = '42501';
  end if;
  update public.memberships set role = p_role where tenant_id = p_tenant and user_id = p_user;
  -- An invoice assigned to someone who can no longer approve goes back to the pool.
  if p_role = 'viewer' then
    update public.invoices set assigned_approver_id = null where tenant_id = p_tenant and assigned_approver_id = p_user and status in ('needs_review', 'ready', 'flagged');
  end if;
  perform public.audit_team(p_tenant, 'tenant.member_role_changed', public.member_name(p_user) || ' is now ' || public.role_word(p_role) || ' (was ' || public.role_word(v_old) || ')', p_user);
end;
$$;

create or replace function public.remove_member(p_tenant uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_role public.membership_role; v_name text;
begin
  perform public.require_team_admin(p_tenant);
  -- One team change at a time per organisation (review Tier 3): the admin count below cannot race.
  perform pg_advisory_xact_lock(hashtextextended('clearpost.team:' || p_tenant::text, 0));
  if p_user = (select auth.uid()) then raise exception 'You cannot remove yourself. Ask another admin.' using errcode = '42501'; end if;
  select role into v_role from public.memberships where tenant_id = p_tenant and user_id = p_user for update;
  if v_role is null or v_role not in ('admin', 'approver', 'viewer') then raise exception 'That person is not in this team (budget holders are removed under Budget holders).' using errcode = '22023'; end if;
  if v_role = 'admin' and (select count(*) from public.memberships where tenant_id = p_tenant and role = 'admin') <= 1 then
    raise exception 'An organisation needs at least one admin.' using errcode = '42501';
  end if;
  v_name := public.member_name(p_user);
  update public.invoices set assigned_approver_id = null where tenant_id = p_tenant and assigned_approver_id = p_user and status in ('needs_review', 'ready', 'flagged');
  delete from public.notification_preferences where tenant_id = p_tenant and user_id = p_user;
  delete from public.memberships where tenant_id = p_tenant and user_id = p_user;
  perform public.audit_team(p_tenant, 'tenant.member_removed', v_name || ' was removed from the team (' || public.role_word(v_role) || ')', p_user);
end;
$$;

