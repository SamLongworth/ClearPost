-- Database-level MFA: admin and approver writes, and any read of connections or
-- tenant settings, need a session that has passed a second factor (aal2).
-- Restrictive policies are ANDed with the permissive ones, so they can only narrow access.

create function public.is_aal2()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2';
$$;
revoke execute on function public.is_aal2() from public, anon;
grant execute on function public.is_aal2() to authenticated, service_role;

-- Writes
create policy invoices_insert_requires_mfa on public.invoices
  as restrictive for insert to authenticated
  with check (public.is_aal2());

create policy invoices_update_requires_mfa on public.invoices
  as restrictive for update to authenticated
  using (public.is_aal2())
  with check (public.is_aal2());

create policy tenant_settings_update_requires_mfa on public.tenant_settings
  as restrictive for update to authenticated
  using (public.is_aal2())
  with check (public.is_aal2());

-- Reads
create policy connections_select_requires_mfa on public.connections
  as restrictive for select to authenticated
  using (public.is_aal2());

create policy tenant_settings_select_requires_mfa on public.tenant_settings
  as restrictive for select to authenticated
  using (public.is_aal2());

-- Audit events written by users also need aal2.
create or replace function public.log_event(
  p_tenant     uuid,
  p_invoice    uuid,
  p_event_type text,
  p_detail     jsonb default '{}'::jsonb
)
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
