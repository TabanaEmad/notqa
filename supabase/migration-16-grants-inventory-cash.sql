-- migration 16: the two tables the app cannot write, and the till nobody but the
-- owner may read.
--
-- Approved rule (the shop's own matrix): the owner writes the stock; the cashier
-- reads it and never sees a cost; the till is the owner's to read, and nobody
-- writes a cash row directly — the money moves inside a function or not at all.
--
-- Safe to run twice. Nothing here changes a row, a column or a function body; it
-- only changes who is allowed to do what.

-- ---------- 1) the functions that write the till keep working ----------
--
-- Revoking INSERT from the client is only safe if the sale and the instalment
-- payment write the till as the function's owner, not as the caller. pay_installment
-- is already security definer in its own file; create_invoice is not in this repo,
-- so it is set here by name rather than assumed. Altering a function that is
-- already security definer is a no-op.
do $$
declare
    r record;
begin
    for r in
        select p.oid::regprocedure as sig
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and p.proname in ('create_invoice', 'pay_installment')
    loop
        execute format('alter function %s security definer', r.sig);
    end loop;
end $$;

-- ---------- 2) the till ----------
--
-- The client loses INSERT: a cash row is written by a function or not at all.
-- (No UPDATE and no DELETE exist for clients, and they are not being added.)
revoke insert on public.cash_entries from authenticated;
revoke insert on public.cash_entries from anon;

-- Reading the till is the owner's. Any wider select policy is dropped by name
-- discovery rather than by guessing what it was called.
do $$
declare
    r record;
begin
    for r in
        select policyname from pg_policies
        where schemaname = 'public' and tablename = 'cash_entries' and cmd = 'SELECT'
    loop
        execute format('drop policy %I on public.cash_entries', r.policyname);
    end loop;
end $$;

drop policy if exists cash_entries_owner_read on public.cash_entries;
create policy cash_entries_owner_read on public.cash_entries
    for select to authenticated
    using (public.is_shop_owner(shop_id));

-- ---------- 3) the stock ----------
--
-- The owner adds and edits an item; the cashier reads. There is no cost column on
-- this table today (the phone keeps the buying price), so nothing here has to hide
-- it — but if it is ever added, it belongs in an owner-only function, not in this
-- table's select.
do $$
declare
    r record;
begin
    for r in
        select policyname from pg_policies
        where schemaname = 'public' and tablename = 'inventory_items' and cmd in ('INSERT', 'UPDATE')
    loop
        execute format('drop policy %I on public.inventory_items', r.policyname);
    end loop;
end $$;

grant insert, update on public.inventory_items to authenticated;

drop policy if exists inventory_items_insert_owner on public.inventory_items;
drop policy if exists inventory_items_update_owner on public.inventory_items;

create policy inventory_items_insert_owner on public.inventory_items
    for insert to authenticated
    with check (public.is_shop_owner(shop_id));

create policy inventory_items_update_owner on public.inventory_items
    for update to authenticated
    using (public.is_shop_owner(shop_id))
    with check (public.is_shop_owner(shop_id));

-- Reading stays as it is: a member of the shop reads the shop's items, which is
-- what the cashier needs to answer «فيه كام؟».
