-- migration 30: two shapes the tables actually enforce.
--
--   1. A loyalty reversal is kind 'undo', with points and stamps negative and the
--      amount at zero: loyalty_entries forbids a negative amount, demands a
--      positive one for 'earn', and demands a reverses_id for 'undo'.
--   2. The cash row of a counter sale points at its inventory move
--      (stock_move_id), when the invoice made exactly one move. A multi-line
--      invoice has several moves and one column cannot hold them; the invoice_id
--      on inventory_moves is what covers that case.
--
-- Safe to run twice.

-- create_invoice(uuid,uuid,uuid,text,numeric,payment_method,text,jsonb,numeric)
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
  where x.item_id is not null;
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
$function$;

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

    update public.invoices set status = v_status, paid = 0 where id = p_invoice;

    return jsonb_build_object('ok', true, 'cash', v_cash, 'loyalty', v_loyalty, 'stock', v_stock, 'status', v_status);
end;
$function$;

revoke all on function public.reverse_invoice(uuid, text) from public;
grant execute on function public.reverse_invoice(uuid, text) to authenticated;
