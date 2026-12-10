-- One row per model call: model, tokens, latency and cost. Append-only, like the audit log.
-- Never stores prompts, invoice contents or model output.
create table public.ai_calls (
  id                bigint generated always as identity primary key,
  tenant_id         uuid not null references public.tenants (id) on delete cascade,
  invoice_id        uuid,
  purpose           text not null check (purpose in ('extract', 'extract_escalated', 'coding')),
  model             text not null,
  input_tokens      integer not null check (input_tokens >= 0),
  output_tokens     integer not null check (output_tokens >= 0),
  cache_read_tokens integer not null default 0 check (cache_read_tokens >= 0),
  cache_write_tokens integer not null default 0 check (cache_write_tokens >= 0),
  latency_ms        integer not null check (latency_ms >= 0),
  cost_usd          numeric(12,6) not null check (cost_usd >= 0),
  usd_gbp_rate      numeric(8,5) not null check (usd_gbp_rate > 0),
  cost_pence        numeric(9,4) not null check (cost_pence >= 0),
  outcome           text not null check (outcome in ('ok', 'invalid', 'refusal', 'error')),
  created_at        timestamptz not null default clock_timestamp(),
  foreign key (invoice_id, tenant_id) references public.invoices (id, tenant_id) on delete cascade
);
create index ai_calls_tenant_created_idx on public.ai_calls (tenant_id, created_at desc);
create index ai_calls_invoice_idx on public.ai_calls (invoice_id);

-- Rows may only disappear when their invoice or tenant is deleted (cascade); never by update or delete directly.
create function public.ai_calls_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' or (tg_op = 'DELETE' and pg_trigger_depth() < 2) or tg_op = 'TRUNCATE' then
    raise exception 'ai_calls is append-only (% not permitted)', tg_op using errcode = 'restrict_violation';
  end if;
  return old;
end;
$$;
create trigger ai_calls_no_update before update on public.ai_calls
  for each row execute function public.ai_calls_immutable();
create trigger ai_calls_no_direct_delete before delete on public.ai_calls
  for each row execute function public.ai_calls_immutable();
create trigger ai_calls_no_truncate before truncate on public.ai_calls
  for each statement execute function public.ai_calls_immutable();

alter table public.ai_calls enable row level security;
create policy ai_calls_select on public.ai_calls
  for select to authenticated using (public.is_member(tenant_id));

revoke all on public.ai_calls from anon, authenticated;
grant select on public.ai_calls to authenticated;
revoke update, delete, truncate on public.ai_calls from service_role;
