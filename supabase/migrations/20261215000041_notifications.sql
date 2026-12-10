-- Stage D: notification emails, delivered by Postmark (docs/notifications.md).
--
--  1. email_outbox gains the new templates (assigned to you, posting failed, the daily digest, Xero needs
--     reconnecting, bank details changed in Xero), a "suppressed" state for reserved test addresses that are
--     never sent to, a per-tenant dedupe key (one email per event and recipient, however often a job runs), the
--     provider's message id, and a delivery attempt count. It stays server only.
--  2. notification_preferences: each staff member turns the optional emails on or off for themselves. No row
--     means on. Department-approval emails (requests, cancellations, decisions) and invitations are not optional.

-- ---------------------------------------------------------------- 1. the outbox
alter table public.email_outbox drop constraint email_outbox_template_check;
alter table public.email_outbox add constraint email_outbox_template_check check (template in (
  'approval_requested', 'approval_decided', 'approval_cancelled', 'budget_holder_invitation',
  'invoice_assigned', 'posting_failed', 'approval_digest', 'xero_reconnect', 'xero_bank_change'
));
alter table public.email_outbox drop constraint email_outbox_state_check;
alter table public.email_outbox add constraint email_outbox_state_check check (state in ('outbox', 'queued', 'sent', 'failed', 'suppressed'));
alter table public.email_outbox
  add column dedupe_key          text check (dedupe_key is null or length(dedupe_key) <= 200),
  add column provider_message_id text check (provider_message_id is null or length(provider_message_id) <= 100),
  add column attempts            smallint not null default 0;
create unique index email_outbox_dedupe_idx on public.email_outbox (tenant_id, dedupe_key) where dedupe_key is not null;
create index email_outbox_failed_idx on public.email_outbox (tenant_id, created_at desc) where state = 'failed';

-- ---------------------------------------------------------------- 2. preferences
create table public.notification_preferences (
  user_id    uuid not null references auth.users (id) on delete cascade,
  tenant_id  uuid not null references public.tenants (id) on delete cascade,
  kind       text not null check (kind in ('invoice_assigned', 'posting_failed', 'approval_digest', 'xero_reconnect', 'xero_bank_change')),
  enabled    boolean not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, tenant_id, kind)
);
alter table public.notification_preferences enable row level security;

-- A staff member reads and writes only their own preferences, in an organisation they belong to.
create policy notification_preferences_own on public.notification_preferences
  for all to authenticated
  using (user_id = (select auth.uid()) and public.is_staff(tenant_id))
  with check (user_id = (select auth.uid()) and public.is_staff(tenant_id));
create policy notification_preferences_requires_mfa on public.notification_preferences
  as restrictive for all to authenticated
  using (public.is_aal2()) with check (public.is_aal2());

revoke all on public.notification_preferences from anon, authenticated;
grant select, insert on public.notification_preferences to authenticated;
grant update (enabled, updated_at) on public.notification_preferences to authenticated;
