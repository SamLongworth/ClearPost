-- End-to-end review, Tier 2 (reliability), 10 December 2026. docs/security-review.md lists the findings.
-- Nothing here deletes data.

-- ================================================================== the accounts payable emails a stopped module may not send
-- Every template except a staff invitation and a password reset belongs to accounts payable.
create function public.email_template_module(p_template text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_template in ('staff_invitation', 'password_reset') then null else 'ap' end;
$$;

-- ================================================================== held jobs (module entitlements, 0047)
-- Keeping the Xero connection alive is organisation-level work: held during a long suspension, the 60-day refresh
-- token expired and the connection died, so the postings held to finish on reactivation failed (T2.1).
create or replace function public.job_module(p_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_type in ('invoice.intake', 'invoice.extract', 'invoice.check', 'invoice.post', 'invoice.bank_verify',
                              'supplier.bank_recheck', 'notify.send', 'email.send', 'xero.sync')
              then 'ap' end;
$$;

-- The organisations with a module live today, for the server's scheduler (so it stops queueing work for an
-- organisation whose module is off, instead of piling up jobs that then all run at once on reactivation: T2.3).
create function public.live_module_tenants(p_module text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.tenant_id from public.module_entitlements e
  where e.module_key = p_module and public.entitlement_live(e.status, e.starts_on, e.ends_on);
$$;

-- What the worker could run now: queued, due, and not held. The operator's "queue stuck" alert reads this instead of
-- every queued job, so a suspended organisation's held jobs no longer raise it every hour (T2.2).
create function public.ops_queue_backlog()
returns table (waiting bigint, oldest_due timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select count(*), min(j.run_after)
  from public.jobs j
  where j.status = 'queued' and j.run_after <= now()
    and (public.job_module(j.type) is null or public.tenant_has_module(j.tenant_id, public.job_module(j.type)));
$$;

-- ================================================================== jobs that outlive their time limit (T2.4)
-- A job still "running" after p_stale_after was killed with its function (for example an AI read longer than the
-- function's time limit). It was claimed again every 10 minutes for ever, with no check of max_attempts, so a slow
-- document could be paid for over and over. Now a stale job that has used all its attempts is stopped (dead, with a
-- reason) instead of being claimed again; the existing sweeps then handle its invoice as for any stopped job.
-- p_types (new): only these job types, so a worker with little time left claims only jobs that can finish in it
-- (lib/jobs/durations.ts). The old three-argument form is replaced (two forms would be ambiguous to the API).
drop function public.claim_jobs(text, integer, interval);
create function public.claim_jobs(p_worker text, p_limit integer, p_stale_after interval default interval '10 minutes', p_types text[] default null)
returns setof public.jobs
language plpgsql
set search_path = ''
as $$
begin
  update public.jobs j
     set status = 'dead', finished_at = now(), locked_at = null, locked_by = null,
         last_error = 'Stopped: it ran past its time limit on every attempt.'
   where j.status = 'running' and j.locked_at < now() - p_stale_after and j.attempts >= j.max_attempts;

  return query
  with due as (
    select j.id
    from public.jobs j
    where ((j.status = 'queued' and j.run_after <= now())
           or (j.status = 'running' and j.locked_at < now() - p_stale_after))
      and (public.job_module(j.type) is null or public.tenant_has_module(j.tenant_id, public.job_module(j.type)))
      and (p_types is null or j.type = any (p_types))
    order by j.run_after
    limit p_limit
    for update skip locked
  )
  update public.jobs j
     set status = 'running', locked_at = now(), locked_by = p_worker, attempts = j.attempts + 1
    from due
   where j.id = due.id
  returning j.*;
end;
$$;

-- ================================================================== emails queued before a module stopped (T2.3)
-- apply_module_stop from 0047, now also suppressing accounts payable emails already in the outbox and waiting to
-- be delivered (they were still sent after a suspension).
create or replace function public.apply_module_stop(p_tenant uuid, p_module text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cleared uuid[];
  v_jobs integer := 0;
  v_note text := 'Approval cleared: accounts payable was suspended or ended before this invoice was sent to Xero. Review it and approve it again.';
begin
  if p_module <> 'ap' then return '{}'::jsonb; end if;

  select coalesce(array_agg(i.id), '{}') into v_cleared
  from public.invoices i
  left join public.xero_postings x on x.invoice_id = i.id
  where i.tenant_id = p_tenant and i.status = 'approved'
    and (x.invoice_id is null or x.state in ('queued', 'failed'));

  update public.invoices
     set status = 'needs_review', error = v_note,
         approver_id = null, approved_at = null, post_requested_at = null,
         second_approver_id = null, second_approved_at = null
   where id = any (v_cleared);
  update public.xero_postings
     set state = 'failed', failure_code = 'module_stopped', failure_reason = 'Not sent: accounts payable was suspended or ended.'
   where invoice_id = any (v_cleared) and state = 'queued';
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
  select p_tenant, id, 'system', null, 'invoice.approval_cleared',
         jsonb_build_object('summary', 'Approval cleared: accounts payable was suspended or ended before posting. Approve again after review.')
  from unnest(v_cleared) as id;

  update public.jobs
     set status = 'dead', last_error = 'Cancelled: accounts payable was suspended or ended.', finished_at = now(), locked_at = null, locked_by = null
   where tenant_id = p_tenant and status = 'queued'
     and (type in ('notify.send', 'email.send')
          or (type = 'invoice.post' and (payload ->> 'invoiceId')::uuid = any (v_cleared)));
  get diagnostics v_jobs = row_count;

  update public.email_outbox
     set state = 'suppressed', error = 'Not sent: accounts payable was suspended or ended.'
   where tenant_id = p_tenant and state = 'queued' and public.email_template_module(template) = 'ap';

  return jsonb_build_object('approvals_cleared', coalesce(array_length(v_cleared, 1), 0), 'jobs_cancelled', v_jobs);
end;
$$;

-- ================================================================== who may execute what
do $$
declare f text;
begin
  foreach f in array array['public.email_template_module(text)', 'public.job_module(text)', 'public.live_module_tenants(text)',
                           'public.ops_queue_backlog()', 'public.claim_jobs(text, integer, interval, text[])', 'public.apply_module_stop(uuid, text)']
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
