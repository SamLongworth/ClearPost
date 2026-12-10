-- Marketing site: walkthrough requests from the public landing page (docs/leads.md).
--
-- Leads are marketing data, not tenant data. They live in their own schema, "marketing", which is NOT exposed through
-- the Supabase API (supabase/config.jsonc "schemas" lists only public and graphql_public), with row level security on
-- and no policies, and every privilege taken from anon, authenticated and public. Only the server's service role can
-- touch the table, and it does so through one function, marketing_submit_lead, which also applies the rate limit.
--
-- What is stored: the visitor's work email, their accounting system (six choices), the name of the system when they
-- chose Other, an optional comment, a keyed hash of their IP address (never the address) and the time. Nothing else:
-- no name, no company, no tracking fields.

create schema marketing;
revoke all on schema marketing from public, anon, authenticated;
grant usage on schema marketing to service_role;

create table marketing.leads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  email text not null check (email = btrim(email) and char_length(email) between 3 and 254),
  erp text not null check (erp in ('Xero', 'Sage', 'QuickBooks', 'NetSuite', 'Microsoft Dynamics 365', 'Other')),
  erp_other text check (erp_other is null or char_length(erp_other) between 1 and 100),
  comment text check (comment is null or char_length(comment) between 1 and 500),
  ip_hash text not null check (char_length(ip_hash) between 16 and 128),
  -- The system's name is given when, and only when, the choice was Other.
  constraint leads_erp_other_only_for_other check ((erp = 'Other') = (erp_other is not null))
);
create index leads_ip_hash_created_at on marketing.leads (ip_hash, created_at);

alter table marketing.leads enable row level security;
revoke all on marketing.leads from public, anon, authenticated;
grant select, insert, update, delete on marketing.leads to service_role;

-- The only way the app writes a lead: at most 5 per IP hash per hour (counted in the table, so it holds across
-- server instances), checked and inserted under one lock per IP hash so two requests cannot both pass.
create function public.marketing_submit_lead(p_email text, p_erp text, p_erp_other text, p_comment text, p_ip_hash text)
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
  insert into marketing.leads (email, erp, erp_other, comment, ip_hash) values (p_email, p_erp, p_erp_other, p_comment, p_ip_hash);
  return 'ok';
end;
$$;
revoke execute on function public.marketing_submit_lead(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.marketing_submit_lead(text, text, text, text, text) to service_role;
