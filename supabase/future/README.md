# Parked, not applied

Nothing in this folder is a migration. These are drafts kept for a later decision,
named `.sql.txt` so no runner picks them up.

- `57-message-log-owner-read-is-shop-owner.sql.txt` — the same narrowing of
  `message_log` reading, written against `public.is_shop_owner` (the function the
  repository defines and grants). The version that ran on the project used
  `private.has_role`, which exists on the project with a grant to `authenticated`
  but is not defined in this repository. Switching the policy to the repository's
  own function is a separate, later change; until then the live policy and
  `supabase/migration-57-message-log-owner-read.sql` stay as they are.
