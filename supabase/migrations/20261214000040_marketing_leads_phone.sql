-- Marketing site: an optional phone number on walkthrough requests (docs/leads.md).
--
-- The landing page form now offers an optional phone number ("if you give a phone number, we'll call you to book in").
-- It gets its own column. marketing_submit_lead gains a sixth argument, p_phone, which defaults to null, so a caller
-- that still sends the five original arguments keeps working: apply this migration first, then deploy the site.
-- The function is replaced (the signature changes), so its privileges are set again: the service role only.
-- The readiness probe (migration 0038) is replaced to look for the new signature.

alter table marketing.leads
  add column phone text check (phone is null or (phone = btrim(phone) and char_length(phone) between 7 and 30));

drop function public.marketing_submit_lead(text, text, text, text, text);

create function public.marketing_submit_lead(p_email text, p_erp text, p_erp_other text, p_comment text, p_ip_hash text, p_phone text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_ip_hash, 0));
  if (select count(*) from marketing.leads where ip_hash = p_ip_hash and created_at > now() - interval '1 hour') >= 5 then
    return 'rate_limited';
  end if;
  insert into marketing.leads (email, phone, erp, erp_other, comment, ip_hash) values (p_email, p_phone, p_erp, p_erp_other, p_comment, p_ip_hash);
  return 'ok';
end;
$$;
revoke execute on function public.marketing_submit_lead(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.marketing_submit_lead(text, text, text, text, text, text) to service_role;

create or replace function public.marketing_leads_ready()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- Fails (and the caller reports "marketing leads unavailable") if the table or the insert function is missing.
  perform phone from marketing.leads limit 0;
  return to_regprocedure('public.marketing_submit_lead(text, text, text, text, text, text)') is not null;
end;
$$;
