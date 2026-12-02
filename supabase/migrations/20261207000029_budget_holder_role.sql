-- Department approver portal (phase 2), part 1 of 2: the restricted role.
-- On its own because Postgres cannot use a new enum value in the transaction that adds it (0030 uses it).
-- Until 0030 is applied a budget holder can do nothing: every has_role list names its roles, and the app's
-- role checks are allow-lists (commit b5679f2).
alter type public.membership_role add value if not exists 'budget_holder';
