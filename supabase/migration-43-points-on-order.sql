-- migration-43 — رقم واحد للنقاط: الدفتر هو المصدر، والاستبدال بيتسجل فيه.
--
-- الصورة الحقيقية بعد ما قريت الأجسام على السيرفر:
--   • private.points_of بتحسب: مجموع loyalty_entries.points ناقص مجموع
--     orders.points_used للطلبات اللي مااترجعتش. يعني مسار المتجر (quote_order
--     وattach_delivery) بيخصم صح، والعميل مش قادر يستخدم نفس النقاط مرتين
--     في المتجر.
--   • card_public (الكارت اللي العميل شايفه) وmigration-39 بيجمعوا
--     loyalty_entries.points بس، من غير orders.points_used. يعني رقمين مختلفين
--     لنفس العميل في نفس اللحظة.
--   • ومفيش أي صف استبدال في الدفتر، فملف العميل والتقارير («النقاط المصروفة»)
--     مش شايفين أي خصم.
--
-- الإثبات الحي (محل الاختبار 342e5b48، العميل PRM1، ١٤ ديسمبر):
--   قبل: الكارت ٢٣ · quote_order ٢٣ · الدفتر ٢٣
--   attach_delivery بـ١٠ نقاط: الطلب total ٣٨ · points_used ١٠ · points_discount ٢
--   بعد: الكارت **٢٣** · quote_order **١٣** · الدفتر **٢٣**
--   وquote_order بـ١٠٠٠ نقطة بترجّع ١٣ بس، فالرصيد محترم في المتجر.
--   يعني الرقم اللي إيماد شافه («النقاط مقلتش») هو رقم الكارت.
--
-- اللي بيعمله الملف ده:
--   ١) loyalty_entries.order_id — مرجع الطلب على حركة الولاء، وفهرس عليه.
--   ٢) شرط الاستبدال: redeem لازم يكون له مرجع — مكافأة أو طلب.
--   ٣) ترحيل: صف redeem لكل طلب قديم اتصرفت فيه نقاط ولسه مارجعتش.
--   ٤) private.points_of = مجموع loyalty_entries.points بس — نفس حساب
--      card_public بالحرف، فمصدر واحد للحقيقة.
--   ٥) attach_delivery: قفل صف العميل، وصف redeem مربوط بالطلب.
--   ٦) set_order_status: صف undo عند الإلغاء/الرفض + إرجاع المخزون.
--   ٧) trigger على invoices: الفاتورة الملغية بترجّع نقاط الطلب.
--
-- ليه الترتيب ده مهم: الترحيل (٣) لازم يسبق تغيير points_of (٤) في نفس
-- المعاملة. لو ٤ اتنفذ لوحده، كل رصيد بيطلع مرتفع بمقدار النقاط المصروفة.
-- والترحيل مضاف بس (insert)، مفيش صف قديم بيتعدل أو يتمسح.
--
-- اللي مش بيتغيّر: place_order، quote_order، deliver_and_invoice، reverse_invoice،
-- card_public — ولا سطر فيهم.
--
-- على الأرقام: الاستبدال بيتكتب بـpoints = -used وamount فاضي. صفوف الـundo
-- الموجودة على السيرفر أصلًا بالنقاط بالسالب (-20، -46، -16) وبـamount موجب،
-- فالسالبة في points عادية، والشرط amount >= 0 على amount مش على points.
--
-- متنفذش حاجة. للمراجعة بس.

-- ============================================================
-- ١) مرجع الطلب على حركة الولاء
-- ============================================================

alter table public.loyalty_entries
  add column if not exists order_id uuid;

alter table public.loyalty_entries
  drop constraint if exists loyalty_entries_order_id_fkey;
alter table public.loyalty_entries
  add constraint loyalty_entries_order_id_fkey
  foreign key (order_id) references public.orders(id) on delete set null;

create index if not exists loyalty_order_idx
  on public.loyalty_entries (order_id)
  where order_id is not null;

-- ============================================================
-- ٢) شرط الاستبدال: مرجع إلزامي، مكافأة أو طلب
-- ============================================================

alter table public.loyalty_entries
  drop constraint if exists loyalty_entries_check2;
alter table public.loyalty_entries
  add constraint loyalty_entries_check2
  check (kind <> 'redeem'::public.loyalty_kind
         or reward_id is not null
         or order_id is not null);

-- ============================================================
-- ٣) الترحيل — صف استبدال لكل طلب قديم اتصرفت فيه نقاط
-- ============================================================
-- نفس شرط points_of بالحرف: points_used > 0، مارجعتش، والحالة مش
-- rejected/cancelled. والصف اللي بيتضاف بيساوي بالظبط اللي points_of كانت
-- بتشيله، فالرصيد لكل عميل بيفضل زي ما هو بعد الخطوة ٤.
--
-- شرطين إلزاميين في الـinsert، من شكل الجدول نفسه:
--   • customer_id NOT NULL — فالطلب من غير عميل بيتخطى (وده كمان مالوش رصيد
--     يتنقص أصلًا).
--   • created_by NOT NULL ومفتاح خارجي على auth.users — فمينفعش null، ومينفعش
--     customers.id (ده مش user id). فبيتكتب صاحب المحل، والطلب اللي محله بلا
--     صاحب حيّ بيتخطى (ومحل زي ده أصلًا مش بيقدر يستقبل طلبات).
-- مضاف بس، ومأمّن بـnot exists فلو الملف اتنفذ تاني مايكررش صف.
--
-- قبل التنفيذ، ده لازم يرجع صفر صفوف (طلبات محتاجة ترحيل ومحلها بلا صاحب):
--
--   select o.shop_id, count(*) from public.orders o
--   where o.points_used > 0 and o.customer_id is not null
--     and o.points_refunded_at is null
--     and o.status not in ('rejected', 'cancelled')
--     and not exists (select 1 from public.loyalty_entries le where le.order_id = o.id)
--     and not exists (select 1 from public.shop_members m
--                      where m.shop_id = o.shop_id and m.role = 'owner' and m.active)
--   group by 1;

insert into public.loyalty_entries
  (shop_id, customer_id, kind, points, amount, order_id, note, occurred_at, dedupe_key, created_by)
select
  o.shop_id,
  o.customer_id,
  'redeem',
  -o.points_used,
  null,
  o.id,
  'ترحيل: نقاط طلب قديم',
  o.created_at,
  'order:' || o.id::text,
  v_owner.user_id
from public.orders o
join lateral (
  select m.user_id from public.shop_members m
   where m.shop_id = o.shop_id and m.role = 'owner' and m.active
   order by m.created_at limit 1
) v_owner on true
where o.points_used > 0
  and o.customer_id is not null
  and o.points_refunded_at is null
  and o.status not in ('rejected', 'cancelled')
  and not exists (select 1 from public.loyalty_entries le where le.order_id = o.id);

-- ============================================================
-- ٤) points_of — مصدر واحد: الدفتر
-- ============================================================
-- نفس التوقيع ونفس النوع. بعد الخطوة ٣ كل استبدال بقى له صف في الدفتر،
-- فطرح orders.points_used هنا بقى طرح مزدوج ومتشال.

create or replace function private.points_of(p_customer uuid)
returns integer
language sql
stable
security definer
set search_path to 'public'
as $function$
    select greatest(0,
        coalesce((select sum(points)::int from public.loyalty_entries where customer_id = p_customer), 0)
    );
$function$;

-- ============================================================
-- ٥) attach_delivery — الخصم بقى مدفوع: صف redeem مع الطلب
-- ============================================================
-- الجسم زي اللي على السيرفر بالحرف. الزيادة كلها معلّمة بـ«جديد»، وهي:
--   • perform ... for update على صف العميل قبل قراءة الرصيد (قفل ذري).
--   • قراءة صف redeem الموجود للطلب ده: إعادة النداء بتستخدم أرقام الطلب.
--   • insert صف redeem بعد تحديث الطلب.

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
    if v_recent > 5 then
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
end $function$;

-- ============================================================
-- ٦) set_order_status — النقاط والمخزون بيرجعوا مرة واحدة
-- ============================================================
-- الجسم زي اللي على السيرفر بالحرف، والزيادة معلّمة بـ«جديد»:
--   • حركة مخزون عكسية من بنود الطلب (source = 'return') لما الطلب يتقفل
--     ويبقى مالوش فاتورة — لو له فاتورة، reverse_invoice هو اللي بيرجّع المخزون.
--   • صف undo للنقاط، مربوط بـreverses_id، ومحمي بـpoints_refunded_at.

CREATE OR REPLACE FUNCTION public.set_order_status(p_order uuid, p_status text, p_note text DEFAULT NULL::text, p_courier uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_order public.orders;
    v_cashier_ok boolean;
    v_staff public.staff;
    -- جديد
    v_redeem public.loyalty_entries;
    v_line jsonb;
    v_qty int;
    v_product public.published_products;
    v_actor uuid;
begin
    select * into v_order from public.orders where id = p_order for update;
    if v_order.id is null then
        raise exception 'الطلب مش موجود.' using errcode = '22023';
    end if;
    if not public.is_shop_member(v_order.shop_id) then
        raise exception 'الطلب ده مش بتاعك.' using errcode = '42501';
    end if;

    v_cashier_ok := v_order.status = 'ready' and p_status in ('delivered', 'collected');
    if not (public.is_shop_owner(v_order.shop_id) or v_cashier_ok) then
        raise exception 'تغيير الحالة ده لصاحب المحل.' using errcode = '42501';
    end if;
    if p_status in ('failed', 'returned', 'rejected', 'cancelled') and coalesce(trim(p_note), '') = '' then
        raise exception 'لازم سبب.' using errcode = '22023';
    end if;

    if p_courier is not null and not public.is_shop_owner(v_order.shop_id) then
        raise exception 'إسناد المندوب لصاحب المحل.' using errcode = '42501';
    end if;

    if p_courier is not null then
        select * into v_staff from public.staff
        where id = p_courier and shop_id = v_order.shop_id and active;
        if v_staff.id is null then
            raise exception 'المندوب مش موجود في المحل ده.' using errcode = '22023';
        end if;
        update public.orders
           set courier_staff_id = v_staff.id, courier_name = v_staff.name, courier_phone = v_staff.phone
         where id = v_order.id;
    end if;

    update public.orders
       set status = p_status::public.order_status,
           updated_at = now(),
           reject_reason = case when p_status in ('failed', 'returned', 'rejected', 'cancelled') then p_note else reject_reason end
     where id = v_order.id;

    insert into public.order_events (shop_id, order_id, status, note)
    values (v_order.shop_id, v_order.id, p_status, p_note);

    if p_status in ('rejected', 'cancelled') and v_order.pay_status = 'confirmed' then
        update public.orders set pay_status = 'refunded' where id = v_order.id;
    end if;

    if p_status in ('rejected', 'cancelled', 'failed', 'returned') then
        declare
            v_item2 uuid;
        begin
            for v_item2 in
                select distinct (select pp.item_id from public.published_products pp
                                  where pp.id = (l->>'product_id')::uuid and pp.shop_id = v_order.shop_id)
                from jsonb_array_elements(v_order.lines) l
                where (select pp.item_id from public.published_products pp
                        where pp.id = (l->>'product_id')::uuid and pp.shop_id = v_order.shop_id) is not null
            loop
                perform private.sync_stock(v_order.shop_id, v_item2);
            end loop;
        end;
    end if;

    -- جديد: الكمية اللي اتحجزت في place_order بترجع للرف. مرة واحدة، والعلامة
    -- على سبب الحركة نفسه (مفيش عمود طلب على inventory_moves).
    -- لو الطلب له فاتورة، reverse_invoice هو اللي بيرجّع المخزون — فمفيش لمسة.
    if p_status in ('rejected', 'cancelled', 'failed', 'returned')
       and v_order.invoice_id is null
       and not exists (select 1 from public.inventory_moves m
                        where m.shop_id = v_order.shop_id
                          and m.reason = left('إلغاء طلب ' || v_order.id::text, 200)) then
        select coalesce(auth.uid(), (select m2.user_id from public.shop_members m2
                                      where m2.shop_id = v_order.shop_id and m2.role = 'owner' and m2.active
                                      order by m2.created_at limit 1))
          into v_actor;
        -- جديد: نفس السبب — created_by في inventory_moves كمان NOT NULL.
        if v_actor is null then
            raise exception 'المحل ده مش ليه صاحب مسجل، مينفعش تترجع الكمية.' using errcode = '42501';
        end if;
        for v_line in select * from jsonb_array_elements(coalesce(v_order.lines, '[]'::jsonb))
        loop
            v_qty := greatest(coalesce((v_line->>'qty')::int, 0), 0);
            if v_qty > 0 and (v_line->>'product_id') is not null then
                select * into v_product from public.published_products pp
                where pp.id = (v_line->>'product_id')::uuid and pp.shop_id = v_order.shop_id;
                if v_product.id is not null and v_product.item_id is not null then
                    insert into public.inventory_moves
                        (shop_id, item_id, qty_delta, source, reason, occurred_at, created_by)
                    values
                        (v_order.shop_id, v_product.item_id, v_qty, 'return'::public.move_source,
                         left('إلغاء طلب ' || v_order.id::text, 200), now(), v_actor);
                    update public.published_products pp set stock = it.qty
                        from public.inventory_items it
                        where it.id = pp.item_id and pp.id = v_product.id;
                end if;
            end if;
        end loop;
    end if;

    -- جديد: نفس حالات المخزون فوق بالحرف. الطلب اللي اترفض أو فشل أو رجع
    -- مبيخلّيش العميل يدفع نقاطه على بضاعة ماراحتلوش.
    if p_status in ('rejected', 'cancelled', 'failed', 'returned')
       and v_order.points_used > 0 and v_order.points_refunded_at is null then
        -- جديد: النقاط ترجع صف واحد مربوط بالصف اللي خصمها، مرة واحدة.
        select * into v_redeem from public.loyalty_entries le
        where le.order_id = v_order.id and le.kind = 'redeem'
        order by le.occurred_at
        limit 1;
        if v_redeem.id is not null
           and not exists (select 1 from public.loyalty_entries r where r.reverses_id = v_redeem.id) then
            -- الإرجاع ده مش زرار الكاشير: الطلب ممكن يتلغي بعد ساعات، والربع
            -- ساعة في guard_loyalty قاعدة الزرار. نفس العلم اللي مسار إرجاع
            -- الفاتورة بيستخدمه، وبيترجع زي ما كان بعد الحركة.
            perform set_config('notqa.invoice_reversal', 'on', true);
            insert into public.loyalty_entries
                (shop_id, customer_id, kind, points, stamps, amount, note, occurred_at,
                 reverses_id, created_by, dedupe_key, order_id)
            values
                (v_order.shop_id, v_order.customer_id, 'undo', -coalesce(v_redeem.points, 0), 0, 0,
                 left('إرجاع نقاط طلب ' || case p_status when 'cancelled' then 'ملغي' when 'rejected' then 'مرفوض'
                      when 'failed' then 'فشل' when 'returned' then 'مرتجع' else p_status end
                 || coalesce(': ' || nullif(trim(p_note), ''), ''), 200),
                 now(), v_redeem.id, coalesce(auth.uid(), v_redeem.created_by),
                 'order-back:' || v_order.id::text, v_order.id);
            perform set_config('notqa.invoice_reversal', '', true);
        end if;
        update public.orders set points_refunded_at = now() where id = v_order.id;
    end if;
end $function$;

-- ============================================================
-- ٧) الفاتورة لما تترجع: نقاط الطلب ترجع مرة واحدة
-- ============================================================
-- مسار منفصل خالص: trigger على الصف، مش لمسة في reverse_invoice. الفاتورة
-- بتبقى void وقت الإرجاع (شوفت الحالات على السيرفر: paid/unpaid/void).

create or replace function private.invoice_points_back()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public.orders;
  v_redeem public.loyalty_entries;
  v_prev text := coalesce(current_setting('notqa.invoice_reversal', true), '');
begin
  if new.status::text not in ('void', 'reversed', 'cancelled', 'canceled') then
    return new;
  end if;
  if old.status::text is not distinct from new.status::text then
    return new;
  end if;
  select * into v_order from public.orders o
  where o.invoice_id = new.id and o.shop_id = new.shop_id
  limit 1;
  if v_order.id is null
     or coalesce(v_order.points_used, 0) <= 0
     or v_order.points_refunded_at is not null then
    return new;
  end if;
  select * into v_redeem from public.loyalty_entries le
  where le.order_id = v_order.id and le.kind = 'redeem'
  order by le.occurred_at
  limit 1;
  if v_redeem.id is null then
    return new;
  end if;
  if not exists (select 1 from public.loyalty_entries r where r.reverses_id = v_redeem.id) then
    perform set_config('notqa.invoice_reversal', 'on', true);
    insert into public.loyalty_entries
      (shop_id, customer_id, kind, points, stamps, amount, note, occurred_at,
       reverses_id, created_by, dedupe_key, order_id)
    values
      (v_order.shop_id, v_order.customer_id, 'undo', -coalesce(v_redeem.points, 0), 0, 0,
       left('إرجاع نقاط فاتورة ملغية ' || coalesce(new.number, ''), 200), now(),
       v_redeem.id, coalesce(auth.uid(), v_redeem.created_by),
       'invoice-back:' || v_order.id::text, v_order.id);
    perform set_config('notqa.invoice_reversal', v_prev, true);
  end if;
  update public.orders set points_refunded_at = now() where id = v_order.id;
  return new;
end $function$;

drop trigger if exists invoices_points_back on public.invoices;
create trigger invoices_points_back
after update of status on public.invoices
for each row
execute function private.invoice_points_back();
