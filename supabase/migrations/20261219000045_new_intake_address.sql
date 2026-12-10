-- A new email intake address, for an organisation whose address leaked or attracts unwanted mail. An admin with
-- two-step verification replaces the secret part (tenants.inbound_token) with a new random one; the old address
-- then behaves like any unknown address (accepted by the webhook, nothing stored). Audited.
create function public.rotate_inbound_token(p_tenant uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_token text := replace(gen_random_uuid()::text, '-', '');
begin
  perform public.require_team_admin(p_tenant);
  update public.tenants set inbound_token = v_token where id = p_tenant;
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
    values (p_tenant, null, 'user', (select auth.uid()), 'tenant.intake_address_changed',
            jsonb_build_object('summary', 'Email intake address replaced with a new one. The old address no longer delivers anything.'));
  return v_token;
end;
$$;
revoke execute on function public.rotate_inbound_token(uuid) from public, anon;
grant execute on function public.rotate_inbound_token(uuid) to authenticated;
