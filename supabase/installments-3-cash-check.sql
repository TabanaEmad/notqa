-- Instalments, step 3 of 3: let the money box accept the new kind.
--
-- Why this is needed: public.cash_entries has a check constraint named
-- cash_entries_check, and it still lists the old kind names. Adding 'installment'
-- to the enum (step 1) does not change that list, so the very first payment is
-- refused with:
--   23514  new row for relation "cash_entries" violates check constraint
--          "cash_entries_check"
--
-- This replaces that one constraint with the same rule written against the enum
-- itself, so it can never fall behind the enum again. Nothing else on the table
-- changes: no column is added, dropped or retyped, and no row is touched.
--
-- If you would rather see the old definition first, run this and send me the
-- output, and I will match it word for word instead:
--   select pg_get_constraintdef(oid)
--   from pg_constraint
--   where conrelid = 'public.cash_entries'::regclass and conname = 'cash_entries_check';

alter table public.cash_entries drop constraint if exists cash_entries_check;
alter table public.cash_entries
    add constraint cash_entries_check
    check (kind::text = any (enum_range(null::public.cash_kind)::text[]));
