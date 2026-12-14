-- migration 25, part one of the stock work: where the money came from, and how a
-- wrong sale is corrected.
--
-- The rest of migration 25 (place_order deducting from the shelf, shop_products
-- hiding an unlinked or empty product) waits for the deployed function bodies: a
-- rewrite of code nobody in the repo can read is how attach_delivery broke.
--
-- This file is safe on its own and safe to run twice.

-- ---------- the source of the money ----------
-- Until now the only thing telling an online sale from a counter sale was a
-- sentence in `note`. A report cannot be built on a sentence.
alter table public.cash_entries add column if not exists channel text;

update public.cash_entries ce
set channel = case
    when exists (select 1 from public.orders o where o.invoice_id = ce.invoice_id and o.shop_id = ce.shop_id) then 'store'
    else 'till'
end
where ce.channel is null;

alter table public.cash_entries alter column channel set default 'till';
alter table public.cash_entries alter column channel set not null;

do $$
begin
    if not exists (
        select 1 from pg_constraint
        where conname = 'cash_entries_channel' and conrelid = 'public.cash_entries'::regclass
    ) then
        alter table public.cash_entries
            add constraint cash_entries_channel check (channel in ('till', 'store'));
    end if;
end $$;

-- A row written by the online path is tagged as it lands, from the order that
-- owns its invoice — the writer does not have to remember to say so.
create or replace function public.cash_channel_tag()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
    if new.channel is null or new.channel = 'till' then
        if new.invoice_id is not null and exists (
            select 1 from public.orders o
            where o.invoice_id = new.invoice_id and o.shop_id = new.shop_id
        ) then
            new.channel := 'store';
        end if;
    end if;
    return new;
end;
$function$;

drop trigger if exists cash_channel_tag on public.cash_entries;
create trigger cash_channel_tag before insert on public.cash_entries
for each row execute function public.cash_channel_tag();

-- ---------- correcting a sale ----------
-- Nothing is deleted and nothing is edited: the correction is the opposite
-- movement, pointed at the row it corrects. The owner does it, the cashier does
-- not, and every reversal carries the reason it was made.
create or replace function public.reverse_cash(p_entry uuid, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_entry public.cash_entries;
    v_note text := trim(coalesce(p_note, ''));
    v_id uuid;
begin
    select * into v_entry from public.cash_entries ce where ce.id = p_entry;
    if v_entry.id is null then
        raise exception 'الحركة دي مش موجودة.' using errcode = '22023';
    end if;
    if not public.is_shop_owner(v_entry.shop_id) then
        raise exception 'إرجاع الحركات من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;
    if v_entry.reverses_id is not null then
        raise exception 'الحركة دي مرتجع، مش ينفع تترجع تاني.' using errcode = '22023';
    end if;
    if exists (select 1 from public.cash_entries ce where ce.reverses_id = p_entry) then
        raise exception 'الحركة دي اترجعت قبل كده.' using errcode = '22023';
    end if;
    if v_note = '' then
        raise exception 'اكتب سبب الإرجاع.' using errcode = '22023';
    end if;

    insert into public.cash_entries (shop_id, kind, amount, note, occurred_at, invoice_id, place, channel, reverses_id, created_by)
    values (
        v_entry.shop_id,
        'adjust',
        -v_entry.amount,
        left('مرتجع: ' || v_note, 200),
        now(),
        v_entry.invoice_id,
        v_entry.place,
        v_entry.channel,
        v_entry.id,
        auth.uid()
    )
    returning id into v_id;
    return v_id;
end;
$function$;

revoke all on function public.reverse_cash(uuid, text) from public;
grant execute on function public.reverse_cash(uuid, text) to authenticated;

-- The whole invoice in one go: every sale row of it that has not been reversed
-- yet. Returns how many rows were reversed.
create or replace function public.reverse_invoice_cash(p_invoice uuid, p_note text)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_shop uuid;
    v_entry uuid;
    v_count integer := 0;
begin
    select i.shop_id into v_shop from public.invoices i where i.id = p_invoice;
    if v_shop is null then
        raise exception 'الفاتورة دي مش موجودة.' using errcode = '22023';
    end if;
    if not public.is_shop_owner(v_shop) then
        raise exception 'إرجاع الفواتير من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;
    if trim(coalesce(p_note, '')) = '' then
        raise exception 'اكتب سبب الإرجاع.' using errcode = '22023';
    end if;

    for v_entry in
        select ce.id from public.cash_entries ce
        where ce.invoice_id = p_invoice
          and ce.shop_id = v_shop
          and ce.reverses_id is null
          and not exists (select 1 from public.cash_entries r where r.reverses_id = ce.id)
    loop
        perform public.reverse_cash(v_entry, p_note);
        v_count := v_count + 1;
    end loop;

    if v_count = 0 then
        raise exception 'مفيش حركة على الفاتورة دي تترجع.' using errcode = '22023';
    end if;
    return v_count;
end;
$function$;

revoke all on function public.reverse_invoice_cash(uuid, text) from public;
grant execute on function public.reverse_invoice_cash(uuid, text) to authenticated;
