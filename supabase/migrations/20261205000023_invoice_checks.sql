-- Day 4: the checks stage. supplier_match (jsonb), coding_source and coding_confidence already exist (0015).

alter table public.invoices
  add column coding_reason text check (coding_reason is null or length(coding_reason) <= 300),
  add column checked_at    timestamptz;

-- The duplicate check looks up a tenant's earlier invoices by supplier.
create index if not exists invoices_tenant_supplier_idx on public.invoices (tenant_id, supplier_id, created_at) where supplier_id is not null;

-- Statuses and checks are decided by code (server, service role) only. Signed-in users may still edit an
-- invoice and make the human decisions (needs review, approve, reject), but they can never write what the
-- system decides: the checks, the reading, the supplier match, the coding source and confidence, the
-- AI cost, or a system status. Approval is only possible from ready or needs review, never from flagged.
create function public.invoices_protect_decided()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new; -- the server (service role) and migrations
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'received' or new.checks <> '{}'::jsonb or new.extraction is not null or new.supplier_match is not null
       or new.coding_source is not null or new.coding_confidence is not null or new.coding_reason is not null or new.checked_at is not null
       or new.confidence is not null or new.model_used is not null or coalesce(new.cost_pence, 0) <> 0 then
      raise exception 'a new invoice starts as received; checks and statuses are set by the system' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.checks is distinct from old.checks
     or new.extraction is distinct from old.extraction
     or new.supplier_match is distinct from old.supplier_match
     or new.coding_source is distinct from old.coding_source
     or new.coding_confidence is distinct from old.coding_confidence
     or new.coding_reason is distinct from old.coding_reason
     or new.checked_at is distinct from old.checked_at
     or new.confidence is distinct from old.confidence
     or new.model_used is distinct from old.model_used
     or new.cost_pence is distinct from old.cost_pence then
    raise exception 'checks and readings are set by the system' using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    if new.status not in ('needs_review', 'approved', 'rejected') then
      raise exception 'that status is set by the system' using errcode = '42501';
    end if;
    if new.status = 'approved' and old.status not in ('ready', 'needs_review') then
      raise exception 'only a ready or needs-review invoice can be approved' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.invoices_protect_decided() from public, anon, authenticated;

create trigger invoices_protect_decided before insert or update on public.invoices
  for each row execute function public.invoices_protect_decided();
