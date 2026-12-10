-- Marketing site: a readiness probe for walkthrough requests (docs/leads.md).
--
-- The app reaches marketing.leads only through functions in the public schema (marketing_submit_lead, and this
-- one): the marketing schema itself is NOT exposed through the Supabase API and must not be. This function lets the
-- health check (/api/health) and server start-up confirm the table and the insert function are in place, without
-- writing anything or returning any row. Only the service role may run it.

create function public.marketing_leads_ready()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- Fails (and the caller reports "marketing leads unavailable") if the table or the insert function is missing.
  perform 1 from marketing.leads limit 0;
  return to_regprocedure('public.marketing_submit_lead(text, text, text, text, text)') is not null;
end;
$$;
revoke execute on function public.marketing_leads_ready() from public, anon, authenticated;
grant execute on function public.marketing_leads_ready() to service_role;
