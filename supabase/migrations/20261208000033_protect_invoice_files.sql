-- Security fix: an invoice's stored file can only ever be its own.
--
-- Signed-in users have insert and update on invoices (for coding and for uploads), and file_path was not among
-- the protected columns. An admin or approver could therefore point one of their invoices at another
-- tenant's stored file; the document routes read file_path through the user's session and then download that
-- path with the service role, so they would have served it. Now, for signed-in users:
--   * a new invoice's file_path must be empty or exactly "<tenant_id>/<id>" (what the app always writes);
--   * file_path, file_sha256, source, received_at and inbound_message_id can never be changed afterwards.
-- The server (service role) and the security-definer functions are not affected. The app also refuses any
-- path that is not "<tenant>/<invoice>" before downloading (lib/storage/invoices.ts, ownFilePath).

create function public.invoices_protect_file()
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
    return new;
  end if;
  if new.file_path is distinct from old.file_path
     or new.file_sha256 is distinct from old.file_sha256
     or new.source is distinct from old.source
     or new.received_at is distinct from old.received_at
     or new.inbound_message_id is distinct from old.inbound_message_id then
    raise exception 'an invoice''s stored file and how it arrived cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.invoices_protect_file() from public, anon, authenticated;
create trigger invoices_protect_file before insert or update on public.invoices
  for each row execute function public.invoices_protect_file();
