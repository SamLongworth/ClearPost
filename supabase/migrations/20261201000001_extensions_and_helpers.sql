-- Shared types and helpers.

create type public.membership_role as enum ('admin', 'approver', 'viewer');
create type public.entitlement_status as enum ('active', 'requested', 'suspended');
create type public.connection_status as enum ('connected', 'needs_reauth', 'revoked', 'disconnected');
create type public.doc_type as enum ('invoice', 'credit_note', 'statement', 'other');
create type public.invoice_source as enum ('upload', 'email');
create type public.invoice_status as enum (
  'received', 'extracting', 'needs_review', 'ready', 'flagged',
  'approved', 'posting', 'posted', 'rejected', 'failed'
);
create type public.actor_type as enum ('user', 'system');

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
