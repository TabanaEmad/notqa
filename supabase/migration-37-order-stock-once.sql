-- migration-37 — طلب أونلاين بيخصم المخزون مرة واحدة، والدفتر بيساوي الرف.
--
-- المشكلة اللي اتأكدت من أجسام الدوال على السيرفر:
--   • place_order بتخصم من inventory_items مباشرة، من غير أي حركة مخزون.
--   • deliver_and_invoice بتنادي create_invoice ببند فيه item_id، وcreate_invoice
--     بتكتب حركة sale، والـtrigger inventory_moves_apply بيخصم تاني.
--   يعني الطلب الواحد بيخصم الوحدة مرتين: مرة وقت الطلب ومرة وقت التسليم.
--   الفاتورة الكاشير بتخصم مرة واحدة، وده اللي كان بيفرق الأرقام.
--
-- الحل: واحد بس بيخصم، وهو الحجز.
--   • place_order: بتقفل الصف وتتأكد من الكمية (زي ما كانت)، وتكتب حركة sale
--     بـinvoice_id فاضي وreason = 'طلب أونلاين <id>'، والـtrigger بيخصم.
--     مفيش لمس مباشر لـinventory_items.qty.
--   • create_invoice: بتسيب المخزون لما تكون جاية من طلب حجز (علم محلي للمعاملة
--     بتحطه deliver_and_invoice حوالين النداء). الفاتورة الكاشير زي ما هي.
--   • deliver_and_invoice: بعد ما الفاتورة تتعمل، بتربط حركة الحجز بالفاتورة.
--   • reverse_invoice: خطوة ٣ب (إرجاع من بنود الطلب) بتشتغل بس لو ٣أ مارجّعتش
--     حاجة، عشان الطلب مايرجعش مرتين.
--
-- وحاجة للتاريخ: الطلبات اللي اتسلّمت قبل الـmigration ده خدت من الرف مرتين
-- (حركة واحدة بس في الدفتر). الإصلاح ده مبيصحّحش الماضي — لو عايز تصحيح، ده سكربت
-- منفصل بمبالغه، ومش هعمله من غير كلامك.
--
-- متنفذش حاجة. للمراجعة بس.

-- ============================================================
-- ١) place_order — الحجز بقى حركة مخزون
-- ============================================================

CREATE OR REPLACE FUNCTION public.place_order(p_shop uuid, p_code text, p_name text, p_phone text, p_lines jsonb, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_customer uuid;
  v_order    uuid := gen_random_uuid();
  v_total    numeric(12,2) := 0;
  v_lines    jsonb := '[]'::jsonb;
  v_line     record;
  v_price    numeric(12,2);
  v_title    text;
  v_per_card integer;
  v_per_shop integer;
  v_item     uuid;
  v_left     integer;
  v_item_name text;
  -- من بيكتب الحركة: العميل اللي بيطلب من غير تسجيل دخول مالوش uid، فالحركة
  -- بتتكتب باسم صاحب المحل — صاحب المحل هو اللي بياخد القرار ده فعلًا.
  v_actor    uuid;
begin
  if p_shop is null then
    raise exception 'المحل مش معروف.' using errcode = '22023';
  end if;
  select coalesce(auth.uid(), (select m.user_id from public.shop_members m
                                where m.shop_id = p_shop and m.role = 'owner' and m.active
                                order by m.created_at limit 1))
    into v_actor;
  if v_actor is null then
    raise exception 'المحل ده مش ليه صاحب مسجل.' using errcode = '42501';
  end if;
  select c.id into v_customer
  from public.customers c
  where c.shop_id = p_shop
    and c.code = upper(trim(coalesce(p_code, '')))
    and c.archived_at is null;
  if v_customer is null then
    raise exception 'الكارت مش معروف في المحل ده.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_name, ''))) < 2 then
    raise exception 'اكتب اسمك.' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_phone, ''))) < 8 then
    raise exception 'اكتب رقم موبايل صح.' using errcode = '22023';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'الطلب فاضي.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) > 50 then
    raise exception 'الطلب فيه بنود أكتر من اللازم.' using errcode = '22023';
  end if;
  select count(*) into v_per_card
  from public.orders o
  where o.customer_id = v_customer and o.created_at > now() - interval '1 hour';
  if v_per_card >= 20 then
    raise exception 'وصلت لحد الطلبات في الساعة. جرب بعد شوية.' using errcode = '53400';
  end if;
  select count(*) into v_per_shop
  from public.orders o
  where o.shop_id = p_shop and o.created_at > now() - interval '1 hour';
  if v_per_shop >= 30 then
    raise exception 'المحل مشغول بالطلبات دلوقتي. جرب بعد شوية.' using errcode = '53400';
  end if;
  -- lines are handled in a fixed order so two orders touching the same
  -- products cannot deadlock against each other
  for v_line in
    select * from jsonb_to_recordset(p_lines) as x(product_id uuid, qty integer)
    order by x.product_id
  loop
    if coalesce(v_line.qty, 0) <= 0 then
      raise exception 'الكمية لازم تكون أكبر من صفر.' using errcode = '22023';
    end if;
    -- the take itself: one statement, so the row is locked and the stock
    -- condition is re-checked under that lock. Two customers going for the
    -- last unit cannot both win.
    -- A product with no shelf item behind it cannot be sold: the shelf is the
    -- only place the count lives.
    select p.price, p.title, p.item_id into v_price, v_title, v_item
    from public.published_products p
    where p.id = v_line.product_id
      and p.shop_id = p_shop
      and p.available;
    if v_price is null then
      raise exception 'المنتج ده مش متاح دلوقتي.' using errcode = '22023';
    end if;
    if v_item is null then
      raise exception 'المنتج ده مش مربوط بصنف في المخزن، مش ينفع يتباع.' using errcode = '22023';
    end if;

    -- the reservation: the row is locked and the count is re-checked under that
    -- lock, so two customers going for the last unit cannot both win. The take
    -- itself is written as a stock move, and the apply_move trigger is what
    -- lowers the shelf — nothing here touches inventory_items.qty directly.
    select it.qty into v_left
    from public.inventory_items it
    where it.id = v_item and it.shop_id = p_shop
    for update;
    if v_left is null or v_left < v_line.qty then
      select it.qty, it.name into v_left, v_item_name
      from public.inventory_items it where it.id = v_item;
      raise exception '%: المتاح % بس', coalesce(v_item_name, v_title), coalesce(v_left, 0)
        using errcode = '23514', hint = 'OUT_OF_STOCK';
    end if;
    insert into public.inventory_moves
        (shop_id, item_id, qty_delta, source, reason, occurred_at, created_by)
    values
        (p_shop, v_item, -v_line.qty, 'sale'::public.move_source,
         left('طلب أونلاين ' || v_order::text, 200), now(), v_actor);
    select it.qty into v_left from public.inventory_items it where it.id = v_item;
    update public.published_products set stock = v_left where id = v_line.product_id;
    v_total := v_total + round(v_price * v_line.qty, 2);
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'product_id', v_line.product_id,
      'title', v_title,
      'qty', v_line.qty,
      'unit_price', v_price
    ));
  end loop;
  if v_total <= 0 then
    raise exception 'الطلب فاضي.' using errcode = '22023';
  end if;
  insert into public.orders
    (id, shop_id, customer_id, customer_name, customer_phone, lines, total, status, note, status_history)
  values
    (v_order, p_shop, v_customer, trim(p_name), trim(p_phone), v_lines, v_total, 'pending',
     nullif(trim(coalesce(p_note, '')), ''),
     jsonb_build_array(jsonb_build_object('status', 'pending', 'at', now(), 'by', null)));
  return v_order;
end;
$function$

-- ============================================================
-- ٢) create_invoice — مبتاخدش مخزون لما الطلب حجزه
-- ============================================================

CREATE OR REPLACE FUNCTION public.create_invoice(p_id uuid, p_shop uuid, p_customer uuid, p_number text, p_discount numeric, p_payment_method payment_method, p_notes text, p_lines jsonb, p_paid numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid      uuid := (select auth.uid());
  v_number   text;
  v_subtotal numeric(12,2) := 0;
  v_total    numeric(12,2);
  v_paid     numeric(12,2);
  v_status   public.invoice_status;
  v_points   integer;
  v_stamps   integer;
  v_entry    uuid;
  v_seq      integer;
  v_line     record;
begin
  if v_uid is null then
    raise exception 'لازم تسجل دخول الأول.' using errcode = '42501';
  end if;
  if not private.is_member(p_shop) then
    raise exception 'المحل ده مش بتاعك.' using errcode = '42501';
  end if;
  if not private.has_role(p_shop, array['owner','cashier']::public.shop_role[]) then
    raise exception 'مش من حقك تسجل فواتير.' using errcode = '42501';
  end if;
  -- retry from a phone on a bad connection: same id means already posted
  if p_id is not null then
    if exists (select 1 from public.invoices i where i.id = p_id) then
      return p_id;
    end if;
  else
    p_id := gen_random_uuid();
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'الفاتورة لازم يكون فيها بند واحد على الأقل.' using errcode = '22023';
  end if;
  if p_customer is not null and not exists (
    select 1 from public.customers c
    where c.id = p_customer and c.shop_id = p_shop and c.archived_at is null
  ) then
    raise exception 'العميل مش موجود في المحل ده.' using errcode = 'P0002';
  end if;
  for v_line in
    select * from jsonb_to_recordset(p_lines)
      as x(item_id uuid, description text, qty integer, unit_price numeric, unit_cost numeric, position integer)
  loop
    if coalesce(v_line.qty, 0) <= 0 then
      raise exception 'كمية البند لازم تكون أكبر من صفر.' using errcode = '22023';
    end if;
    if coalesce(v_line.unit_price, 0) < 0 then
      raise exception 'سعر البند مينفعش يكون سالب.' using errcode = '22023';
    end if;
    if v_line.item_id is not null and not exists (
      select 1 from public.inventory_items it where it.id = v_line.item_id and it.shop_id = p_shop
    ) then
      raise exception 'الصنف مش موجود في المحل ده.' using errcode = 'P0002';
    end if;
    v_subtotal := v_subtotal + round(v_line.qty * v_line.unit_price, 2);
  end loop;
  if coalesce(p_discount, 0) < 0 then
    raise exception 'الخصم مينفعش يكون سالب.' using errcode = '22023';
  end if;
  v_total := round(v_subtotal - coalesce(p_discount, 0), 2);
  if v_total < 0 then
    raise exception 'الخصم أكبر من قيمة الفاتورة.' using errcode = '22023';
  end if;
  v_paid := coalesce(p_paid, v_total);
  if v_paid < 0 or v_paid > v_total then
    raise exception 'المدفوع لازم يكون بين صفر وإجمالي الفاتورة.' using errcode = '22023';
  end if;
  v_status := case
                when v_total > 0 and v_paid >= v_total then 'paid'::public.invoice_status
                when v_paid > 0 then 'partial'::public.invoice_status
                else 'unpaid'::public.invoice_status
              end;
  v_number := nullif(trim(coalesce(p_number, '')), '');
  if v_number is null then
    select count(*) + 1 into v_seq
    from public.invoices i
    where i.shop_id = p_shop and i.issued_at >= date_trunc('day', now());
    v_number := to_char(now(), 'YYYYMMDD') || '-' || lpad(v_seq::text, 3, '0');
  end if;
  insert into public.invoices
    (id, shop_id, customer_id, number, subtotal, discount, total, paid, payment_method, status, notes, created_by)
  values
    (p_id, p_shop, p_customer, v_number, v_subtotal, coalesce(p_discount, 0), v_total, v_paid,
     coalesce(p_payment_method, 'cash'), v_status, p_notes, v_uid);
  insert into public.invoice_items
    (invoice_id, item_id, description, qty, unit_price, unit_cost, line_total, position)
  select p_id,
         x.item_id,
         coalesce(nullif(trim(x.description), ''), it.name, 'بند'),
         x.qty,
         x.unit_price,
         coalesce(x.unit_cost, ic.cost),
         round(x.qty * x.unit_price, 2),
         coalesce(x.position, 0)
  from jsonb_to_recordset(p_lines)
    as x(item_id uuid, description text, qty integer, unit_price numeric, unit_cost numeric, position integer)
  left join public.inventory_items it on it.id = x.item_id
  left join public.inventory_item_costs ic on ic.item_id = x.item_id;
  -- stock goes down for every line that points at an item; the apply_move
  -- trigger on inventory_moves keeps inventory_items.qty in step
  insert into public.inventory_moves
    (shop_id, item_id, qty_delta, unit_cost, source, reason, occurred_at, created_by, invoice_id)
  select p_shop,
         x.item_id,
         -x.qty,
         coalesce(x.unit_cost, ic.cost),
         'sale'::public.move_source,
         'فاتورة ' || v_number,
         now(),
         v_uid,
         p_id
  from jsonb_to_recordset(p_lines)
    as x(item_id uuid, description text, qty integer, unit_price numeric, unit_cost numeric, position integer)
  left join public.inventory_item_costs ic on ic.item_id = x.item_id
  where x.item_id is not null
    -- الطلب الأونلاين خد المخزون وقت الحجز، فالسطر ده مبياخدش تاني. العلم
    -- محلي للمعاملة وبتحطه deliver_and_invoice حوالين النداء بس.
    and coalesce(current_setting('notqa.stock_taken_by_order', true), '') <> 'on';
  -- the product counter is not a second ledger: it is the shelf's number, so it
  -- follows every move the invoice made
  update public.published_products pp
     set stock = it.qty
    from public.inventory_items it
   where it.id = pp.item_id
     and pp.shop_id = p_shop
     and pp.item_id in (
        select x.item_id from jsonb_to_recordset(p_lines)
          as x(item_id uuid, description text, qty integer, unit_price numeric, unit_cost numeric, position integer)
        where x.item_id is not null
     );
  -- the till: what was actually paid
  if v_paid > 0 then
    if p_customer is not null then
      select floor(v_total / s.points_per_egp)::integer,
             case when v_total >= s.stamp_min_egp then 1 else 0 end
        into v_points, v_stamps
      from public.shops s
      where s.id = p_shop;
      if coalesce(v_points, 0) > 0 or coalesce(v_stamps, 0) > 0 then
        v_entry := public.award_invoice(p_customer, v_total);
        update public.loyalty_entries set invoice_id = p_id where id = v_entry;
        update public.cash_entries ce
           set invoice_id = p_id,
               amount = v_paid,
               stock_move_id = (
                   select case when count(*) = 1 then (array_agg(m.id))[1] else null end
                   from public.inventory_moves m where m.invoice_id = p_id
               )
         where ce.loyalty_entry_id = v_entry
           and ce.invoice_id is null;
      else
        insert into public.cash_entries (shop_id, kind, amount, note, invoice_id, created_by, stock_move_id)
        values (p_shop, 'sale', v_paid, 'فاتورة ' || v_number, p_id, v_uid,
                (select case when count(*) = 1 then (array_agg(m.id))[1] else null end
                   from public.inventory_moves m where m.invoice_id = p_id));
      end if;
    else
      insert into public.cash_entries (shop_id, kind, amount, note, invoice_id, created_by, stock_move_id)
      values (p_shop, 'sale', v_paid, 'فاتورة ' || v_number, p_id, v_uid,
              (select case when count(*) = 1 then (array_agg(m.id))[1] else null end
                 from public.inventory_moves m where m.invoice_id = p_id));
    end if;
  end if;
  return p_id;
end;
$function$

-- ============================================================
-- ٣) deliver_and_invoice — تربط الحجز بالفاتورة
-- ============================================================

CREATE OR REPLACE FUNCTION public.deliver_and_invoice(p_order uuid, p_invoice uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_order public.orders;
    v_lines jsonb;
    v_method text;
    v_place text;
begin
    select * into v_order from public.orders where id = p_order for update;
    if v_order.id is null then
        raise exception 'الطلب مش موجود.' using errcode = '22023';
    end if;
    if not public.is_shop_member(v_order.shop_id) then
        raise exception 'الطلب ده مش بتاعك.' using errcode = '42501';
    end if;
    -- The invoice id comes from the device, so it is checked against this shop
    -- before anything is written with it.
    if exists (select 1 from public.invoices i where i.id = p_invoice and i.shop_id <> v_order.shop_id) then
        raise exception 'الفاتورة دي مش في المحل ده.' using errcode = '42501';
    end if;
    if v_order.invoice_id is not null then
        return v_order.invoice_id;
    end if;
    -- Delivering is also allowed when the counter already marked it handed over:
    -- the sale still has to reach the books, and a flag pressed a minute early
    -- must not cost the shop its invoice. The one condition is that this order
    -- has no invoice yet, which is checked above.
    if v_order.status not in ('ready', 'out', 'delivered', 'collected') then
        raise exception 'الطلب لسه مش جاهز للتسليم.' using errcode = '22023';
    end if;
    select jsonb_agg(jsonb_build_object(
               -- The shelf item, not the window's listing: this is what makes
               -- the stock movement real, and there is only one counter.
               'item_id', (select pp.item_id from public.published_products pp
                            where pp.id = (l->>'product_id')::uuid and pp.shop_id = v_order.shop_id),
               'description', coalesce(l->>'title', l->>'description', 'صنف'),
               'qty', greatest(1, (l->>'qty')::int),
               'unit_price', (l->>'unit_price')::numeric,
               'position', ord
           ) order by ord)
      into v_lines
    from jsonb_array_elements(v_order.lines) with ordinality as t(l, ord);
    if v_lines is null then
        raise exception 'الطلب مفيهوش أصناف.' using errcode = '22023';
    end if;
    if coalesce(v_order.delivery_fee, 0) > 0 then
        v_lines := v_lines || jsonb_build_array(jsonb_build_object(
            'item_id', null, 'description', 'توصيل', 'qty', 1,
            'unit_price', v_order.delivery_fee,
            'position', jsonb_array_length(v_lines) + 1));
    end if;
    -- payment_method knows cash, wallet and card only. A transfer is a wallet to
    -- the database; the order keeps the exact word on pay_method.
    v_method := case when v_order.pay_method = 'cod' then 'cash' else 'wallet' end;
    -- المخزون اتحجز وقت الطلب بحركة sale، فالفواتير دي مبتاخدش من الرف تاني.
    perform set_config('notqa.stock_taken_by_order', 'on', true);
    perform public.create_invoice(
        p_id => p_invoice,
        p_shop => v_order.shop_id,
        p_customer => v_order.customer_id,
        p_number => '',
        p_discount => coalesce(v_order.points_discount, 0),
        p_payment_method => v_method::public.payment_method,
        p_notes => 'طلب ' || coalesce(v_order.public_token, ''),
        p_lines => v_lines,
        p_paid => v_order.total
    );
    perform set_config('notqa.stock_taken_by_order', '', true);
    v_place := case
        when v_order.pay_method <> 'cod' then 'account'
        when v_order.fulfillment = 'delivery' then 'custody'
        else 'drawer'
    end;
    update public.cash_entries set place = v_place where invoice_id = p_invoice;
    update public.orders
       set status = 'delivered',
           invoice_id = p_invoice,
           updated_at = now(),
           cod_collected_at = case when v_order.pay_method = 'cod' then now() else cod_collected_at end
     where id = v_order.id;
    -- حركة الحجز بقت مربوطة بالفاتورة، فتاريخ المخزون يقول الحركة دي راحت فين،
    -- وإرجاع الفاتورة بيلاقيها من غير ما يعتمد على بنود الطلب.
    update public.inventory_moves m
       set invoice_id = p_invoice
     where m.shop_id = v_order.shop_id
       and m.invoice_id is null
       and m.source = 'sale'
       and m.reason = left('طلب أونلاين ' || v_order.id::text, 200);
    insert into public.order_events (shop_id, order_id, status, note)
    values (v_order.shop_id, v_order.id, 'delivered', 'اتسلّم واتعملت فاتورة');
    -- The goods left the shelf, and the window's number follows the shelf.
    declare        v_item uuid;
    begin
        for v_item in
            select distinct (l->>'item_id')::uuid from jsonb_array_elements(v_lines) l
            where l->>'item_id' is not null
        loop
            perform private.sync_stock(v_order.shop_id, v_item);
        end loop;
    end;
    return p_invoice;
end;
$function$

-- ============================================================
-- ٤) reverse_invoice — ٣ب احتياطي بس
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

    -- 3b. a store sale with no moves of its own: the order's lines, and the shelf
    --     follows. حركات الطلبات الجديدة مربوطة بالفاتورة، فخطوة ٣أ بترجّعها
    --     وده بيبقى احتياطي للطلبات القديمة اللي ملهاش حركة.
    if v_stock = 0 then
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
$function$
revoke all on function public.reverse_invoice(uuid, text) from public;
grant execute on function public.reverse_invoice(uuid, text) to authenticated;


-- ============================================================
-- ٥) stock_ledger — جرد: الرف مقابل تاريخه
-- ============================================================
-- قراءة بس. لكل صنف: الكمية اللي على الرف، مجموع حركاته، والفرق بينهم.
-- الفرق المفروض يبقى صفر بعد الإصلاح ده؛ اللي مش صفر بيبان هنا بدل ما يتخبى.

create or replace view public.stock_ledger
with (security_invoker = true)
as
select i.shop_id,
       i.id as item_id,
       i.name,
       i.qty,
       coalesce(sum(m.qty_delta), 0)::integer as moves_sum,
       (i.qty - coalesce(sum(m.qty_delta), 0))::integer as difference
from public.inventory_items i
left join public.inventory_moves m on m.item_id = i.id
group by i.shop_id, i.id, i.name, i.qty;

grant select on public.stock_ledger to authenticated;

-- لو نسخة الـPostgres أقدم من ١٥، الجملة اللي فوق هترفض (security_invoker).
-- البديل وقتها دالة قراءة بنفس الأعمدة:
--   create function public.stock_ledger(p_shop uuid) returns table (...) ...
