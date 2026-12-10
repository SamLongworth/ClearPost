-- Team management (security review findings 2 and 3; docs/security-review.md).
--
--  1. member_profiles: each person's display name, set by admins (or by the server at invitation), never by the
--     person. Until now names came from data each user can edit about themselves, so a staff member could
--     rename themselves to look like a colleague. member_name(), which every list of names already uses, now
--     reads this table (falling back to the email's local part), and today's names are copied in once.
--  2. Admins manage their organisation's AP team, each step authorised and audited in the database:
--     authorize_staff_invite (the server then creates the account and sends the invitation), set_member_role,
--     set_member_name, remove_member, and tenant_members_admin (the team list). Nobody changes their own role
--     or removes themselves, and an organisation can never lose its last admin.
--  3. The outbox gains two templates: the staff invitation and the password reset.

-- ---------------------------------------------------------------- 1. names
create table public.member_profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  full_name  text not null check (length(btrim(full_name)) between 1 and 120),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);
alter table public.member_profiles enable row level security;
revoke all on public.member_profiles from anon, authenticated;

insert into public.member_profiles (user_id, full_name)
select u.id, left(btrim(u.raw_user_meta_data ->> 'full_name'), 120)
from auth.users u
where nullif(btrim(u.raw_user_meta_data ->> 'full_name'), '') is not null
on conflict (user_id) do nothing;

-- New accounts: the name given when the account is created (by an admin's invitation, the operator or the
-- dashboard) becomes the profile. Only on creation: later edits of their own user data by the person are ignored.
create function public.member_profile_on_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if nullif(btrim(new.raw_user_meta_data ->> 'full_name'), '') is not null then
    insert into public.member_profiles (user_id, full_name) values (new.id, left(btrim(new.raw_user_meta_data ->> 'full_name'), 120))
      on conflict (user_id) do nothing;
  end if;
  return new;
end;
$$;
revoke execute on function public.member_profile_on_signup() from public, anon, authenticated;
create trigger member_profile_on_signup after insert on auth.users
  for each row execute function public.member_profile_on_signup();

create or replace function public.member_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.full_name from public.member_profiles p where p.user_id = u.id), split_part(u.email, '@', 1))
  from auth.users u where u.id = p_user;
$$;

-- The signed-in person's own name, as admins set it (the top bar).
create function public.current_member_name()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select public.member_name((select auth.uid()));
$$;
revoke execute on function public.current_member_name() from public, anon;
grant execute on function public.current_member_name() to authenticated;

-- ---------------------------------------------------------------- 2. the team
create function public.tenant_members_admin(p_tenant uuid)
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
           coalesce((u.raw_user_meta_data ->> 'needs_password')::boolean, false),
           u.last_sign_in_at
    from public.memberships m join auth.users u on u.id = m.user_id
    where m.tenant_id = p_tenant and m.role in ('admin', 'approver', 'viewer')
    order by public.member_name(m.user_id);
end;
$$;
revoke execute on function public.tenant_members_admin(uuid) from public, anon;
grant execute on function public.tenant_members_admin(uuid) to authenticated;

create function public.require_team_admin(p_tenant uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not public.is_aal2() then raise exception 'Two-step verification is required.' using errcode = '42501'; end if;
  if not public.has_role(p_tenant, array['admin']::public.membership_role[]) then
    raise exception 'Only an admin can manage the team.' using errcode = '42501';
  end if;
end;
$$;
revoke execute on function public.require_team_admin(uuid) from public, anon, authenticated;

create function public.audit_team(p_tenant uuid, p_type text, p_summary text, p_user uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
  values (p_tenant, null, 'user', (select auth.uid()), p_type, jsonb_build_object('summary', p_summary, 'user_id', p_user));
$$;
revoke execute on function public.audit_team(uuid, text, text, uuid) from public, anon, authenticated;

-- How a role is written in the audit trail.
create function public.role_word(p_role public.membership_role)
returns text language sql immutable set search_path = '' as $$
  select case p_role when 'admin' then 'an admin' when 'approver' then 'an approver' when 'viewer' then 'a viewer' else 'a budget holder' end;
$$;
revoke execute on function public.role_word(public.membership_role) from public, anon, authenticated;

-- The server creates the account and sends the email only after this says yes.
create function public.authorize_staff_invite(p_tenant uuid, p_email text, p_name text, p_role public.membership_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name  text := nullif(btrim(coalesce(p_name, '')), '');
begin
  perform public.require_team_admin(p_tenant);
  if p_role is null or p_role not in ('admin', 'approver', 'viewer') then raise exception 'Choose admin, approver or viewer.' using errcode = '22023'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 320 then raise exception 'Enter a valid email address.' using errcode = '22023'; end if;
  if v_name is null or length(v_name) > 120 then raise exception 'Enter the person''s name.' using errcode = '22023'; end if;
  if exists (select 1 from public.memberships m join auth.users u on u.id = m.user_id where m.tenant_id = p_tenant and lower(u.email) = v_email) then
    raise exception 'That person is already a member of this organisation.' using errcode = '42501';
  end if;
  perform public.audit_team(p_tenant, 'tenant.member_invited', v_name || ' invited as ' || public.role_word(p_role), null);
end;
$$;
revoke execute on function public.authorize_staff_invite(uuid, text, text, public.membership_role) from public, anon;
grant execute on function public.authorize_staff_invite(uuid, text, text, public.membership_role) to authenticated;

create function public.set_member_role(p_tenant uuid, p_user uuid, p_role public.membership_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_old public.membership_role;
begin
  perform public.require_team_admin(p_tenant);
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
revoke execute on function public.set_member_role(uuid, uuid, public.membership_role) from public, anon;
grant execute on function public.set_member_role(uuid, uuid, public.membership_role) to authenticated;

create function public.set_member_name(p_tenant uuid, p_user uuid, p_name text)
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

create function public.remove_member(p_tenant uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_role public.membership_role; v_name text;
begin
  perform public.require_team_admin(p_tenant);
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
revoke execute on function public.remove_member(uuid, uuid) from public, anon;
grant execute on function public.remove_member(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- 3. the outbox
alter table public.email_outbox drop constraint email_outbox_template_check;
alter table public.email_outbox add constraint email_outbox_template_check check (template in (
  'approval_requested', 'approval_decided', 'approval_cancelled', 'budget_holder_invitation',
  'invoice_assigned', 'posting_failed', 'approval_digest', 'xero_reconnect', 'xero_bank_change',
  'staff_invitation', 'password_reset'
));
