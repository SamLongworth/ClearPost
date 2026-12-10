-- Record, for each AI call, the model that actually answered and its stop reason exactly as the provider
-- sent them, so what was billed can be checked against what was asked for. Both are null when no reply
-- came back (a call recorded at its estimated cost).
alter table public.ai_calls add column response_model text check (response_model is null or length(response_model) <= 64);
alter table public.ai_calls add column stop_reason text check (stop_reason is null or length(stop_reason) <= 32);

-- ai_record_calls now writes the two new columns. Same signature, privileges unchanged.
create or replace function public.ai_record_calls(p_rows jsonb, p_reservations uuid[])
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.ai_calls (
    tenant_id, invoice_id, purpose, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
    latency_ms, cost_usd, usd_gbp_rate, cost_pence, outcome, cost_is_estimate, response_model, stop_reason
  )
  select r.tenant_id, r.invoice_id, r.purpose, r.model, r.input_tokens, r.output_tokens, r.cache_read_tokens, r.cache_write_tokens,
         r.latency_ms, r.cost_usd, r.usd_gbp_rate, r.cost_pence, r.outcome, coalesce(r.cost_is_estimate, false), r.response_model, r.stop_reason
  from jsonb_to_recordset(p_rows) as r(
    tenant_id uuid, invoice_id uuid, purpose text, model text, input_tokens integer, output_tokens integer,
    cache_read_tokens integer, cache_write_tokens integer, latency_ms integer, cost_usd numeric, usd_gbp_rate numeric,
    cost_pence numeric, outcome text, cost_is_estimate boolean, response_model text, stop_reason text
  );
  get diagnostics v_count = row_count;
  delete from public.ai_spend_reservations where id = any (coalesce(p_reservations, '{}'));
  return v_count;
end;
$$;

revoke execute on function public.ai_record_calls(jsonb, uuid[]) from public, anon, authenticated;
grant execute on function public.ai_record_calls(jsonb, uuid[]) to service_role;
