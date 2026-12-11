-- Dropped documents (decided 11 December 2026). An emailed document the AI reads as "not an invoice" is still kept
-- out of the review queue, but its file is now kept for 30 days instead of deleted at once, so an admin can open it
-- and restore it if it was really an invoice (the review's concern: a misread, or text planted in a document, used
-- to destroy a real invoice with nobody seeing it). The daily retention job deletes the file after 30 days.

alter table public.invoices
  add column restored_at timestamptz,
  add column restored_by uuid;

-- Set only by restore_dropped_invoice, never by a signed-in person directly.
create function public.invoices_protect_restore()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and (new.restored_at is distinct from case when tg_op = 'UPDATE' then old.restored_at end
          or new.restored_by is distinct from case when tg_op = 'UPDATE' then old.restored_by end) then
    raise exception 'a restore is recorded by the system' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger invoices_protect_restore before insert or update on public.invoices
  for each row execute function public.invoices_protect_restore();

-- An admin with two-step verification restores a dropped document within 30 days: it goes back to be read as an
-- invoice (reusing the reading already paid for), then through the normal checks to review. Audited.
create function public.restore_dropped_invoice(p_invoice uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices;
  v_uid uuid := (select auth.uid());
begin
  select * into v_inv from public.invoices where id = p_invoice for update;
  if v_inv.id is null or not public.is_member(v_inv.tenant_id) then
    raise exception 'Invoice not found.' using errcode = '42501';
  end if;
  if not public.is_aal2() or not public.has_role(v_inv.tenant_id, array['admin']::public.membership_role[]) then
    raise exception 'Only an admin can restore a dropped document.' using errcode = '42501';
  end if;
  perform public.require_module(v_inv.tenant_id, 'ap');
  if v_inv.discarded_at is null then
    raise exception 'This document was not dropped.' using errcode = '22023';
  end if;
  if v_inv.file_path is null or v_inv.file_deleted_at is not null or v_inv.discarded_at < now() - interval '30 days' then
    raise exception 'This document''s file has been deleted (dropped documents are kept for 30 days), so it cannot be restored.' using errcode = '22023';
  end if;

  update public.invoices
     set status = 'extracting', discarded_at = null, discard_reason = null, error = null,
         restored_at = now(), restored_by = v_uid
   where id = v_inv.id;
  insert into public.jobs (tenant_id, type, payload, idempotency_key)
  values (v_inv.tenant_id, 'invoice.extract', jsonb_build_object('invoiceId', v_inv.id),
          'invoice.extract:' || v_inv.id || ':restored:' || floor(extract(epoch from now()))::bigint)
  on conflict (tenant_id, idempotency_key) do nothing;
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
  values (v_inv.tenant_id, v_inv.id, 'user', v_uid, 'invoice.restored',
          jsonb_build_object('summary', 'Restored: it was dropped as not an invoice. It goes through the checks to review as an invoice.'));
  return 'extracting';
end;
$$;
revoke execute on function public.restore_dropped_invoice(uuid) from public, anon;
grant execute on function public.restore_dropped_invoice(uuid) to authenticated;
revoke execute on function public.invoices_protect_restore() from public, anon, authenticated;
