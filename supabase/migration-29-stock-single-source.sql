-- migration 29: the shelf is the only count, for the store as well.
--
--   * a product with no shelf item cannot be sold, and is not shown;
--   * a product with nothing on the shelf is not shown at all;
--   * the take is one guarded statement on inventory_items, so the last unit goes
--     to exactly one customer;
--   * the refusal names the item and what is left: «كشكول اختبار: المتاح ٤ بس»;
--   * the product counter follows the shelf instead of being a second ledger;
--   * the per-card order limit is 20 an hour, as decided (the per-shop limit of 30
--     an hour is left alone).
--
-- Safe to run twice.

-- place_order(uuid,text,text,text,jsonb,text)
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
begin
  if p_shop is null then
    raise exception 'المحل مش معروف.' using errcode = '22023';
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

    -- the take itself: one statement, so the row is locked and the shelf count is
    -- re-checked under that lock. Two customers going for the last unit cannot
    -- both win.
    update public.inventory_items it
       set qty = it.qty - v_line.qty
     where it.id = v_item
       and it.shop_id = p_shop
       and it.qty >= v_line.qty
    returning it.qty into v_left;
    if not found then
      select it.qty, it.name into v_left, v_item_name
      from public.inventory_items it where it.id = v_item;
      raise exception '%: المتاح % بس', coalesce(v_item_name, v_title), coalesce(v_left, 0)
        using errcode = '23514', hint = 'OUT_OF_STOCK';
    end if;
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
$function$;

-- ---------- what the customer can see ----------
-- A product with no shelf item, or with nothing left on the shelf, is not shown
-- at all — not shown as "sold out". The count it shows is the shelf's count.
create or replace function public.shop_products(p_shop uuid)
returns table(id uuid, title text, description text, price numeric, image_path text, available boolean, stock integer)
language sql
stable
security definer
set search_path = ''
as $function$
  select p.id, p.title, p.description, p.price, p.image_path, p.available, coalesce(it.qty, 0)
  from public.published_products p
  join public.inventory_items it
    on it.id = p.item_id
   and it.shop_id = p.shop_id
  where p.shop_id = p_shop
    and p.available
    and coalesce(it.qty, 0) > 0
  order by p.sort_order, p.title;
$function$;

revoke all on function public.shop_products(uuid) from public;
grant execute on function public.shop_products(uuid) to anon, authenticated;
