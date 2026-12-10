-- Display names of the people in a tenant (for the Approver column and audit trail).
-- auth.users is not readable by clients, so this exposes only id and name, and only
-- to members of the same tenant.
create function public.tenant_member_names(p_tenant uuid)
returns table (user_id uuid, full_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id,
         coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(u.email, '@', 1))
  from public.memberships m
  join auth.users u on u.id = m.user_id
  where m.tenant_id = p_tenant
    and public.is_member(p_tenant);
$$;
revoke execute on function public.tenant_member_names(uuid) from public, anon;
grant execute on function public.tenant_member_names(uuid) to authenticated;
