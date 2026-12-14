-- migration-35 — the missing grants on shifts and shift_handovers.
--
-- Found by reading the deployed server with a real shop account after
-- migration-34 went in:
--
--   GET /rest/v1/shifts?select=id,shop_id,...&shop_id=eq.<shop>
--   403  {"code":"42501","message":"permission denied for table shifts",
--         "hint":"Grant the required privileges to the current role with:
--                 GRANT SELECT ON public.shifts TO authenticated;"}
--
-- Why the functions work and the table does not: open_shift, close_shift and
-- drawer_balance are security definer, so they run as their owner and never ask
-- the caller's role for a table privilege. A screen that lists shifts reads the
-- table directly, and that is the path with no grant — the row level security
-- policies from migration-34 are there, but they never get a chance to run,
-- because the privilege is checked first.
--
-- Reading only for the shop's own account: the policies in migration-34 already
-- decide which rows it sees (private.is_member). Writing stays with the two
-- functions, so authenticated gets no insert or update on shifts.
--
-- shift_handovers also takes an insert, because its policy lets the account that
-- is handing the drawer over write its own row (from_user = auth.uid()).

grant select on public.shifts to authenticated;
grant select, insert on public.shift_handovers to authenticated;

-- The setup and the admin tooling run as service_role, which bypasses row level
-- security but still needs the table privilege.
grant select, insert, update, delete on public.shifts to service_role;
grant select, insert, update, delete on public.shift_handovers to service_role;
