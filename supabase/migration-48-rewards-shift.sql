-- migration-48: rewards redemption + invoice reversal + shift expected
--
-- 1. reverse_invoice reversed loyalty rows of OTHER invoices: its condition had
--    a fallback `customer_id = ... and dedupe_key = '<customer>:<round(total)>'`,
--    and that key is not unique per invoice — any two invoices of the same
--    customer with the same total shared it. Seen in production: reversing
--    invoice 208f9a8d (85.00) also reversed the 17 points earned by 5d9d2952
--    (85.00). Now it matches on invoice_id only.
-- 2. redeem_reward had no membership check and was not SECURITY DEFINER, so any
--    authenticated caller who knew a customer id could burn that customer's
--    points. It now checks session, shop membership and owner/cashier role.
-- 3. create_invoice_redeem: one call that writes the invoice, redeems the
--    reward and links the redeem row to the invoice, all in one transaction.
--    Idempotent on p_id like create_invoice. reverse_invoice then returns the
--    points automatically because the row carries invoice_id.
-- 4. shift_expected: the exact number close_shift will write, available before
--    closing, so the screen stops showing an all-time drawer total.
--
-- KNOWN DECISION (not changed here): for a partial invoice (paid < total) the
-- points are awarded on the FULL total — create_invoice calls
-- award_invoice(p_customer, v_total), not v_paid. Left as is on purpose; change
-- one argument if the shop wants points on the amount actually paid.

-- 1) reverse_invoice — loyalty reversal by invoice_id only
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
$function$;

-- 2) redeem_reward — membership + role checks, security definer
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

-- 3) create_invoice_redeem — invoice + reward redemption in one transaction
create or replace function public.create_invoice_redeem(
  p_id uuid, p_shop uuid, p_customer uuid, p_number text, p_discount numeric,
  p_payment_method public.payment_method, p_notes text, p_lines jsonb, p_paid numeric,
  p_reward uuid
)
returns table (invoice_id uuid, number text)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_id uuid;
  v_number text;
  v_entry uuid;
begin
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

revoke all on function public.create_invoice_redeem(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric, uuid) from public;
grant execute on function public.create_invoice_redeem(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric, uuid) to authenticated;

-- 4) shift_expected — the same number close_shift writes, before closing
create or replace function public.shift_expected(p_shift uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_shift public.shifts;
  v_moves numeric := 0;
  v_expected numeric := 0;
begin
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

revoke all on function public.shift_expected(uuid) from public;
grant execute on function public.shift_expected(uuid) to authenticated;

-- 5) verification plan (after applying)
-- a) reversal isolation: two invoices for one customer with the same total, each
--    earning points; reverse ONE and check the other invoice's loyalty row is
--    untouched (points sum drops by exactly the reversed invoice's earn).
-- b) redeem: as a member call create_invoice_redeem(..., p_reward) and confirm
--    one redeem row with negative points, invoice_id = the new invoice, and
--    balance = before - cost_points; call it again with the same p_id and get
--    the same number with no second redeem row.
-- c) redeem from a non-member session must fail with 42501.
-- d) shift_expected(open shift) must equal close_shift's expected for the same
--    shift (compare before and after closing).
-- e) partial: create_invoice with p_paid < total -> status 'partial', paid = p_paid;
--    reverse it -> status 'void', paid 0, and only the paid amount reversed in cash.
