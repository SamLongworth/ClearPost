-- Private bucket for invoice files, stored as <tenant_id>/<invoice_id>.
-- No policies on storage.objects for clients: only server code (service role) reads and writes,
-- and the browser gets short-lived signed URLs minted after a tenant check.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('invoices', 'invoices', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
