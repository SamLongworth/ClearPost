-- Postgres-backed job queue, processed by the cron-invoked worker route.

create type public.job_status as enum ('queued', 'running', 'succeeded', 'dead');

create table public.jobs (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete cascade,
  type            text not null,
  payload         jsonb not null default '{}'::jsonb,
  status          public.job_status not null default 'queued',
  attempts        integer not null default 0,
  max_attempts    integer not null default 8 check (max_attempts > 0),
  run_after       timestamptz not null default now(),
  locked_at       timestamptz,
  locked_by       text,
  last_error      text,             -- our own short message, never a response body or token
  idempotency_key text,
  finished_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, idempotency_key)
);
create index jobs_due_idx on public.jobs (run_after) where status in ('queued', 'running');
create index jobs_tenant_created_idx on public.jobs (tenant_id, created_at desc);
create trigger jobs_updated_at before update on public.jobs
  for each row execute function public.set_updated_at();

alter table public.jobs enable row level security;
-- No policies and no grants: only the service role touches jobs.
revoke all on public.jobs from anon, authenticated;

-- Claims due jobs (and jobs whose worker died) without two workers taking the same one.
create function public.claim_jobs(p_worker text, p_limit integer, p_stale_after interval default interval '10 minutes')
returns setof public.jobs
language sql
set search_path = ''
as $$
  with due as (
    select j.id
    from public.jobs j
    where (j.status = 'queued' and j.run_after <= now())
       or (j.status = 'running' and j.locked_at < now() - p_stale_after)
    order by j.run_after
    limit p_limit
    for update skip locked
  )
  update public.jobs j
     set status = 'running', locked_at = now(), locked_by = p_worker, attempts = j.attempts + 1
    from due
   where j.id = due.id
  returning j.*;
$$;
revoke execute on function public.claim_jobs(text, integer, interval) from public, anon, authenticated;
grant execute on function public.claim_jobs(text, integer, interval) to service_role;
