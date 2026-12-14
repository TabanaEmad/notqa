-- migration 31: one cast.
--
-- reverse_invoice picked the right status label but assigned a text value to a
-- column of type public.invoice_status, so the whole reversal failed at the last
-- statement with 42804. Everything before it — the loyalty 'undo' row, the
-- reversing cash row, the shelf — was already correct.
--
-- Safe to run twice.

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

    -- 1. the points and stamps first, so the cash row can point at them.
    --    award_invoice keys a row as "<customer>:<round(amount)>", so that is
    --    exactly what is looked for.
    v_customer := coalesce(v_invoice.customer_id::text, '');
    v_key := v_customer || ':' || round(coalesce(v_invoice.total, 0))::text;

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
        -- The row's shape is the table's, not a guess: a negative amount is
        -- forbidden, 'earn' demands a positive amount, and 'undo' demands a
        -- reverses_id. The balance is read from points and stamps, so the amount
        -- of a reversal is zero.
        insert into public.loyalty_entries (shop_id, customer_id, kind, points, stamps, amount, note, occurred_at, reverses_id, created_by, dedupe_key, invoice_id)
        values (
            v_row.shop_id,
            v_row.customer_id,
            'undo',
            -coalesce(v_row.points, 0),
            -coalesce(v_row.stamps, 0),
            0,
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

    -- 2. the money
    for v_row in
        select ce.id, ce.loyalty_entry_id from public.cash_entries ce
        where ce.invoice_id = p_invoice
          and ce.shop_id = v_invoice.shop_id
          and ce.reverses_id is null
          and not exists (select 1 from public.cash_entries r where r.reverses_id = ce.id)
    loop
        v_old := v_row.loyalty_entry_id;
        if v_old is not null and (v_map ->> v_old::text) is null then
            raise exception 'حركة الخزينة دي مربوطة بصف ولاء مش موجود أو اترجع قبل كده، فمش هينفع نرجّعها بأمان.'
                using errcode = '22023';
        end if;
        perform public.reverse_cash(
            v_row.id,
            v_note,
            case when v_old is null then null else (v_map ->> v_old::text)::uuid end
        );
        v_cash := v_cash + 1;
    end loop;

    -- 3a. the stock of a counter sale: the moves the invoice wrote
    for v_row in
        select m.item_id, sum(m.qty_delta)::int as delta
        from public.inventory_moves m
        where m.invoice_id = p_invoice and m.shop_id = v_invoice.shop_id
        group by m.item_id
    loop
        if v_row.item_id is not null and coalesce(v_row.delta, 0) <> 0 then
            update public.inventory_items
                set qty = coalesce(qty, 0) - v_row.delta
                where id = v_row.item_id;
            update public.published_products pp
                set stock = it.qty
                from public.inventory_items it
                where it.id = pp.item_id and pp.item_id = v_row.item_id and pp.shop_id = v_invoice.shop_id;
            v_stock := v_stock + abs(v_row.delta);
        end if;
    end loop;

    -- 3b. a store sale: the order's lines, and the shelf follows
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
                    if v_product.item_id is not null then
                        update public.inventory_items set qty = coalesce(qty, 0) + v_qty where id = v_product.item_id;
                        update public.published_products pp set stock = it.qty
                            from public.inventory_items it
                            where it.id = pp.item_id and pp.id = v_product.id;
                    else
                        update public.published_products set stock = coalesce(stock, 0) + v_qty where id = v_product.id;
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

    -- the column is public.invoice_status, not text
    update public.invoices set status = v_status::public.invoice_status, paid = 0 where id = p_invoice;

    return jsonb_build_object('ok', true, 'cash', v_cash, 'loyalty', v_loyalty, 'stock', v_stock, 'status', v_status);
end;
$function$;

revoke all on function public.reverse_invoice(uuid, text) from public;
grant execute on function public.reverse_invoice(uuid, text) to authenticated;
