-- migration-38 — صنف جديد ومعاه حركته، وتسوية الجرد بحركة مش بتعديل مباشر.
--
-- المشكلة: الأصناف اللي بتتعمل على السيرفر بتتعمل بكمية في inventory_items من
-- غير حركة opening، فـqty مش بيساوي مجموع الحركات من أول يوم. والدفتر المحلي
-- بيعملها صح (addItem بيكتب «رصيد افتتاحي»)، فالسيرفر لازم يعمل نفس الحاجة.
--
-- اللي اتأكدت منه من السيرفر قبل الكتابة:
--   • inventory_items: id, shop_id, name, sku, price, min_qty, qty, created_at,
--     archived_at. مفيش عمود created_by.
--   • inventory_moves: id, shop_id, item_id, qty_delta, unit_cost, source,
--     reason, supplier_doc_id, occurred_at, created_by, created_at, invoice_id.
--     و CHECK (qty_delta <> 0).
--   • public.move_source = opening, purchase, sale, adjust, waste, return.
--   • private.apply_move: trigger AFTER INSERT على inventory_moves، بيزوّد
--     inventory_items.qty بـqty_delta. فهو الكاتب الوحيد للكمية.
--   • الصلاحيات: owner بيكتب أي حركة، والكاشير بيكتب sale بالسالب بس
--     (moves_insert_owner / moves_insert_cashier).
--
-- القاعدة اللي الاتنين بيحترموها: الصنف بيتعمل بـqty = 0 والحركة هي اللي بتحط
-- الكمية. كده qty = مجموع الحركات من أول لحظة، ومفيش رقم بيدخل من باب تاني.
--
-- متنفذش حاجة. للمراجعة بس.

-- ============================================================
-- ١) create_item — الصنف وحركة افتتاحه في نفس المعاملة
-- ============================================================

create or replace function public.create_item(
    p_shop uuid,
    p_name text,
    p_price numeric,
    p_qty integer default 0,
    p_sku text default null,
    p_min_qty integer default 0,
    p_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_uid uuid := (select auth.uid());
    v_id uuid;
    v_name text := trim(coalesce(p_name, ''));
    v_qty integer := coalesce(p_qty, 0);
begin
    if v_uid is null then
        raise exception 'لازم تسجل دخول الأول.' using errcode = '42501';
    end if;
    if not private.is_member(p_shop) then
        raise exception 'المحل ده مش بتاعك.' using errcode = '42501';
    end if;
    if not private.has_role(p_shop, array['owner']::public.shop_role[]) then
        raise exception 'إضافة صنف من صلاحية صاحب المحل.' using errcode = '42501';
    end if;
    if length(v_name) < 2 then
        raise exception 'اكتب اسم الصنف.' using errcode = '22023';
    end if;
    if p_price is null or p_price < 0 then
        raise exception 'سعر الصنف مش بالسالب.' using errcode = '22023';
    end if;
    if v_qty < 0 then
        raise exception 'كمية البداية مش بالسالب.' using errcode = '22023';
    end if;

    -- إعادة المحاولة بنفس الـid ترجّع نفس الصنف بدل ما تعمل واحد تاني
    if p_id is not null then
        select i.id into v_id from public.inventory_items i where i.id = p_id;
        if v_id is not null then
            return v_id;
        end if;
    end if;

    -- الكمية بتدخل صفر، والحركة تحت هي اللي بتحطها
    begin
        insert into public.inventory_items (id, shop_id, name, sku, price, min_qty, qty)
        values (
            coalesce(p_id, gen_random_uuid()),
            p_shop,
            v_name,
            nullif(trim(coalesce(p_sku, '')), ''),
            p_price,
            greatest(coalesce(p_min_qty, 0), 0),
            0
        )
        returning id into v_id;
    exception when unique_violation then
        select i.id into v_id from public.inventory_items i where i.id = p_id;
        if v_id is null then
            raise;
        end if;
        return v_id;
    end;

    if v_qty > 0 then
        insert into public.inventory_moves
            (shop_id, item_id, qty_delta, source, reason, occurred_at, created_by)
        values
            (p_shop, v_id, v_qty, 'opening'::public.move_source, 'رصيد افتتاحي', now(), v_uid);
    end if;

    return v_id;
end;
$function$;

revoke all on function public.create_item(uuid, text, numeric, integer, text, integer, uuid) from public;
grant execute on function public.create_item(uuid, text, numeric, integer, text, integer, uuid) to authenticated;


-- ============================================================
-- ٢) adjust_item — تسوية الجرد بحركة فرق
-- ============================================================

create or replace function public.adjust_item(
    p_item uuid,
    p_new_qty integer,
    p_reason text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_uid uuid := (select auth.uid());
    v_item public.inventory_items;
    v_before integer;
    v_delta integer;
    v_reason text;
begin
    if v_uid is null then
        raise exception 'لازم تسجل دخول الأول.' using errcode = '42501';
    end if;

    select * into v_item from public.inventory_items i where i.id = p_item;
    if v_item.id is null then
        raise exception 'الصنف ده مش موجود.' using errcode = 'P0002';
    end if;
    if not private.is_member(v_item.shop_id) then
        raise exception 'المحل ده مش بتاعك.' using errcode = '42501';
    end if;
    if not private.has_role(v_item.shop_id, array['owner']::public.shop_role[]) then
        raise exception 'تسوية المخزون من صلاحية صاحب المحل.' using errcode = '42501';
    end if;
    if p_new_qty is null or p_new_qty < 0 then
        raise exception 'الكمية مش بالسالب.' using errcode = '22023';
    end if;

    v_before := coalesce(v_item.qty, 0);
    v_delta := p_new_qty - v_before;

    -- نفس الرقم يعني مفيش حركة. وإعادة المحاولة بعد نجاح أول مرة بتوصل هنا،
    -- فالتسوية مش بتتكتب مرتين.
    if v_delta = 0 then
        return jsonb_build_object('item_id', p_item, 'before', v_before, 'after', v_before, 'delta', 0);
    end if;

    v_reason := coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'تسوية جرد');

    insert into public.inventory_moves
        (shop_id, item_id, qty_delta, source, reason, occurred_at, created_by)
    values
        (v_item.shop_id, p_item, v_delta, 'adjust'::public.move_source, left(v_reason, 200), now(), v_uid);

    return jsonb_build_object(
        'item_id', p_item,
        'before', v_before,
        'after', v_before + v_delta,
        'delta', v_delta
    );
end;
$function$;

revoke all on function public.adjust_item(uuid, integer, text) from public;
grant execute on function public.adjust_item(uuid, integer, text) to authenticated;
