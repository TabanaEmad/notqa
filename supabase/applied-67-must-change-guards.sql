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
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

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
                when v_paid >= v_total then 'paid'::public.invoice_status
                when v_paid > 0 then 'partial'::public.invoice_status
                else 'unpaid'::public.invoice_status
              end;
  -- الرقم من تسلسل المحل، بيتولّد جوه نفس المعاملة. الرقم الجاي من الجهاز بيتجاهل.
  v_number := private.next_invoice_number(p_shop);
  insert into public.invoices
    (id, shop_id, customer_id, number, subtotal, discount, total, paid, payment_method, status, notes, created_by, issued_at)
  values
    (p_id, p_shop, p_customer, v_number, v_subtotal, coalesce(p_discount, 0), v_total, v_paid,
     coalesce(p_payment_method, 'cash'), v_status, p_notes, v_uid, public.shop_now());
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
         public.shop_now(),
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
        insert into public.cash_entries (shop_id, kind, amount, note, invoice_id, created_by, stock_move_id, occurred_at)
        values (p_shop, 'sale', v_paid, 'فاتورة ' || v_number, p_id, v_uid,
                (select case when count(*) = 1 then (array_agg(m.id))[1] else null end
                   from public.inventory_moves m where m.invoice_id = p_id), public.shop_now());
      end if;
    else
      insert into public.cash_entries (shop_id, kind, amount, note, invoice_id, created_by, stock_move_id, occurred_at)
      values (p_shop, 'sale', v_paid, 'فاتورة ' || v_number, p_id, v_uid,
              (select case when count(*) = 1 then (array_agg(m.id))[1] else null end
                 from public.inventory_moves m where m.invoice_id = p_id), public.shop_now());
    end if;
  end if;
  return p_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_invoice_redeem(p_id uuid, p_shop uuid, p_customer uuid, p_number text, p_discount numeric, p_payment_method payment_method, p_notes text, p_lines jsonb, p_paid numeric, p_reward uuid)
 RETURNS TABLE(invoice_id uuid, number text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
  v_number text;
  v_entry uuid;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

  if p_reward is not null and p_customer is null then
    raise exception 'الاستبدال محتاج عميل.' using errcode = '22023';
  end if;

  -- retry from a phone on a bad connection: same id means already posted,
  -- and the reward was already redeemed with it
  if p_id is not null and exists (select 1 from public.invoices i where i.id = p_id) then
    select i.number into v_number from public.invoices i where i.id = p_id;
    return query select p_id, v_number;
    return;
  end if;

  v_id := public.create_invoice(p_id, p_shop, p_customer, p_number, p_discount,
                                p_payment_method, p_notes, p_lines, p_paid);

  if p_reward is not null then
    v_entry := public.redeem_reward(p_customer, p_reward);
    update public.loyalty_entries set invoice_id = v_id where id = v_entry;
  end if;

  select i.number into v_number from public.invoices i where i.id = v_id;
  return query select v_id, v_number;
end
$function$;

CREATE OR REPLACE FUNCTION public.reverse_invoice(p_invoice uuid, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    v_new_loyalty uuid;
    v_map jsonb := '{}'::jsonb;
    v_old uuid;
    v_reason text;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    select * into v_invoice from public.invoices i where i.id = p_invoice;
    if v_invoice.id is null then
        raise exception 'الفاتورة دي مش موجودة.' using errcode = '22023';
    end if;
    -- صاحب المحل أو الكاشير: القرار إن الكاشير يقدر يرجّع، والأثر مكتوب على
    -- الفاتورة نفسها، فمش محتاجين نقفل الشاشة عليه.
    if not public.is_shop_member(v_invoice.shop_id) then
        raise exception 'الفاتورة دي مش في محلك.' using errcode = '42501';
    end if;
    if not private.has_role(v_invoice.shop_id, array['owner','cashier']::public.shop_role[]) then
        raise exception 'إرجاع الفواتير من صاحب المحل أو الكاشير.' using errcode = '42501';
    end if;
    if v_note = '' then
        raise exception 'اكتب سبب الإرجاع.' using errcode = '22023';
    end if;
    if v_invoice.status::text in ('void', 'reversed', 'cancelled', 'canceled') or v_invoice.reversed_at is not null then
        raise exception 'الفاتورة دي مرتجعة أصلاً.' using errcode = '22023';
    end if;

    -- الإرجاع مش زرار إلغاء النقاط: مفيش ربع ساعة هنا. العلم محلي للمعاملة،
    -- فما بيأثرش على أي طلب تاني.
    perform set_config('notqa.invoice_reversal', 'on', true);

    -- 1. the points and stamps first, so the cash row can point at them.
    --    Only rows tied to THIS invoice are reversed. The old fallback matched
    --    "<customer>:<round(total)>", which also hit entries from a different
    --    invoice of the same customer with the same total.

    for v_row in
        select le.* from public.loyalty_entries le
        where le.shop_id = v_invoice.shop_id
          and le.reverses_id is null
          and not exists (select 1 from public.loyalty_entries r where r.reverses_id = le.id)
          and le.invoice_id = p_invoice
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
            public.shop_now(),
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
                 v_reason, p_invoice, public.shop_now(), auth.uid());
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
                             v_reason, p_invoice, public.shop_now(), auth.uid());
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

    -- الأثر نفسه: مين، وامتى، وليه — على صف الفاتورة. الحالة وحدها مكانتش
    -- بتقول مين عمل الإرجاع ولا سببه، والسبب كان متفرّق على حركة الخزينة
    -- وحركة النقاط ومذكرة المخزون.
    update public.invoices
       set status = v_status::public.invoice_status,
           paid = 0,
           reversed_at = public.shop_now(),
           reversed_by = auth.uid(),
           reversal_by_name = coalesce((
               select nullif(trim(m.display_name), '')
                 from public.shop_members m
                where m.shop_id = v_invoice.shop_id
                  and m.user_id = auth.uid()
                limit 1
           ), ''),
           reversal_by_role = coalesce((
               select m.role::text
                 from public.shop_members m
                where m.shop_id = v_invoice.shop_id
                  and m.user_id = auth.uid()
                limit 1
           ), ''),
           reversal_note = left(v_note, 300)
     where id = p_invoice;

    perform set_config('notqa.invoice_reversal', '', true);

    return jsonb_build_object(
        'ok', true,
        'cash', v_cash,
        'loyalty', v_loyalty,
        'stock', v_stock,
        'status', v_status,
        'reversed_at', (select i.reversed_at from public.invoices i where i.id = p_invoice),
        'reversed_by', auth.uid(),
        'reversed_by_name', (select i.reversal_by_name from public.invoices i where i.id = p_invoice),
        'reversed_by_role', (select i.reversal_by_role from public.invoices i where i.id = p_invoice)
    );
end;
$function$;

CREATE OR REPLACE FUNCTION public.reverse_cash(p_entry uuid, p_note text, p_loyalty uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_entry public.cash_entries;
    v_note text := trim(coalesce(p_note, ''));
    v_id uuid;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    select * into v_entry from public.cash_entries ce where ce.id = p_entry;
    if v_entry.id is null then
        raise exception 'الحركة دي مش موجودة.' using errcode = '22023';
    end if;
    -- النداء المباشر (شاشة الخزينة): صاحب المحل. النداء اللي جاي من
    -- reverse_invoice: الدور اتشيّك هناك، والعلم محلي للمعاملة.
    if current_setting('notqa.invoice_reversal', true) is distinct from 'on' then
        if not public.is_shop_owner(v_entry.shop_id) then
            raise exception 'إرجاع الحركات من صلاحية صاحب المحل بس.' using errcode = '42501';
        end if;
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
        public.shop_now(),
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

CREATE OR REPLACE FUNCTION public.create_installment(p_id uuid, p_shop uuid, p_customer uuid, p_total numeric, p_down numeric, p_parts integer, p_starts_on date, p_every_months integer DEFAULT 1, p_invoice uuid DEFAULT NULL::uuid, p_note text DEFAULT NULL::text, p_local_id text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_plan uuid;
    v_financed numeric;
    v_each numeric;
    v_last numeric;
    v_seq int;
    v_due date;
    v_day int;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    if not public.is_shop_owner(p_shop) then
        raise exception 'مش من صلاحيتك.' using errcode = '42501';
    end if;
    if p_parts < 1 or p_parts > 60 then
        raise exception 'عدد الأقساط لازم يكون بين ١ و٦٠.' using errcode = '22023';
    end if;
    if p_down < 0 or p_down > p_total then
        raise exception 'المقدّم أكبر من الإجمالي.' using errcode = '22023';
    end if;
    -- A customer the shop deleted keeps their row for the history, so the id
    -- still exists. It is not a customer to open a contract for.
    if not exists (select 1 from public.customers c where c.id = p_customer and c.shop_id = p_shop and c.archived_at is null) then
        raise exception 'العميل ده مش موجود في المحل أو اتمسح.' using errcode = '42501';
    end if;

    -- The id comes from the device, so a retry after a dropped connection cannot
    -- open a second plan for the same sale. The shop is part of the lookup, so an
    -- id that belongs to another shop can never be reached from here.
    insert into public.installment_plans (id, shop_id, customer_id, invoice_id, total, down_payment, parts, starts_on, every_months, note, local_id)
    values (p_id, p_shop, p_customer, p_invoice, p_total, p_down, p_parts, p_starts_on, greatest(1, p_every_months), p_note, p_local_id)
    on conflict (id) do nothing;

    select id into v_plan from public.installment_plans where id = p_id and shop_id = p_shop;
    if v_plan is null then
        raise exception 'الخطة مش موجودة.' using errcode = '22023';
    end if;
    if exists (select 1 from public.installment_parts where plan_id = v_plan) then
        return v_plan;
    end if;

    -- The same split the app does: in piastres, and the last part carries the
    -- rounding so the parts add up to the financed amount exactly.
    v_financed := round((p_total - p_down) * 100);
    v_each := floor(v_financed / p_parts);
    v_last := v_financed - v_each * (p_parts - 1);
    v_day := extract(day from p_starts_on)::int;

    for v_seq in 1..p_parts loop
        -- Same day of the month every time; a short month takes its last day, and
        -- the month after goes back to the shop's own day.
        v_due := (date_trunc('month', p_starts_on) + ((v_seq - 1) * greatest(1, p_every_months) || ' month')::interval)::date
               + (least(v_day, extract(day from (date_trunc('month', p_starts_on) + ((v_seq - 1) * greatest(1, p_every_months) || ' month')::interval + interval '1 month - 1 day'))::int) - 1);
        insert into public.installment_parts (shop_id, plan_id, seq, due_on, amount)
        values (p_shop, v_plan, v_seq, v_due, (case when v_seq = p_parts then v_last else v_each end) / 100);
    end loop;

    return v_plan;
end $function$;

CREATE OR REPLACE FUNCTION public.pay_installment(p_part uuid, p_amount numeric, p_method text, p_note text DEFAULT NULL::text, p_id uuid DEFAULT gen_random_uuid(), p_local_id text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_part public.installment_parts;
    v_plan public.installment_plans;
    v_paid numeric;
    v_cash uuid;
    v_left numeric;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    select * into v_part from public.installment_parts where id = p_part for update;
    if v_part.id is null then
        raise exception 'القسط مش موجود.' using errcode = '22023';
    end if;
    if not public.is_shop_member(v_part.shop_id) then
        raise exception 'المحل ده مش بتاعك.' using errcode = '42501';
    end if;

    -- A retry with the same id returns the same payment and writes nothing twice.
    -- Only this shop's payments can answer here.
    if exists (
        select 1 from public.installment_payments
        where id = p_id and shop_id = v_part.shop_id
    ) then
        return p_id;
    end if;

    if p_amount <= 0 then
        raise exception 'المبلغ لازم يكون أكبر من صفر.' using errcode = '22023';
    end if;

    select coalesce(sum(amount), 0) into v_paid from public.installment_payments where part_id = p_part;
    v_left := round((v_part.amount - v_paid) * 100) / 100;
    -- A part that is already settled says so; «the amount is bigger than what is
    -- left» is only true when something is actually left.
    if v_left <= 0.005 then
        raise exception 'القسط ده خلص خلاص.' using errcode = '22023';
    end if;
    if round(p_amount * 100) > round(v_left * 100) then
        raise exception 'المبلغ أكبر من المتبقي على القسط (%)', round(v_left, 2)::numeric(12,2) using errcode = '22023';
    end if;

    -- The money box row first: a payment that is not in the box is not a payment.
    insert into public.cash_entries (shop_id, kind, amount, note)
    values (v_part.shop_id, 'installment', p_amount, coalesce(p_note, 'قسط'))
    returning id into v_cash;

    insert into public.installment_payments (id, shop_id, plan_id, part_id, amount, method, cash_ref, note, local_id)
    values (p_id, v_part.shop_id, v_part.plan_id, p_part, p_amount, p_method, v_cash, p_note, p_local_id)
    on conflict (id) do nothing;

    select * into v_plan from public.installment_plans where id = v_part.plan_id;
    select round((v_plan.total - v_plan.down_payment - coalesce(sum(amount), 0)) * 100) / 100
      into v_left
      from public.installment_payments where plan_id = v_plan.id;
    if v_left <= 0 then
        update public.installment_plans set status = 'done' where id = v_plan.id;
    end if;

    return p_id;
end $function$;

CREATE OR REPLACE FUNCTION public.cancel_installment(p_plan uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_plan public.installment_plans;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    select * into v_plan from public.installment_plans where id = p_plan for update;
    if v_plan.id is null then
        raise exception 'العقد مش موجود.' using errcode = '22023';
    end if;
    if not public.is_shop_owner(v_plan.shop_id) then
        raise exception 'إلغاء العقد من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;
    if v_plan.status = 'cancelled' then
        raise exception 'العقد ده ملغي خلاص.' using errcode = '22023';
    end if;
    if v_plan.status = 'done' then
        raise exception 'العقد ده خلص خلاص، مفيش حاجة تتلغي.' using errcode = '22023';
    end if;

    update public.installment_plans set status = 'cancelled' where id = v_plan.id;
    return v_plan.id;
end $function$;

CREATE OR REPLACE FUNCTION public.defer_installment_part(p_part uuid, p_due_on date, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_shop uuid;
    v_seq int;
    v_plan uuid;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    select shop_id, plan_id, seq into v_shop, v_plan, v_seq from public.installment_parts where id = p_part;
    if v_shop is null then
        raise exception 'القسط مش موجود.' using errcode = '22023';
    end if;
    if not public.is_shop_owner(v_shop) then
        raise exception 'تأجيل القسط لصاحب المحل.' using errcode = '42501';
    end if;
    if p_due_on < (now() at time zone 'Africa/Cairo')::date then
        raise exception 'مينفعش التأجيل لتاريخ فات.' using errcode = '22023';
    end if;
    update public.installment_parts set due_on = p_due_on where id = p_part;
    -- The reason is kept where the rest of the notes live.
    insert into public.message_log (shop_id, kind, body, state, ref_table, ref_id)
    values (v_shop, 'manual', coalesce(p_note, 'تأجيل قسط'), 'copied', 'installment_parts', p_part);
end $function$;

CREATE OR REPLACE FUNCTION public.installments_due(p_shop uuid, p_from date, p_to date)
 RETURNS TABLE(plan_id uuid, part_id uuid, customer_id uuid, customer_name text, customer_phone text, due_on date, amount numeric, paid numeric, late boolean, customer_archived boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    if not public.is_shop_owner(p_shop) then
        raise exception 'مش من صلاحيتك.' using errcode = '42501';
    end if;
    return query
        select pl.id, pt.id, c.id, c.name, c.phone, pt.due_on, pt.amount,
               coalesce((select sum(p.amount) from public.installment_payments p where p.part_id = pt.id), 0)::numeric,
               pt.due_on < (now() at time zone 'Africa/Cairo')::date,
               (c.archived_at is not null)
        from public.installment_parts pt
        join public.installment_plans pl on pl.id = pt.plan_id
        join public.customers c on c.id = pl.customer_id
        where pl.shop_id = p_shop
          and pl.status = 'open'
          and pt.due_on between p_from and p_to
          and coalesce((select sum(p.amount) from public.installment_payments p where p.part_id = pt.id), 0) < pt.amount
        order by pt.due_on;
end $function$;

CREATE OR REPLACE FUNCTION public.shop_month_report(p_shop uuid, p_month text DEFAULT NULL::text)
 RETURNS TABLE(day text, sales numeric, sales_net numeric, cash_in numeric, cash_out numeric, net numeric, invoices bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_start date;
    v_end date;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    if p_shop is null then
        raise exception 'مفيش محل.' using errcode = '22023';
    end if;
    if not public.is_shop_owner(p_shop) then
        raise exception 'مش من صلاحيتك.' using errcode = '42501';
    end if;

    if p_month is null or btrim(p_month) = '' then
        v_start := date_trunc('month', (now() at time zone 'Africa/Cairo'))::date;
    else
        if p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
            raise exception 'الشهر لازم يكون بالشكل ٢٠٢٦-١٢.' using errcode = '22023';
        end if;
        v_start := (btrim(p_month) || '-01')::date;
    end if;
    v_end := (v_start + interval '1 month')::date;

    return query
    with cash as (
        select
            (c.occurred_at at time zone 'Africa/Cairo')::date as d,
            sum(case when c.amount > 0 then c.amount else 0 end)::numeric as cash_in,
            sum(case when c.amount < 0 then -c.amount else 0 end)::numeric as cash_out,
            sum(c.amount)::numeric as net
        from public.cash_entries c
        where c.shop_id = p_shop
          and (c.occurred_at at time zone 'Africa/Cairo')::date >= v_start
          and (c.occurred_at at time zone 'Africa/Cairo')::date < v_end
        group by 1
    ),
    bills as (
        select
            (coalesce(i.issued_at, i.created_at) at time zone 'Africa/Cairo')::date as d,
            sum(i.total)::numeric as sales,
            sum(case when i.status::text in ('void', 'reversed', 'cancelled', 'canceled') then 0 else i.total end)::numeric as sales_net,
            count(*)::bigint as invoices
        from public.invoices i
        where i.shop_id = p_shop
          and coalesce(i.issued_at, i.created_at) is not null
          and (coalesce(i.issued_at, i.created_at) at time zone 'Africa/Cairo')::date >= v_start
          and (coalesce(i.issued_at, i.created_at) at time zone 'Africa/Cairo')::date < v_end
        group by 1
    ),
    days as (
        select
            coalesce(cash.d, bills.d) as d,
            coalesce(bills.sales, 0)::numeric as sales,
            coalesce(bills.sales_net, 0)::numeric as sales_net,
            coalesce(cash.cash_in, 0)::numeric as cash_in,
            coalesce(cash.cash_out, 0)::numeric as cash_out,
            coalesce(cash.net, 0)::numeric as net,
            coalesce(bills.invoices, 0)::bigint as invoices
        from cash
        full join bills on bills.d = cash.d
    )
    select to_char(days.d, 'YYYY-MM-DD'), days.sales, days.sales_net, days.cash_in, days.cash_out, days.net, days.invoices
    from days
    order by days.d;

    -- The month in one row. The screen reads this one for «صافي الشهر», so it
    -- never adds the days up itself.
    return query
    with cash as (
        select
            sum(case when c.amount > 0 then c.amount else 0 end)::numeric as cash_in,
            sum(case when c.amount < 0 then -c.amount else 0 end)::numeric as cash_out,
            sum(c.amount)::numeric as net
        from public.cash_entries c
        where c.shop_id = p_shop
          and (c.occurred_at at time zone 'Africa/Cairo')::date >= v_start
          and (c.occurred_at at time zone 'Africa/Cairo')::date < v_end
    ),
    bills as (
        select
            sum(i.total)::numeric as sales,
            sum(case when i.status::text in ('void', 'reversed', 'cancelled', 'canceled') then 0 else i.total end)::numeric as sales_net,
            count(*)::bigint as invoices
        from public.invoices i
        where i.shop_id = p_shop
          and coalesce(i.issued_at, i.created_at) is not null
          and (coalesce(i.issued_at, i.created_at) at time zone 'Africa/Cairo')::date >= v_start
          and (coalesce(i.issued_at, i.created_at) at time zone 'Africa/Cairo')::date < v_end
    )
    select
        'total',
        coalesce(bills.sales, 0)::numeric,
        coalesce(bills.sales_net, 0)::numeric,
        coalesce(cash.cash_in, 0)::numeric,
        coalesce(cash.cash_out, 0)::numeric,
        coalesce(cash.net, 0)::numeric,
        coalesce(bills.invoices, 0)::bigint
    from cash, bills;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_item(p_shop uuid, p_name text, p_price numeric, p_qty integer DEFAULT 0, p_sku text DEFAULT NULL::text, p_min_qty integer DEFAULT 0, p_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_uid uuid := (select auth.uid());
    v_id uuid;
    v_name text := trim(coalesce(p_name, ''));
    v_qty integer := coalesce(p_qty, 0);
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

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

CREATE OR REPLACE FUNCTION public.adjust_item(p_item uuid, p_new_qty integer, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_uid uuid := (select auth.uid());
    v_item public.inventory_items;
    v_before integer;
    v_delta integer;
    v_reason text;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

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

CREATE OR REPLACE FUNCTION public.shop_note_mark_done(p_note uuid)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_shop uuid;
    v_visibility text;
    v_done timestamptz;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    select n.shop_id, n.visibility, n.done_at
      into v_shop, v_visibility, v_done
      from public.shop_notes n
     where n.id = p_note;

    if v_shop is null then
        raise exception 'الملاحظة دي مش موجودة.' using errcode = 'P0002';
    end if;

    if not public.is_shop_member(v_shop) then
        raise exception 'الحساب اللي داخل بيه مش عضو في المحل ده.' using errcode = '42501';
    end if;

    if v_visibility is distinct from 'cashier' then
        raise exception 'الملاحظة دي مش موجّهة للكاشير.' using errcode = '42501';
    end if;

    -- Already closed: the answer is the day it was closed, not an error.
    if v_done is not null then
        return v_done;
    end if;

    update public.shop_notes
       set done_at = now()
     where id = p_note
       and done_at is null
    returning done_at into v_done;

    return v_done;
end;
$function$;

CREATE OR REPLACE FUNCTION public.read_shop_books(p_shop uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_owner boolean;
    v_self uuid;
    v_settings jsonb;
    v_staff jsonb;
    v_punches jsonb;
    v_suppliers jsonb := '[]';
    v_supplier_docs jsonb := '[]';
    v_staff_docs jsonb := '[]';
    v_messages jsonb := '[]';
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    if auth.uid() is null or public.is_shop_member(p_shop) is not true then
        raise exception 'الحساب ده مش عضو في المحل.' using errcode='42501';
    end if;
    v_owner := public.is_shop_owner(p_shop) is true;
    v_self := public.shop_book_own_staff(p_shop);
    select jsonb_strip_nulls(jsonb_build_object(
        'pointsPerEgp',s.points_per_egp,'pointValueEgp',s.point_value_egp,'stampsForFree',s.stamps_for_free,
        'stampMinEgp',s.stamp_min_egp,'invoiceFooter',b.invoice_footer,
        'template',case when v_owner then s.message_template else null end,
        'messageCostEgp',case when v_owner then s.message_cost_egp else null end)) into v_settings
    from public.shops s left join public.shop_book_settings b on b.shop_id=s.id where s.id=p_shop;

    select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'phone',coalesce(s.phone,''),'job',s.job,'active',s.active,
        'shiftStart',to_char(s.shift_start,'HH24:MI'),'shiftEnd',to_char(s.shift_end,'HH24:MI')) order by s.name,s.id) into v_staff
    from public.staff s where s.shop_id=p_shop and (v_owner or s.id=v_self);

    select jsonb_agg(jsonb_build_object('id',a.id,'s',a.staff_id,'d',a.work_date,
        'i',extract(hour from a.check_in_at at time zone 'Africa/Cairo')::int*60+extract(minute from a.check_in_at at time zone 'Africa/Cairo')::int,
        'o',extract(hour from a.check_out_at at time zone 'Africa/Cairo')::int*60+extract(minute from a.check_out_at at time zone 'Africa/Cairo')::int,
        'by',coalesce((select max(m.display_name) from public.shop_members m where m.shop_id=p_shop and m.user_id=coalesce(a.edited_by,a.created_by)),'')) order by a.work_date desc,a.id) into v_punches
    from public.attendance a where a.shop_id=p_shop and (v_owner or a.staff_id=v_self);

    if v_owner then
        -- The carried balance is the supplier's opening document, which the
        -- schema already defines. It is not a movement, so it stays out of docs.
        select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'phone',coalesce(s.phone,''),'kind',coalesce(s.kind,''),'note',coalesce(s.note,''),
            'open',coalesce((select sum(d.amount) from public.supplier_docs d where d.shop_id=s.shop_id and d.supplier_id=s.id
                and d.kind::text=public.shop_book_doc_label('supplier_doc_kind','opening')),0),
            'createdAt',extract(epoch from s.created_at)*1000) order by s.created_at desc,s.id) into v_suppliers
        from public.suppliers s
        where s.shop_id=p_shop and s.archived_at is null;

        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',d.id,'supplierId',d.supplier_id,'kind',case when d.kind::text=public.shop_book_doc_label('supplier_doc_kind','invoice') then 'invoice' else d.kind::text end,
            'amount',d.amount,'at',extract(epoch from d.occurred_at)*1000,
            'dueAt',extract(epoch from (d.due_at::timestamp at time zone 'Africa/Cairo'))*1000,'note',coalesce(d.note,''),
            'by',coalesce((select max(m.display_name) from public.shop_members m where m.shop_id=p_shop and m.user_id=d.created_by),''),
            'cashRef',(select c.id from public.cash_entries c where c.shop_id=p_shop and c.supplier_doc_id=d.id and c.reverses_id is null order by c.occurred_at limit 1))) order by d.occurred_at desc,d.id) into v_supplier_docs
        from public.supplier_docs d join public.suppliers s on s.id=d.supplier_id and s.shop_id=d.shop_id
        where d.shop_id=p_shop and s.archived_at is null
          and d.kind::text <> public.shop_book_doc_label('supplier_doc_kind','opening');

        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',d.id,'staffId',d.staff_id,'kind',d.kind,'amount',d.amount,
            'at',extract(epoch from d.occurred_at)*1000,'month',to_char(d.month,'YYYY-MM'),'note',coalesce(d.note,''),
            'by',coalesce((select max(m.display_name) from public.shop_members m where m.shop_id=p_shop and m.user_id=d.created_by),''),
            'cashRef',(select c.id from public.cash_entries c where c.shop_id=p_shop and c.staff_doc_id=d.id and c.reverses_id is null order by c.occurred_at limit 1))) order by d.occurred_at desc,d.id) into v_staff_docs
        from public.staff_docs d where d.shop_id=p_shop;

        select jsonb_agg(jsonb_build_object('id',l.id,'at',extract(epoch from l.created_at)*1000,'templateId',d.template_id,'label',d.label,
            'count',d.recipients,'names',d.names,'text',l.body,'cost',d.estimated_cost,'by',d.author_name) order by l.created_at desc,l.id) into v_messages
        from public.message_log l join public.shop_book_message_details d on d.message_id=l.id and d.shop_id=l.shop_id where l.shop_id=p_shop;
    end if;

    return jsonb_build_object('settings',coalesce(v_settings,'{}'),'staff',coalesce(v_staff,'[]'),'mineStaffId',v_self,
        'partners',jsonb_build_object('suppliers',coalesce(v_suppliers,'[]'),'docs',coalesce(v_supplier_docs,'[]')),
        'punches',coalesce(v_punches,'[]'),'docs',coalesce(v_staff_docs,'[]'),'messages',coalesce(v_messages,'[]'));
end;
$function$;

CREATE OR REPLACE FUNCTION public.replay_shop_book(p_shop uuid, p_id uuid, p_source text, p_import boolean, p_action jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_uid uuid := auth.uid();
    v_kind text := p_action->>'type';
    v_row jsonb := p_action->'row';
    v_staff jsonb := p_action->'staff';
    v_patch jsonb := p_action->'patch';
    v_owner boolean;
    v_prev public.shop_book_receipts;
    v_target uuid;
    v_person uuid;
    v_related uuid;
    v_at timestamptz;
    v_day date;
    v_amount numeric;
    v_in integer;
    v_out integer;
    v_phone text;
    v_mode text;
    v_matches uuid[];
    v_body text;
    v_kind_label text;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    if v_uid is null or public.is_shop_member(p_shop) is not true then
        raise exception 'الحساب ده مش عضو في المحل.' using errcode = '42501';
    end if;
    if p_id is null or p_import is null or p_source is null or length(p_source) not between 1 and 120
       or v_kind is null or v_kind not in ('supplier','supplier_doc','staff_doc','punch','message','settings') then
        raise exception 'عملية السجل مش صحيحة.' using errcode = '22023';
    end if;
    v_owner := public.is_shop_owner(p_shop) is true;
    if not v_owner and (v_kind <> 'punch' or p_import or p_action->>'mode' not in ('in','out')) then
        raise exception 'العملية دي لصاحب المحل بس.' using errcode = '42501';
    end if;
    -- Serializes replay and dependent writes within each shop, including two
    -- tabs replaying the same legacy row under different fresh operation IDs.
    perform pg_advisory_xact_lock(hashtextextended('shop-book:' || p_shop::text, 0));
    select * into v_prev from public.shop_book_receipts where id=p_id
        or (shop_id=p_shop and kind=v_kind and source_id=p_source and imported=p_import)
    order by (id=p_id) desc limit 1;
    if found then
        if v_prev.shop_id <> p_shop or v_prev.kind <> v_kind or v_prev.source_id <> p_source or v_prev.imported <> p_import
           or (v_prev.actor <> v_uid and (not p_import or not v_owner))
           or v_prev.request_hash <> sha256(convert_to(p_action::text,'UTF8')) then
            raise exception 'الصف ده اتسجل قبل كده بس ببيانات مختلفة. راجعه قبل ما تسجله تاني.' using errcode = '22023';
        end if;
        return v_prev.object_id;
    end if;
    if v_kind in ('staff_doc','punch') then
        if coalesce(v_staff->>'id', '') ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
            select id into v_person from public.staff where shop_id=p_shop and id=(v_staff->>'id')::uuid;
        end if;
        if v_owner and p_import and v_person is null then
            v_phone := public.shop_book_phone(v_staff->>'phone');
            if v_phone <> '' then
                select array_agg(id) into v_matches from public.staff where shop_id=p_shop and public.shop_book_phone(phone)=v_phone;
                if cardinality(v_matches)=1 then v_person := v_matches[1]; end if;
            end if;
        end if;
        if v_person is null then
            raise exception 'الموظف مش مرتبط بسجل واحد في المحل على السيرفر.' using errcode = '22023';
        end if;
    end if;

    case v_kind
    when 'settings' then
        update public.shops set
            points_per_egp = case when p_import then points_per_egp else coalesce((v_patch->>'pointsPerEgp')::numeric,points_per_egp) end,
            point_value_egp = case when p_import then point_value_egp else coalesce((v_patch->>'pointValueEgp')::numeric,point_value_egp) end,
            stamp_min_egp = case when p_import then stamp_min_egp else coalesce((v_patch->>'stampMinEgp')::numeric,stamp_min_egp) end,
            stamps_for_free = case when p_import then stamps_for_free else coalesce((v_patch->>'stampsForFree')::smallint,stamps_for_free) end,
            message_template = case when p_import then coalesce(message_template,v_patch->>'template') else coalesce(v_patch->>'template',message_template) end,
            message_cost_egp = case when p_import then message_cost_egp else coalesce((v_patch->>'messageCostEgp')::numeric,message_cost_egp) end
        where id=p_shop;
        insert into public.shop_book_settings as s (shop_id,invoice_footer) values (p_shop,v_patch->>'invoiceFooter')
        on conflict (shop_id) do update set invoice_footer=case when p_import then coalesce(s.invoice_footer,excluded.invoice_footer) else coalesce(excluded.invoice_footer,s.invoice_footer) end;
        v_target := p_shop;
    when 'message' then
        v_body := nullif(btrim(v_row->>'text'),'');
        if v_body is null then raise exception 'نص الرسالة فاضي.' using errcode='22023'; end if;
        -- The text goes where the shared log keeps message text; the recipients
        -- and the estimated cost stay in the owner-only extension.
        insert into public.message_log(shop_id,kind,body,state,created_by,created_at)
        values (p_shop,'manual',v_body,'copied',v_uid,to_timestamp((v_row->>'at')::numeric/1000)) returning id into v_target;
        insert into public.shop_book_message_details(message_id,shop_id,template_id,label,recipients,names,estimated_cost,author_name)
        values (v_target,p_shop,coalesce(v_row->>'templateId',''),coalesce(v_row->>'label',''),(v_row->>'count')::int,coalesce(v_row->'names','[]'),(v_row->>'cost')::numeric,coalesce(v_row->>'by',''));
    when 'supplier' then
        if length(btrim(coalesce(v_row->>'name',''))) < 2 then raise exception 'اكتب اسم المورد.' using errcode='22023'; end if;
        v_phone := public.shop_book_phone(v_row->>'phone');
        -- A second ledger for the same supplier is not an import. Never guess
        -- which existing supplier or historical balance should be updated.
        if p_import and exists (select from public.suppliers s where s.shop_id=p_shop and
            ((v_phone <> '' and public.shop_book_phone(s.phone)=v_phone) or lower(btrim(s.name))=lower(btrim(v_row->>'name')))) then
            raise exception 'في مورد مشابه على السيرفر. راجع المورد والرصيد قبل الترحيل.' using errcode='22023';
        end if;
        insert into public.suppliers (shop_id,name,phone,kind,note,created_by,created_at)
        values (p_shop,btrim(v_row->>'name'),nullif(btrim(coalesce(v_row->>'phone','')),''),v_row->>'kind',v_row->>'note',v_uid,
            case when p_import then to_timestamp((v_row->>'createdAt')::numeric/1000) else now() end) returning id into v_target;
        -- The debt the device carried from rows it had already trimmed is the
        -- same thing the schema calls an opening document.
        if p_import and coalesce((v_row->>'open')::numeric,0) <> 0 then
            v_amount := round((v_row->>'open')::numeric,2);
            if v_amount < 0 then
                raise exception 'المورد عليه رصيد دائن على الجهاز، ومفيش سند افتتاحي بالسالب. راجعه قبل الترحيل.' using errcode='22023';
            end if;
            insert into public.supplier_docs(shop_id,supplier_id,kind,amount,note,occurred_at,created_by)
            values(p_shop,v_target,public.shop_book_doc_label('supplier_doc_kind','opening')::public.supplier_doc_kind,v_amount,
                'رصيد افتتاحي من دفتر الجهاز',to_timestamp((v_row->>'createdAt')::numeric/1000),v_uid);
        end if;
    when 'supplier_doc' then
        if p_import then
            select object_id into v_related from public.shop_book_receipts where shop_id=p_shop and kind='supplier' and source_id=v_row->>'supplierId' and imported;
        else
            v_related := (v_row->>'supplierId')::uuid;
        end if;
        if not exists(select from public.suppliers where id=v_related and shop_id=p_shop and archived_at is null) then
            raise exception 'المورد مش متسجل في المحل على السيرفر.' using errcode='22023';
        end if;
        v_amount := round((v_row->>'amount')::numeric,2);
        v_kind_label := public.shop_book_doc_label('supplier_doc_kind', coalesce(v_row->>'kind',''));
        if v_amount is null or v_amount::text in ('NaN','Infinity','-Infinity') or v_amount<=0
           or coalesce(v_row->>'kind','') not in ('invoice','payment') or v_kind_label is null then
            raise exception 'مستند المورد أو المبلغ مش صحيح.' using errcode='22023';
        end if;
        if not p_import and v_row->>'kind'='payment' and v_amount > (
            coalesce((select sum(case when kind::text=public.shop_book_doc_label('supplier_doc_kind','payment') then -amount else amount end)
                      from public.supplier_docs where shop_id=p_shop and supplier_id=v_related),0)
        ) then
            raise exception 'الدفعة أكبر من المستحق الموجود على السيرفر.' using errcode='22023';
        end if;
        insert into public.supplier_docs (shop_id,supplier_id,kind,amount,due_at,note,occurred_at,created_by)
        values(p_shop,v_related,v_kind_label::public.supplier_doc_kind,v_amount,
            case when v_row ? 'dueAt' then (to_timestamp((v_row->>'dueAt')::numeric/1000) at time zone 'Africa/Cairo')::date end,
            nullif(btrim(coalesce(v_row->>'note','')),''),to_timestamp((v_row->>'at')::numeric/1000),v_uid) returning id into v_target;
        if not p_import and v_row->>'kind'='payment' then
            insert into public.cash_entries(shop_id,kind,amount,note,created_by,supplier_doc_id,local_id)
            values(p_shop,'supplier',-v_amount,coalesce(nullif(btrim(v_row->>'note'),''),'دفعة مورد'),v_uid,v_target,'book:'||p_id::text);
        end if;
    when 'staff_doc' then
        v_amount := round((v_row->>'amount')::numeric,2);
        if v_amount is null or v_amount::text in ('NaN','Infinity','-Infinity') or v_amount<=0
           or coalesce(v_row->>'month','') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or coalesce(v_row->>'kind','') not in ('salary','advance','deduction') then
            raise exception 'مستند المرتب أو الشهر أو المبلغ مش صحيح.' using errcode='22023';
        end if;
        v_kind_label := public.shop_book_doc_label('staff_doc_kind', v_row->>'kind');
        if v_kind_label is null then raise exception 'نوع سند الموظف مش معروف على السيرفر.' using errcode='22023'; end if;
        v_day := ((v_row->>'month')||'-01')::date;
        if not p_import and v_row->>'kind'='salary' and exists (select from public.staff_docs where shop_id=p_shop and staff_id=v_person and month=v_day and kind::text=public.shop_book_doc_label('staff_doc_kind','salary')) then
            raise exception 'في سند راتب للشهر ده على السيرفر بالفعل. راجع السندات قبل ما تسجل قيد تاني.' using errcode='22023';
        end if;
        if p_import and exists (select from public.staff_docs where shop_id=p_shop and staff_id=v_person and month=v_day
                and kind::text=v_kind_label and amount=v_amount and date_trunc('minute',occurred_at)=date_trunc('minute',to_timestamp((v_row->>'at')::numeric/1000))) then
            raise exception 'في سند مطابق على السيرفر من غير مفتاح ترحيل. راجعه قبل التسجيل.' using errcode='22023';
        end if;
        insert into public.staff_docs(shop_id,staff_id,kind,amount,month,note,occurred_at,created_by)
        values(p_shop,v_person,v_kind_label::public.staff_doc_kind,v_amount,v_day,
            nullif(btrim(coalesce(v_row->>'note','')),''),to_timestamp((v_row->>'at')::numeric/1000),v_uid) returning id into v_target;
        -- A deduction lowers what the month still owes; it takes nothing out of
        -- the drawer, so it gets no cash row.
        if not p_import and v_row->>'kind' in ('salary','advance') then
            insert into public.cash_entries(shop_id,kind,amount,note,created_by,staff_doc_id,local_id)
            values(p_shop,public.shop_book_doc_label('cash_kind',v_row->>'kind')::public.cash_kind,-v_amount,coalesce(nullif(btrim(v_row->>'note'),''),'سند موظف'),v_uid,v_target,'book:'||p_id::text);
        end if;
    when 'punch' then
        v_mode := p_action->>'mode';
        if v_mode is null or v_mode not in ('in','out','edit','import') or (p_import <> (v_mode='import')) then
            raise exception 'نوع تسجيل الحضور مش صحيح.' using errcode='22023';
        end if;
        if not v_owner and public.shop_book_own_staff(p_shop) is distinct from v_person then
            raise exception 'الحساب ده مسموح له يسجل حضوره هو بس.' using errcode='42501';
        end if;
        v_day := (v_row->>'d')::date;
        v_in := (v_row->>'i')::integer;
        v_out := (v_row->>'o')::integer;
        if v_day is null or v_day > (now() at time zone 'Africa/Cairo')::date or v_in is null or v_in not between 0 and 1439
           or (v_out is not null and (v_out not between 0 and 1439 or v_out <= v_in))
           or (v_mode='in' and v_out is not null) or (v_mode='out' and v_out is null) then
            raise exception 'ميعاد الحضور أو الانصراف مش صحيح.' using errcode='22023';
        end if;
        v_at := (v_day + make_interval(mins => v_in)) at time zone 'Africa/Cairo';
        select a.id into v_target from public.attendance a where a.shop_id=p_shop and a.staff_id=v_person and a.work_date=v_day for update;
        if v_mode='out' then
            if v_target is null then raise exception 'مفيش حضور متسجل لليوم ده.' using errcode='22023'; end if;
            update public.attendance set check_out_at=(v_day + make_interval(mins => v_out)) at time zone 'Africa/Cairo', edited_by=v_uid, edited_at=now()
            where id=v_target and check_out_at is null and date_trunc('minute',check_in_at)=v_at;
            if not found then raise exception 'الحضور أو الانصراف اتغير على السيرفر. اقرأ السجل تاني.' using errcode='22023'; end if;
        elsif v_mode='edit' and v_target is not null then
            update public.attendance set check_in_at=v_at, check_out_at=(v_day + make_interval(mins => v_out)) at time zone 'Africa/Cairo', edited_by=v_uid, edited_at=now() where id=v_target;
        elsif v_target is null then
            insert into public.attendance (shop_id,staff_id,work_date,check_in_at,check_out_at,created_by)
            values(p_shop,v_person,v_day,v_at,(v_day + make_interval(mins => v_out)) at time zone 'Africa/Cairo',v_uid) returning id into v_target;
        elsif v_mode='import' and exists (select from public.attendance where id=v_target and date_trunc('minute',check_in_at)=v_at and date_trunc('minute',check_out_at) is not distinct from ((v_day + make_interval(mins => v_out)) at time zone 'Africa/Cairo')) then
            null; -- Existing identical data needs no second row.
        else
            raise exception 'فيه حضور متسجل لليوم ده. راجع سجل السيرفر من غير ما نمسحه أو نبدله.' using errcode='22023';
        end if;
    end case;
    insert into public.shop_book_receipts(id,shop_id,actor,kind,source_id,imported,object_id,request_hash)
    values(p_id,p_shop,v_uid,v_kind,p_source,p_import,v_target,sha256(convert_to(p_action::text,'UTF8')));
    return v_target;
end;
$function$;

CREATE OR REPLACE FUNCTION public.replay_shift_operation(p_id uuid, p_shop uuid, p_action text, p_value numeric, p_shift uuid, p_local_open boolean, p_note text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_uid uuid := auth.uid();
    v_receipt public.shift_operation_receipts;
    v_request jsonb := jsonb_build_array(p_action, p_value, p_shift, p_local_open, p_note);
    v_shift uuid;
    v_expected numeric;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    if v_uid is null or public.is_shop_member(p_shop) is not true then
        raise exception 'الحساب ده مش عضو في المحل.' using errcode = '42501';
    end if;
    if p_id is null or p_action is null or p_action not in ('open', 'close')
       or p_value is null or p_value::text in ('NaN', 'Infinity', '-Infinity') or p_value < 0 then
        raise exception 'عملية الوردية مش صحيحة.' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
    select * into v_receipt from public.shift_operation_receipts where id = p_id;
    if found then
        if v_receipt.shop_id <> p_shop or v_receipt.actor <> v_uid or v_receipt.request <> v_request then
            raise exception 'معرّف عملية الوردية مش مطابق.' using errcode = '22023';
        end if;
        return v_receipt.shift_id;
    end if;
    if p_action = 'open' then
        v_shift := public.open_shift(p_shop => p_shop, p_float => p_value, p_staff => null::uuid);
    else
        if p_local_open then
            select r.shift_id into v_shift from public.shift_operation_receipts r
            where r.id = p_shift and r.shop_id = p_shop and r.actor = v_uid and r.action = 'open';
        else
            v_shift := p_shift;
        end if;
        if not exists (select 1 from public.shifts s where s.id = v_shift and s.shop_id = p_shop and s.status::text = 'open' for update) then
            raise exception 'الوردية مش مفتوحة. راجع حالة الفتح قبل القفل.' using errcode = 'P0002';
        end if;
        -- Check immediately before close, after prior queued movements landed.
        -- When offline the form asks for a note because expected is not known.
        if nullif(btrim(p_note), '') is null then
            v_expected := (public.shift_expected(v_shift)->>'expected')::numeric;
            if v_expected is null or round(abs(p_value - v_expected), 2) >= 0.01 then
                raise exception 'في فرق في الوردية. اكتب سببه قبل ما تقفلها.' using errcode = '22023';
            end if;
        end if;
        perform public.close_shift(p_shift => v_shift, p_counted => p_value, p_note => nullif(btrim(p_note), ''));
    end if;
    insert into public.shift_operation_receipts (id, shop_id, actor, action, request, shift_id)
    values (p_id, p_shop, v_uid, p_action, v_request, v_shift);
    return v_shift;
end;
$function$;

CREATE OR REPLACE FUNCTION public.shift_expected(p_shift uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := (select auth.uid());
  v_shift public.shifts;
  v_moves numeric := 0;
  v_expected numeric := 0;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

  if v_uid is null then
    raise exception 'لازم تسجل دخول الأول.' using errcode = '42501';
  end if;
  select * into v_shift from public.shifts where id = p_shift;
  if v_shift.id is null then
    raise exception 'الوردية مش موجودة.' using errcode = 'P0002';
  end if;
  if not private.is_member(v_shift.shop_id) then
    raise exception 'المحل ده مش بتاعك.' using errcode = '42501';
  end if;

  select coalesce(sum(c.amount), 0) into v_moves
  from public.cash_entries c
  where c.shop_id = v_shift.shop_id
    and c.place = 'drawer'
    and c.kind <> 'opening'
    and c.occurred_at >= v_shift.opened_at;

  v_expected := v_shift.opening_float + v_moves;

  return jsonb_build_object(
    'shift_id', p_shift,
    'status', v_shift.status,
    'opened_at', v_shift.opened_at,
    'opening_float', v_shift.opening_float,
    'moves_in_shift', v_moves,
    'expected', v_expected,
    'counted', v_shift.counted_amount,
    'difference', case when v_shift.counted_amount is null then null
                       else v_shift.counted_amount - v_expected end
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.redeem_reward(p_customer uuid, p_reward uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_shop        uuid;
  v_points      integer;
  v_stamps      integer;
  v_cost_points integer;
  v_cost_stamps integer;
  v_name        text;
  v_entry       uuid;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

  select c.shop_id into v_shop
  from public.customers c
  where c.id = p_customer and c.archived_at is null
  for update;

  if v_shop is null then
    raise exception 'العميل مش موجود في محلك.' using errcode = 'P0002';
  end if;

  if (select auth.uid()) is null then
    raise exception 'لازم تسجل دخول الأول.' using errcode = '42501';
  end if;
  if not public.is_shop_member(v_shop) then
    raise exception 'العميل ده مش في محلك.' using errcode = '42501';
  end if;
  if not private.has_role(v_shop, array['owner','cashier']::public.shop_role[]) then
    raise exception 'الاستبدال من صاحب المحل أو الكاشير.' using errcode = '42501';
  end if;

  select r.cost_points, r.cost_stamps, r.name
    into v_cost_points, v_cost_stamps, v_name
  from public.rewards r
  where r.id = p_reward and r.shop_id = v_shop and r.active;

  if v_name is null then
    raise exception 'المكافأة دي مش موجودة.' using errcode = 'P0002';
  end if;

  select coalesce(sum(points), 0)::integer, coalesce(sum(stamps), 0)::integer
    into v_points, v_stamps
  from public.loyalty_entries
  where customer_id = p_customer;

  if v_cost_stamps > 0 and v_stamps < v_cost_stamps then
    raise exception 'الأختام مش كفاية.' using errcode = '22023';
  end if;
  if v_cost_points > 0 and v_points < v_cost_points then
    raise exception 'النقاط مش كفاية.' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.loyalty_entries
    where customer_id = p_customer and kind = 'redeem'
      and reward_id = p_reward
      and occurred_at > now() - interval '2 minutes'
  ) then
    raise exception 'المكافأة دي اتخصمت من دقيقتين.' using errcode = '23505';
  end if;

  insert into public.loyalty_entries
    (shop_id, customer_id, kind, points, stamps, reward_id, reward_name, dedupe_key)
  values
    (v_shop, p_customer, 'redeem', -v_cost_points, -v_cost_stamps,
     p_reward, v_name, 'redeem:' || p_reward::text)
  returning id into v_entry;

  return v_entry;
end;
$function$;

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
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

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
                 left('إرجاع نقاط طلب ' || p_status || coalesce(': ' || nullif(trim(p_note), ''), ''), 200),
                 now(), v_redeem.id, coalesce(auth.uid(), v_redeem.created_by),
                 'order-back:' || v_order.id::text, v_order.id);
            perform set_config('notqa.invoice_reversal', '', true);
        end if;
        update public.orders set points_refunded_at = now() where id = v_order.id;
    end if;
end $function$;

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
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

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
$function$;

CREATE OR REPLACE FUNCTION public.add_zone(p_shop uuid, p_name text, p_fee numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_name text := trim(coalesce(p_name, ''));
    v_fee numeric := coalesce(p_fee, 0);
    v_id uuid;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    if not public.is_shop_owner(p_shop) then
        raise exception 'المناطق من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;
    if length(v_name) < 2 then
        raise exception 'اكتب اسم المنطقة.' using errcode = '22023';
    end if;
    if v_fee < 0 then
        raise exception 'الرسوم مش ممكن تكون بالسالب.' using errcode = '22023';
    end if;
    insert into public.delivery_zones (shop_id, name, fee, active)
    values (p_shop, left(v_name, 60), v_fee, true)
    returning id into v_id;
    return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_zone(p_zone uuid, p_name text, p_fee numeric)
 RETURNS delivery_zones
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_shop uuid;
    v_name text := trim(coalesce(p_name, ''));
    v_fee numeric := coalesce(p_fee, 0);
    v_row public.delivery_zones;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    select z.shop_id into v_shop from public.delivery_zones z where z.id = p_zone;
    if v_shop is null then
        raise exception 'المنطقة دي مش موجودة.' using errcode = '22023';
    end if;
    if not public.is_shop_owner(v_shop) then
        raise exception 'المناطق من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;
    if length(v_name) < 2 then
        raise exception 'اكتب اسم المنطقة.' using errcode = '22023';
    end if;
    if v_fee < 0 then
        raise exception 'الرسوم مش ممكن تكون بالسالب.' using errcode = '22023';
    end if;
    update public.delivery_zones
        set name = left(v_name, 60), fee = v_fee
        where id = p_zone
        returning * into v_row;
    return v_row;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_zone_active(p_zone uuid, p_active boolean)
 RETURNS delivery_zones
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_shop uuid;
    v_row public.delivery_zones;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    select z.shop_id into v_shop from public.delivery_zones z where z.id = p_zone;
    if v_shop is null then
        raise exception 'المنطقة دي مش موجودة.' using errcode = '22023';
    end if;
    if not public.is_shop_owner(v_shop) then
        raise exception 'المناطق من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;
    update public.delivery_zones set active = coalesce(p_active, false) where id = p_zone returning * into v_row;
    return v_row;
end;
$function$;

CREATE OR REPLACE FUNCTION public.queue_add(p_shop uuid, p_name text, p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_day date := public.queue_today();
    v_name text := left(nullif(trim(coalesce(p_name, '')), ''), 40);
    v_phone text := public.queue_phone(p_phone);
    v_number int;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    if not private.has_role(p_shop, array['owner', 'cashier']::public.shop_role[]) then
        raise exception 'إضافة دور من المحل لصاحب المحل والكاشير بس.' using errcode = '42501';
    end if;
    if v_name is null or length(v_name) < 2 then
        return jsonb_build_object('ok', false, 'reason', 'bad_name');
    end if;
    if nullif(trim(coalesce(p_phone, '')), '') is not null and v_phone is null then
        return jsonb_build_object('ok', false, 'reason', 'bad_phone');
    end if;

    perform pg_advisory_xact_lock(hashtext(p_shop::text || ':' || v_day::text));

    select coalesce(max(t.number), 0) + 1 into v_number
    from public.queue_tickets t
    where t.shop_id = p_shop and t.day = v_day;

    insert into public.queue_tickets (shop_id, day, number, token, name, phone)
    values (p_shop, v_day, v_number,
            replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8),
            v_name, v_phone);

    return jsonb_build_object('ok', true, 'number', v_number, 'name', v_name);
end;
$function$;

CREATE OR REPLACE FUNCTION public.queue_call(p_shop uuid, p_ticket uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_ticket public.queue_tickets;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    if not private.has_role(p_shop, array['owner', 'cashier']::public.shop_role[]) then
        raise exception 'نداء الدور لصاحب المحل والكاشير بس.' using errcode = '42501';
    end if;

    update public.queue_tickets
       set status = 'called', called_at = now()
     where id = p_ticket and shop_id = p_shop and day = public.queue_today()
       and status = 'waiting'
    returning * into v_ticket;

    if v_ticket.id is null then
        return jsonb_build_object('ok', false, 'reason', 'not_waiting');
    end if;
    return jsonb_build_object('ok', true, 'number', v_ticket.number, 'name', v_ticket.name);
end;
$function$;

CREATE OR REPLACE FUNCTION public.queue_close(p_shop uuid, p_ticket uuid, p_how text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_how text := coalesce(p_how, '');
    v_ticket public.queue_tickets;
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    if not private.has_role(p_shop, array['owner', 'cashier']::public.shop_role[]) then
        raise exception 'إغلاق الدور لصاحب المحل والكاشير بس.' using errcode = '42501';
    end if;
    if v_how not in ('done', 'no_show', 'cancelled') then
        return jsonb_build_object('ok', false, 'reason', 'bad_how');
    end if;

    update public.queue_tickets
       set status = v_how, closed_at = now(), closed_by = 'shop'
     where id = p_ticket and shop_id = p_shop and day = public.queue_today()
       and status in ('waiting', 'called')
    returning * into v_ticket;

    if v_ticket.id is null then
        return jsonb_build_object('ok', false, 'reason', 'not_open_ticket');
    end if;
    return jsonb_build_object('ok', true, 'status', v_how, 'number', v_ticket.number);
end;
$function$;

CREATE OR REPLACE FUNCTION public.queue_set_open(p_shop uuid, p_open boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
    -- حساب لسه بكلمة سر حد تاني ما بيعملش حاجة من دول.
    if private.must_change_password() then
        raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
    end if;

    if not private.has_role(p_shop, array['owner', 'cashier']::public.shop_role[]) then
        raise exception 'فتح الطابور وقفله لصاحب المحل والكاشير بس.' using errcode = '42501';
    end if;

    insert into public.queue_settings (shop_id, open, updated_at, updated_by)
    values (p_shop, coalesce(p_open, false), now(), auth.uid())
    on conflict (shop_id) do update
        set open = excluded.open, updated_at = now(), updated_by = excluded.updated_by;

    return jsonb_build_object('ok', true, 'open', coalesce(p_open, false));
end;
$function$;
