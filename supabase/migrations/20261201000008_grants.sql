-- Belt and braces: Supabase can grant new tables to anon and authenticated
-- automatically. Remove all of that, then grant back only what the policies use.

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on
  public.tenants, public.memberships, public.module_entitlements, public.connections,
  public.invoices, public.invoice_events, public.tenant_settings
to authenticated;

grant insert, update on public.invoices to authenticated;
grant update on public.tenant_settings to authenticated;
-- connection_secrets: nothing is granted to anon or authenticated.

-- The audit log cannot be changed even by the service role.
revoke update, delete, truncate on public.invoice_events from service_role;
