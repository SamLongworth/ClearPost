-- Append-only audit log.
create table public.invoice_events (
  id         bigint generated always as identity primary key,
  tenant_id  uuid not null references public.tenants (id) on delete cascade,
  invoice_id uuid,
  actor_type public.actor_type not null,
  actor_id   uuid,  -- no FK: the log must outlive a deleted user
  event_type text not null check (length(btrim(event_type)) > 0),
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp(),
  check (actor_type = 'system' or actor_id is not null),
  foreign key (invoice_id, tenant_id) references public.invoices (id, tenant_id)
);
create index invoice_events_tenant_created_idx on public.invoice_events (tenant_id, created_at desc);
create index invoice_events_invoice_idx on public.invoice_events (invoice_id, created_at);

create function public.invoice_events_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'invoice_events is append-only (% not permitted)', tg_op
    using errcode = 'restrict_violation';
end;
$$;

create trigger invoice_events_no_update_delete
  before update or delete on public.invoice_events
  for each row execute function public.invoice_events_immutable();
create trigger invoice_events_no_truncate
  before truncate on public.invoice_events
  for each statement execute function public.invoice_events_immutable();

alter table public.invoice_events enable row level security;

create policy invoice_events_select on public.invoice_events
  for select to authenticated
  using (public.is_member(tenant_id));
-- No insert policy and no insert grant: members write only through log_event().

-- The only way a signed-in user adds an event. The actor is taken from the
-- session (auth.uid()), never from an argument, so nobody can log as someone else.
create function public.log_event(
  p_tenant     uuid,
  p_invoice    uuid,
  p_event_type text,
  p_detail     jsonb default '{}'::jsonb
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_id  bigint;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not public.has_role(p_tenant, array['admin', 'approver']::public.membership_role[]) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if p_invoice is not null and not exists (
    select 1 from public.invoices i where i.id = p_invoice and i.tenant_id = p_tenant
  ) then
    raise exception 'invoice not found in tenant' using errcode = '42501';
  end if;

  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
  values (p_tenant, p_invoice, 'user', v_uid, p_event_type, coalesce(p_detail, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.log_event(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.log_event(uuid, uuid, text, jsonb) to authenticated;
