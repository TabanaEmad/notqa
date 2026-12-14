-- migration-46: attach_delivery rate-limit aligned with place_order
-- The old guard blocked the 6th order per customer per hour (v_recent > 5),
-- while place_order allows 20 per hour per card. A customer's 6th order in an
-- hour passed place_order and was then rejected by attach_delivery, leaving a
-- half-made order: no public_token, no delivery/pay fields, no order_events.
-- Change: one line, the guard threshold 5 -> 20. Nothing else touched.

CREATE OR REPLACE FUNCTION public.attach_delivery(p_order uuid, p_shop uuid, p_code text, p_fulfillment text DEFAULT 'pickup'::text, p_address jsonb DEFAULT NULL::jsonb, p_zone uuid DEFAULT NULL::uuid, p_pay_method text DEFAULT 'cod'::text, p_pay_ref text DEFAULT NULL::text, p_pay_proof text DEFAULT NULL::text, p_slot_date date DEFAULT NULL::date, p_slot_window text DEFAULT NULL::text, p_points integer DEFAULT 0)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_order public.orders;
    v_customer public.customers;
    v_shop public.shops;
    v_products numeric;
    v_fee numeric := 0;
    v_zone public.delivery_zones;
    v_balance int;
    v_points int := 0;
    v_discount numeric := 0;
    v_total numeric;
    v_token text;
    v_recent int;
    -- جديد
    v_redeem public.loyalty_entries;
    v_actor uuid;
begin
    select * into v_order from public.orders where id = p_order and shop_id = p_shop for update;
    if v_order.id is null then
        raise exception 'الطلب مش موجود.' using errcode = '22023';
    end if;
    if v_order.status <> 'pending' then
        raise exception 'الطلب اتأكد خلاص، مينفعش يتعدل.' using errcode = '22023';
    end if;
    if v_order.created_at < now() - interval '30 minutes' then
        raise exception 'الطلب قديم، مينفعش يتعدل.' using errcode = '22023';
    end if;

    select * into v_customer from public.customers
    where id = v_order.customer_id and shop_id = p_shop
      and upper(trim(code)) = upper(trim(p_code))
    limit 1;
    if v_customer.id is null then
        raise exception 'الطلب ده مش بتاع الكود ده.' using errcode = '42501';
    end if;
    if v_customer.archived_at is not null then
        raise exception 'العميل ده متوقف.' using errcode = '42501';
    end if;

    select count(*) into v_recent from public.orders
    where shop_id = p_shop and customer_id = v_customer.id and created_at > now() - interval '1 hour';
    if v_recent > 20 then
        raise exception 'طلبات كتير في وقت قصير. جرّب بعد شوية.' using errcode = '22023';
    end if;

    if p_fulfillment not in ('pickup', 'delivery') then
        raise exception 'طريقة الاستلام مش معروفة.' using errcode = '22023';
    end if;
    if p_pay_method not in ('cod', 'instapay', 'wallet') then
        raise exception 'طريقة الدفع مش معروفة.' using errcode = '22023';
    end if;
    if p_fulfillment = 'delivery' and (p_address is null or coalesce(trim(p_address->>'area'), '') = '') then
        raise exception 'التوصيل محتاج عنوان.' using errcode = '22023';
    end if;

    select coalesce(sum((l->>'unit_price')::numeric * greatest(1, (l->>'qty')::int)), 0)
      into v_products
    from jsonb_array_elements(v_order.lines) l;

    if p_fulfillment = 'delivery' then
        select * into v_shop from public.shops where id = p_shop;
        if v_products < coalesce(v_shop.delivery_min_order, 0) then
            raise exception 'أقل من الحد الأدنى للتوصيل.' using errcode = '22023';
        end if;
        if p_zone is not null then
            select * into v_zone from public.delivery_zones z where z.id = p_zone and z.shop_id = p_shop and z.active;
            if v_zone.id is null then
                raise exception 'منطقة التوصيل مش متاحة.' using errcode = '22023';
            end if;
            v_fee := v_zone.fee;
        else
            v_fee := coalesce(v_shop.delivery_default_fee, 0);
        end if;
        if coalesce(v_shop.delivery_free_above, 0) > 0 and v_products >= v_shop.delivery_free_above then
            v_fee := 0;
        end if;
    end if;

    -- جديد: القفل على صف العميل قبل قراءة الرصيد. طلبين في نفس اللحظة لنفس
    -- الكارت بيقفوا ورا بعض: التاني بيقرا الرصيد بعد ما الأول خصم.
    perform 1 from public.customers c where c.id = v_customer.id for update;

    -- جديد: لو الطلب ده خصم نقاطه قبل كده، الأرقام المخزّنة على الطلب هي
    -- المرجع. إعادة النداء (نت قطع، العميل جرّب تاني) مش استبدال جديد.
    select * into v_redeem from public.loyalty_entries le
    where le.order_id = v_order.id and le.kind = 'redeem'
    order by le.occurred_at
    limit 1;

    if v_redeem.id is not null then
        v_points := coalesce(v_order.points_used, 0);
        v_discount := coalesce(v_order.points_discount, 0);
    else
        v_balance := private.points_of(v_customer.id);
        v_points := greatest(0, least(coalesce(p_points, 0), v_balance));
        if v_points > 0 then
            select * into v_shop from public.shops where id = p_shop;
            v_discount := round((v_points * coalesce(v_shop.point_value_egp, 0)) * 100) / 100;
            v_discount := least(v_discount, round(v_products * coalesce(v_shop.points_max_pct, 50) / 100 * 100) / 100, v_products);
        end if;
    end if;

    v_total := round((v_products - v_discount + v_fee) * 100) / 100;
    v_token := coalesce(v_order.public_token, upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)));

    update public.orders set
        fulfillment = p_fulfillment,
        address = p_address,
        zone_id = p_zone,
        delivery_fee = v_fee,
        slot_date = p_slot_date,
        slot_window = p_slot_window,
        pay_method = p_pay_method,
        pay_status = case when p_pay_method <> 'cod' and coalesce(trim(p_pay_ref), '') <> '' then 'claimed' else 'unpaid' end,
        pay_ref = nullif(trim(p_pay_ref), ''),
        pay_proof_path = p_pay_proof,
        points_used = v_points,
        points_discount = v_discount,
        total = v_total,
        cod_amount = case when p_pay_method = 'cod' then v_total else 0 end,
        public_token = v_token,
        updated_at = now()
    where id = v_order.id;

    -- جديد: صف الاستبدال. الطلب موجود أصلًا، والاتنين في نفس المعاملة: إما
    -- الخصم والاستبدال يتحفظوا مع بعض، أو مايتحفظش حاجة.
    if v_points > 0 and v_redeem.id is null then
        select coalesce(auth.uid(), (select m.user_id from public.shop_members m
                                      where m.shop_id = p_shop and m.role = 'owner' and m.active
                                      order by m.created_at limit 1))
          into v_actor;
        -- جديد: العميل بيدخل من غير تسجيل دخول، فلو المحل ملهوش صاحب حيّ مفيش
        -- مين يتكتب في created_by (العمود NOT NULL ومفتاحه auth.users).
        -- الرسالة عربية بدل خطأ SQL خام.
        if v_actor is null then
            raise exception 'المحل ده مش ليه صاحب مسجل، مينفعش تتسجل نقاط.' using errcode = '42501';
        end if;
        insert into public.loyalty_entries
            (shop_id, customer_id, kind, points, stamps, note, occurred_at, created_by, dedupe_key, order_id)
        values
            (p_shop, v_customer.id, 'redeem', -v_points, 0, 'خصم نقاط على طلب أونلاين', now(), v_actor,
             'order:' || v_order.id::text, v_order.id);
    end if;

    insert into public.order_events (shop_id, order_id, status, note)
    values (p_shop, v_order.id, 'pending',
            case p_fulfillment when 'delivery' then 'حجز بتوصيل' else 'حجز للاستلام' end);

    return v_token;
end $function$
