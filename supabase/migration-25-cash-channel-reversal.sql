-- migration 25: where the money came from, and how a wrong sale is undone.
--
-- A correction is the opposite movement, never a delete and never an edit — but it
-- has to undo the whole sale, not just the cash: the money, the invoice, the
-- points and stamps it handed out, and the stock it took. All of it in one
-- function, so it either happens or it does not.
--
-- The stock half of this file restores whatever the sale took. The rewrite of
-- place_order and shop_products (the shelf becomes the single source of truth)
-- waits for their deployed bodies: rewriting code nobody in the repo can read is
-- how attach_delivery broke.
--
-- Safe to run twice.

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

-- ---------- loyalty belongs to an invoice ----------
-- Without this column a point row cannot say which sale produced it, so a
-- reversal cannot find what to give back. Rows written before it stay unlinked.
alter table public.loyalty_entries add column if not exists invoice_id uuid;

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

-- The whole invoice in one go: the cash, the invoice itself, the points and stamps
-- it handed out, and the stock it took. One function, so it is one transaction.
create or replace function public.reverse_invoice(p_invoice uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_invoice public.invoices;
    v_order public.orders;
    v_note text := trim(coalesce(p_note, ''));
    v_cash integer := 0;
    v_loyalty integer := 0;
    v_stock integer := 0;
    v_row record;
    v_line jsonb;
    v_qty integer;
    v_product public.published_products;
    v_status text;
    v_status_type text;
begin
    select * into v_invoice from public.invoices i where i.id = p_invoice;
    if v_invoice.id is null then
        raise exception 'الفاتورة دي مش موجودة.' using errcode = '22023';
    end if;
    if not public.is_shop_owner(v_invoice.shop_id) then
        raise exception 'إرجاع الفواتير من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;
    if v_note = '' then
        raise exception 'اكتب سبب الإرجاع.' using errcode = '22023';
    end if;
    if v_invoice.status::text in ('void', 'reversed', 'cancelled', 'canceled') then
        raise exception 'الفاتورة دي مرتجعة أصلاً.' using errcode = '22023';
    end if;

    -- 1. the money
    for v_row in
        select ce.id from public.cash_entries ce
        where ce.invoice_id = p_invoice
          and ce.shop_id = v_invoice.shop_id
          and ce.reverses_id is null
          and not exists (select 1 from public.cash_entries r where r.reverses_id = ce.id)
    loop
        perform public.reverse_cash(v_row.id, v_note);
        v_cash := v_cash + 1;
    end loop;

    -- 2. the points and stamps this invoice handed out
    for v_row in
        select le.* from public.loyalty_entries le
        where le.invoice_id = p_invoice
          and le.shop_id = v_invoice.shop_id
          and le.reverses_id is null
          and not exists (select 1 from public.loyalty_entries r where r.reverses_id = le.id)
    loop
        insert into public.loyalty_entries (shop_id, customer_id, kind, points, stamps, note, occurred_at, reverses_id, created_by, dedupe_key, invoice_id)
        values (
            v_row.shop_id,
            v_row.customer_id,
            v_row.kind,
            -coalesce(v_row.points, 0),
            -coalesce(v_row.stamps, 0),
            left('مرتجع: ' || v_note, 200),
            now(),
            v_row.id,
            auth.uid(),
            'reverse:' || v_row.id::text,
            p_invoice
        );
        v_loyalty := v_loyalty + 1;
    end loop;

    -- 3. the stock the sale took. The shelf item is the number that will survive
    --    the rewrite; the product counter is still what the store reads today, so
    --    both are put back.
    select * into v_order from public.orders o
    where o.invoice_id = p_invoice and o.shop_id = v_invoice.shop_id
    limit 1;

    if v_order.id is not null then
        for v_line in select * from jsonb_array_elements(coalesce(v_order.lines, '[]'::jsonb))
        loop
            v_qty := greatest(coalesce((v_line ->> 'qty')::int, 0), 0);
            if v_qty > 0 and (v_line ->> 'product_id') is not null then
                select * into v_product from public.published_products pp
                where pp.id = (v_line ->> 'product_id')::uuid and pp.shop_id = v_invoice.shop_id;
                if v_product.id is not null then
                    update public.published_products
                        set stock = coalesce(stock, 0) + v_qty
                        where id = v_product.id;
                    if v_product.item_id is not null then
                        update public.inventory_items
                            set qty = coalesce(qty, 0) + v_qty
                            where id = v_product.item_id and shop_id = v_invoice.shop_id;
                    end if;
                    v_stock := v_stock + v_qty;
                end if;
            end if;
        end loop;
    end if;

    -- 4. the invoice itself. The status value has to exist in whatever the column
    --    really is: an enum that may not carry "void", or plain text.
    select c.udt_name into v_status_type
    from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'invoices' and c.column_name = 'status';

    if v_status_type is not null then
        select e.enumlabel into v_status
        from pg_enum e join pg_type t on t.oid = e.enumtypid
        where t.typname = v_status_type
          and e.enumlabel in ('void', 'reversed', 'cancelled', 'canceled')
        order by case e.enumlabel when 'void' then 1 when 'reversed' then 2 when 'cancelled' then 3 else 4 end
        limit 1;
    end if;
    if v_status is null then
        if v_status_type in ('text', 'varchar', 'bpchar') then
            v_status := 'void';
        end if;
    end if;
    if v_status is null then
        raise exception 'مفيش حالة «ملغية» في الفواتير. لازم تتضاف قبل الإرجاع.' using errcode = '22023';
    end if;

    update public.invoices
        set status = v_status, paid = 0
        where id = p_invoice;

    return jsonb_build_object(
        'ok', true,
        'cash', v_cash,
        'loyalty', v_loyalty,
        'stock', v_stock,
        'status', v_status
    );
end;
$function$;

revoke all on function public.reverse_invoice(uuid, text) from public;
grant execute on function public.reverse_invoice(uuid, text) to authenticated;
