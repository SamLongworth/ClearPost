-- Module entitlements (plan approved 2026-12-10): an entitlement can be active, suspended or ended. Postgres needs
-- a new enum value committed before anything uses it, so this is its own migration. 'requested' stays in the type
-- but is refused by a check in 0047 (nothing uses it).
alter type public.entitlement_status add value if not exists 'ended';
