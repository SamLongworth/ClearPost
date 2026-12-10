-- Every hold note and send-back comment, kept in full (audit trail export and screen).
--
-- Until now an invoice kept only its LATEST hold note (invoices.hold_note) and its latest send-back comment
-- (inside invoices.error), so earlier ones were overwritten. Approve and reject comments were already kept in
-- full in invoice_approvals (append-only), and bank verification notes in bank_verifications.
--
-- invoice_notes is append-only: one row per hold and per send-back, with who wrote it and when. It is filled
-- by a trigger on invoices, so every path that holds or sends back an invoice is covered without changing
-- those functions: hold_invoice() sets held_at and hold_note; send_back_to_review() (from ready, or from a
-- failed posting) sets status needs_review and error 'Sent back to review: <comment>'. Nobody writes to it
-- directly. Readable exactly like the invoice's other records: staff who can view the invoice, with two-step
-- verification. The current notes are copied in (backfill), dated by their own events.

create table public.invoice_notes (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  invoice_id  uuid not null,
  kind        text not null check (kind in ('hold', 'send_back')),
  author_id   uuid,
  body        text not null check (length(btrim(body)) > 0 and length(body) <= 1000),
  created_at  timestamptz not null default clock_timestamp(),
  foreign key (invoice_id, tenant_id) references public.invoices (id, tenant_id) on delete cascade
);
create index invoice_notes_invoice_idx on public.invoice_notes (invoice_id, created_at);

-- Append-only: no update or delete (except the cascade when a tenant or invoice is deleted), no truncate.
create function public.invoice_notes_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'invoice notes cannot be changed' using errcode = '23001';
end;
$$;
create trigger invoice_notes_no_update before update or delete on public.invoice_notes
  for each row when (pg_trigger_depth() < 1) execute function public.invoice_notes_immutable();
create trigger invoice_notes_no_truncate before truncate on public.invoice_notes
  for each statement execute function public.invoice_notes_immutable();

alter table public.invoice_notes enable row level security;
create policy invoice_notes_select on public.invoice_notes for select to authenticated using (public.can_view_invoice(tenant_id, invoice_id));
create policy invoice_notes_select_requires_mfa on public.invoice_notes as restrictive for select to authenticated using (public.is_aal2());
create policy invoice_notes_staff_only on public.invoice_notes as restrictive for all to authenticated
  using (public.is_staff(tenant_id)) with check (public.is_staff(tenant_id));
revoke all on public.invoice_notes from anon, authenticated;
grant select on public.invoice_notes to authenticated;
revoke update, delete, truncate on public.invoice_notes from service_role;

-- Fill it from the invoice itself, whichever function made the change.
create function public.invoices_record_notes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prefix constant text := 'Sent back to review: ';
begin
  -- A hold: a new held_at (or a new note on the same hold).
  if new.held_at is not null and new.hold_note is not null and length(btrim(new.hold_note)) > 0
     and (old.held_at is distinct from new.held_at or old.hold_note is distinct from new.hold_note) then
    insert into public.invoice_notes (tenant_id, invoice_id, kind, author_id, body)
    values (new.tenant_id, new.id, 'hold', (select auth.uid()), left(new.hold_note, 1000));
  end if;
  -- A send-back: the invoice returns to needs review carrying the comment.
  if new.status = 'needs_review' and new.error like v_prefix || '%'
     and (old.status is distinct from new.status or old.error is distinct from new.error)
     and length(btrim(substr(new.error, length(v_prefix) + 1))) > 0 then
    insert into public.invoice_notes (tenant_id, invoice_id, kind, author_id, body)
    values (new.tenant_id, new.id, 'send_back', (select auth.uid()), left(substr(new.error, length(v_prefix) + 1), 1000));
  end if;
  return null;
end;
$$;
revoke execute on function public.invoices_record_notes() from public, anon, authenticated;
create trigger invoices_record_notes after update of held_at, hold_note, status, error on public.invoices
  for each row execute function public.invoices_record_notes();

-- Backfill: the notes still on invoices today, each dated and attributed by its latest matching event.
insert into public.invoice_notes (tenant_id, invoice_id, kind, author_id, body, created_at)
select i.tenant_id, i.id, 'hold', e.actor_id, left(i.hold_note, 1000), coalesce(e.created_at, i.held_at)
from public.invoices i
left join lateral (
  select ev.actor_id, ev.created_at from public.invoice_events ev
  where ev.invoice_id = i.id and ev.event_type = 'invoice.held' order by ev.created_at desc, ev.id desc limit 1
) e on true
where i.held_at is not null and i.hold_note is not null and length(btrim(i.hold_note)) > 0;

insert into public.invoice_notes (tenant_id, invoice_id, kind, author_id, body, created_at)
select i.tenant_id, i.id, 'send_back', e.actor_id, left(substr(i.error, length('Sent back to review: ') + 1), 1000), e.created_at
from public.invoices i
join lateral (
  select ev.actor_id, ev.created_at from public.invoice_events ev
  where ev.invoice_id = i.id and ev.event_type = 'invoice.sent_back' order by ev.created_at desc, ev.id desc limit 1
) e on true
where i.status = 'needs_review' and i.error like 'Sent back to review: %'
  and length(btrim(substr(i.error, length('Sent back to review: ') + 1))) > 0;
