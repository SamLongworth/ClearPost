-- Week 4, stage A (docs/week4-plan.md).
--
--  * Retention: invoices record when their stored file was deleted (file_deleted_at). The retention job
--    (server) deletes a file only for an invoice that is posted or rejected, counted from the posting or the
--    rejection, never while it awaits approval or posting or has a pending department request; it audits
--    every deletion (modules/ap/pipeline/retention.ts).
--  * Live posting: a per-tenant switch, off by default, replacing XERO_ALLOW_LIVE_POSTING (decision 11). Only an
--    operator can change it: set_live_posting() can be run by the service role alone (the operator's
--    script), never by a signed-in user, and every change is audited with the operator's name and a reason.

alter table public.invoices add column file_deleted_at timestamptz;

alter table public.tenants
  add column live_posting_enabled    boolean not null default false,
  add column live_posting_changed_at timestamptz;
-- Signed-in users already read their own tenant (tenants_select); they have no update grant on tenants.

create function public.set_live_posting(p_tenant uuid, p_enabled boolean, p_operator text, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_operator text := nullif(btrim(coalesce(p_operator, '')), '');
  v_reason   text := nullif(btrim(coalesce(p_reason, '')), '');
  v_tenant   public.tenants;
begin
  if p_enabled is null then raise exception 'Say whether live posting is on or off.' using errcode = '22023'; end if;
  if v_operator is null or length(v_operator) > 120 then raise exception 'Name the operator making the change.' using errcode = '22023'; end if;
  if v_reason is null or length(v_reason) > 500 then raise exception 'Give a reason for the change.' using errcode = '22023'; end if;
  select * into v_tenant from public.tenants where id = p_tenant for update;
  if v_tenant.id is null then raise exception 'Tenant not found.' using errcode = '42501'; end if;
  if v_tenant.live_posting_enabled = p_enabled then
    return case when p_enabled then 'already on' else 'already off' end;
  end if;
  update public.tenants set live_posting_enabled = p_enabled, live_posting_changed_at = clock_timestamp() where id = p_tenant;
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
    values (p_tenant, null, 'system', null, 'tenant.live_posting_changed',
            jsonb_build_object('summary', 'Live posting to Xero turned ' || case when p_enabled then 'on' else 'off' end || ' by Clearpost (' || v_operator || '): ' || v_reason,
                               'enabled', p_enabled, 'operator', v_operator, 'reason', v_reason));
  return case when p_enabled then 'on' else 'off' end;
end;
$$;
revoke execute on function public.set_live_posting(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.set_live_posting(uuid, boolean, text, text) to service_role;

-- file_deleted_at is the retention job's record (server only): users can never set or clear it. The file
-- guard from 0033, with that column added.
create or replace function public.invoices_protect_file()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.file_path is not null and new.file_path <> (new.tenant_id::text || '/' || new.id::text) then
      raise exception 'an invoice''s file is stored at its own path, chosen by the server' using errcode = '42501';
    end if;
    if new.file_deleted_at is not null then
      raise exception 'an invoice''s stored file and how it arrived cannot be changed' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.file_path is distinct from old.file_path
     or new.file_sha256 is distinct from old.file_sha256
     or new.source is distinct from old.source
     or new.received_at is distinct from old.received_at
     or new.inbound_message_id is distinct from old.inbound_message_id
     or new.file_deleted_at is distinct from old.file_deleted_at then
    raise exception 'an invoice''s stored file and how it arrived cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;
