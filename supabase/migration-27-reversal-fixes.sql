-- migration 27: three corrections so a reversal actually reverses.
--
-- 1. private.guard_cash() refuses a reversing cash row when the row it corrects
--    carries a loyalty_entry_id, unless the new row points at the loyalty row that
--    reverses it. So the loyalty side has to be written first, and its new id
--    carried into the cash row. reverse_cash gains that parameter.
-- 2. loyalty_entries.invoice_id is still empty on every row, because create_invoice
--    does not write it. Until it does, the reversal finds the rows the way they
--    were keyed: dedupe_key = "customer:total".
-- 3. A counter sale has no order, so the stock it took cannot be read from order
--    lines. It is read from the inventory move the cash row points at
--    (cash_entries.stock_move_id -> inventory_moves.qty_delta).
--
-- Safe to run twice.

-- ---------- the cash row carries the loyalty row it reverses ----------
-- The two-argument version is dropped rather than left beside the new one: with a
-- defaulted third argument a two-argument call would be ambiguous.
drop function if exists public.reverse_cash(uuid, text);

create or replace function public.reverse_cash(p_entry uuid, p_note text, p_loyalty uuid default null)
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

    insert into public.cash_entries (shop_id, kind, amount, note, occurred_at, invoice_id, place, channel, reverses_id, loyalty_entry_id, created_by)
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
        p_loyalty,
        auth.uid()
    )
    returning id into v_id;
    return v_id;
end;
$function$;

revoke all on function public.reverse_cash(uuid, text, uuid) from public;
grant execute on function public.reverse_cash(uuid, text, uuid) to authenticated;

-- ---------- the whole invoice ----------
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
    v_customer text;
    v_key text;
    v_new_loyalty uuid;
    v_map jsonb := '{}'::jsonb;
    v_old uuid;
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

    -- 1. the points and stamps first, so the cash row can point at them
    v_customer := coalesce(v_invoice.customer_id::text, '');
    v_key := v_customer || ':' || to_char(coalesce(v_invoice.total, 0), 'FM999999999.99');

    for v_row in
        select le.* from public.loyalty_entries le
        where le.shop_id = v_invoice.shop_id
          and le.reverses_id is null
          and not exists (select 1 from public.loyalty_entries r where r.reverses_id = le.id)
          and (
                le.invoice_id = p_invoice
                or (v_customer <> '' and le.customer_id::text = v_customer and le.dedupe_key = v_key)
              )
    loop
        insert into public.loyalty_entries (shop_id, customer_id, kind, points, stamps, amount, note, occurred_at, reverses_id, created_by, dedupe_key, invoice_id)
        values (
            v_row.shop_id,
            v_row.customer_id,
            v_row.kind,
            -coalesce(v_row.points, 0),
            -coalesce(v_row.stamps, 0),
            -coalesce(v_row.amount, 0),
            left('مرتجع: ' || v_note, 200),
            now(),
            v_row.id,
            auth.uid(),
            'reverse:' || v_row.id::text,
            p_invoice
        )
        returning id into v_new_loyalty;
        v_map := v_map || jsonb_build_object(v_row.id::text, v_new_loyalty::text);
        v_loyalty := v_loyalty + 1;
    end loop;

    -- 2. the money, each row pointing at the loyalty row it reverses
    for v_row in
        select ce.id, ce.loyalty_entry_id, ce.stock_move_id from public.cash_entries ce
        where ce.invoice_id = p_invoice
          and ce.shop_id = v_invoice.shop_id
          and ce.reverses_id is null
          and not exists (select 1 from public.cash_entries r where r.reverses_id = ce.id)
    loop
        v_old := v_row.loyalty_entry_id;
        perform public.reverse_cash(
            v_row.id,
            v_note,
            case when v_old is null then null else (v_map ->> v_old::text)::uuid end
        );
        v_cash := v_cash + 1;

        -- 3a. a counter sale has no order; its stock is on the move it points at
        if v_row.stock_move_id is not null then
            select coalesce(sum(-m.qty_delta), 0)::int, (array_agg(m.item_id))[1]
            into v_qty, v_old
            from public.inventory_moves m
            where m.id = v_row.stock_move_id;

            if v_old is not null and v_qty <> 0 then
                update public.inventory_items set qty = coalesce(qty, 0) + v_qty where id = v_old;
                update public.published_products set stock = coalesce(stock, 0) + v_qty where item_id = v_old and shop_id = v_invoice.shop_id;
                v_stock := v_stock + v_qty;
            end if;
        end if;
    end loop;

    -- 3b. a store sale has an order, and the order has the lines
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
                    update public.published_products set stock = coalesce(stock, 0) + v_qty where id = v_product.id;
                    if v_product.item_id is not null then
                        update public.inventory_items set qty = coalesce(qty, 0) + v_qty where id = v_product.item_id and shop_id = v_invoice.shop_id;
                    end if;
                    v_stock := v_stock + v_qty;
                end if;
            end if;
        end loop;
    end if;

    -- 4. the invoice itself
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
    if v_status is null and v_status_type in ('text', 'varchar', 'bpchar') then
        v_status := 'void';
    end if;
    if v_status is null then
        raise exception 'مفيش حالة «ملغية» في الفواتير. لازم تتضاف قبل الإرجاع.' using errcode = '22023';
    end if;

    update public.invoices set status = v_status, paid = 0 where id = p_invoice;

    return jsonb_build_object('ok', true, 'cash', v_cash, 'loyalty', v_loyalty, 'stock', v_stock, 'status', v_status);
end;
$function$;

revoke all on function public.reverse_invoice(uuid, text) from public;
grant execute on function public.reverse_invoice(uuid, text) to authenticated;
