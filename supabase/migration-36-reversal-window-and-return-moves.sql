-- migration-36 — إرجاع الفاتورة ميتقيدش بالوقت، والمرتجع يتكتب في تاريخ المخزون.
--
-- عيبين اتأكدوا من بيانات محل الاختبار (الفاتورة 20261214-001 محجوزة، و20261214-004 مرتجعة):
--
-- ١) private.guard_loyalty (trigger loyalty_guard على loyalty_entries) فيه شرط
--    «فات أكتر من ربع ساعة على الحركة». الشرط ده معمول لزرار إلغاء النقاط بتاع
--    الكاشير، لكن reverse_invoice بتكتب صف الـundo بنفسها، فالصف بيعدّي على نفس
--    الـtrigger — وأي فاتورة بعميل كارت أقدم من ربع ساعة إرجاعها بيرمي استثناء
--    والمعاملة كلها بترجع: الفاتورة تفضل مدفوعة والفلوس مش بترجع.
--
-- ٢) reverse_invoice بترجّع المخزون بـupdate على inventory_items مباشرة، من غير
--    ما تكتب حركة عكسية في inventory_moves. يعني تاريخ المخزون مش هيبان فيه
--    المرتجع، وqty في الصنف مش هيساوي مجموع الحركات.
--
-- الحل:
--  • الشرط بيفضل موجود، بس بيتخطّاه مسار الإرجاع بس: reverse_invoice بتحط علم
--    محلي للمعاملة (notqa.invoice_reversal = on) والـtrigger بيحترمه. كده إدخال
--    صف undo من الشاشة (وسياسة loyalty_insert بتسمح لأي عضو في المحل يكتب صف)
--    يفضل مقيد بربع ساعة زي ما هو، والإرجاع من الفاتورة مايتقيدش.
--  • المرتجع بقى حركة مخزون: inventory_moves بـqty_delta موجب وsource = 'return'
--    وinvoice_id الفاتورة. وtrigger inventory_moves_apply هو اللي بيزوّد qty،
--    فالدالة ما بتلمسش inventory_items.qty بنفسها (كان هيبقى خصم مرتين).
--
-- ملاحظة على مسار الأونلاين: place_order (migration-29) بتخصم من inventory_items
-- مباشرة ومش بتكتب حركة مخزون للطلب. فإرجاع طلب بقى بيكتب حركة return من غير
-- حركة sale يقابلها. سبت ده صريح في الكود بدل ما أعدّل place_order في نفس
-- الـmigration — لو عايز الطلبات تكتب حركة sale كمان، ده تغيير لوحده.
--
-- جسم reverse_invoice منقول بالكامل من migration-31 (آخر نسخة نزلت) واتغيّرت فيه
-- خطوة ٣ بس، عشان الفرق يبان بالسطر.
--
-- متنفذش حاجة. الملف في الريبو للمراجعة بس.

-- ============================================================
-- ١) private.guard_loyalty — نفس الفحوص، وشرط الوقت يتخطّاه مسار الإرجاع
-- ============================================================

create or replace function private.guard_loyalty()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_target public.loyalty_entries;
begin
    if new.kind = 'undo' then
        select * into v_target from public.loyalty_entries where id = new.reverses_id;
        if v_target.id is null then
            raise exception 'الحركة الأصلية مش موجودة.' using errcode = 'P0002';
        end if;
        if v_target.kind = 'undo' then
            raise exception 'مينفعش تلغي حركة إلغاء.' using errcode = '22023';
        end if;
        if v_target.shop_id <> new.shop_id or v_target.customer_id <> new.customer_id then
            raise exception 'الإلغاء لازم يكون لنفس العميل ونفس المحل.' using errcode = '22023';
        end if;
        -- الربع ساعة قاعدة زرار الكاشير. مسار إرجاع الفاتورة بيعلم المعاملة
        -- بنفسه، وده العلم الوحيد اللي بيتخطاها.
        if coalesce(current_setting('notqa.invoice_reversal', true), '') <> 'on' then
            if v_target.occurred_at < now() - interval '15 minutes' then
                raise exception 'فات أكتر من ربع ساعة على الحركة.' using errcode = '22023';
            end if;
        end if;
        new.points := -v_target.points;
        new.stamps := -v_target.stamps;
        new.amount := v_target.amount;
    end if;
    return new;
end;
$function$;


-- ============================================================
-- ٢) public.reverse_invoice — نفس الدالة، والمخزون بقى حركة
-- ============================================================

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
    v_reason text;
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

    -- الإرجاع مش زرار إلغاء النقاط: مفيش ربع ساعة هنا. العلم محلي للمعاملة،
    -- فما بيأثرش على أي طلب تاني.
    perform set_config('notqa.invoice_reversal', 'on', true);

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

    -- 3a. the stock of a counter sale: one return move per item.
    --     حركة مخزون عكسية، والـtrigger هو اللي بيزوّد qty. حركات المرتجع
    --     مستثناة من الجمع عشان إرجاع تاني مايعدّش مرتين.
    v_reason := left('مرتجع فاتورة ' || coalesce(v_invoice.number, ''), 200);
    for v_row in
        select m.item_id, sum(m.qty_delta)::int as delta
        from public.inventory_moves m
        where m.invoice_id = p_invoice
          and m.shop_id = v_invoice.shop_id
          and m.source <> 'return'
        group by m.item_id
    loop
        if v_row.item_id is not null and coalesce(v_row.delta, 0) <> 0 then
            insert into public.inventory_moves
                (shop_id, item_id, qty_delta, source, reason, invoice_id, occurred_at, created_by)
            values
                (v_invoice.shop_id, v_row.item_id, -v_row.delta, 'return'::public.move_source,
                 v_reason, p_invoice, now(), auth.uid());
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
        v_reason := left('مرتجع طلب ' || coalesce(v_invoice.number, ''), 200);
        for v_line in select * from jsonb_array_elements(coalesce(v_order.lines, '[]'::jsonb))
        loop
            v_qty := greatest(coalesce((v_line ->> 'qty')::int, 0), 0);
            if v_qty > 0 and (v_line ->> 'product_id') is not null then
                select * into v_product from public.published_products pp
                where pp.id = (v_line ->> 'product_id')::uuid and pp.shop_id = v_invoice.shop_id;
                if v_product.id is not null then
                    if v_product.item_id is not null then
                        insert into public.inventory_moves
                            (shop_id, item_id, qty_delta, source, reason, invoice_id, occurred_at, created_by)
                        values
                            (v_invoice.shop_id, v_product.item_id, v_qty, 'return'::public.move_source,
                             v_reason, p_invoice, now(), auth.uid());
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

    update public.invoices set status = v_status::public.invoice_status, paid = 0 where id = p_invoice;

    perform set_config('notqa.invoice_reversal', '', true);

    return jsonb_build_object('ok', true, 'cash', v_cash, 'loyalty', v_loyalty, 'stock', v_stock, 'status', v_status);
end;
$function$;

revoke all on function public.reverse_invoice(uuid, text) from public;
grant execute on function public.reverse_invoice(uuid, text) to authenticated;
