-- migration-47: invoice numbering — one server-side sequence per shop
--
-- Problem: the POS numbered invoices on the device (INV-0001 from a local
-- counter), so every device started at 1 and two devices could send the same
-- number. The server only generated a number when the client sent none, and
-- that fallback was `count(*) + 1` for the day — two concurrent invoices read
-- the same count and one of them died on invoices_shop_number_key (23505).
--
-- Fix: a per-shop counter row, incremented and read in one atomic statement
-- inside the same transaction as the invoice insert. The counter runs across
-- the whole year (it does not reset daily); the number keeps the date prefix
-- for familiarity: 20261214-004, 20261214-005, 20261215-006.
-- The client's number is ignored; the server's number is authoritative and is
-- returned by create_invoice_v2. Existing invoice numbers are untouched.

-- 1) the counter: one row per shop
create table if not exists public.invoice_counters (
  shop_id     uuid primary key references public.shops(id) on delete cascade,
  last_number bigint not null default 0
);

alter table public.invoice_counters enable row level security;
revoke all on public.invoice_counters from anon, authenticated;

-- seed from what is already there so a shop never restarts at 1
insert into public.invoice_counters (shop_id, last_number)
select i.shop_id,
       greatest(count(*),
                coalesce(max(case when i.number ~ '^[0-9]{8}-[0-9]+$'
                                  then split_part(i.number, '-', 2)::bigint end), 0))
from public.invoices i
group by i.shop_id
on conflict (shop_id) do nothing;

-- 2) the allocator: one statement, atomic, blocks concurrent callers on the row
create or replace function private.next_invoice_number(p_shop uuid)
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_n bigint;
begin
  insert into public.invoice_counters as c (shop_id, last_number)
  values (p_shop, 1)
  on conflict (shop_id) do update set last_number = c.last_number + 1
  returning c.last_number into v_n;
  return to_char(now(), 'YYYYMMDD') || '-' || lpad(v_n::text, 3, '0');
end
$function$;

revoke all on function private.next_invoice_number(uuid) from public, anon, authenticated;

-- 3) create_invoice: only the numbering block changes (7 lines -> 2)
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
  -- الرقم من تسلسل المحل، بيتولّد جوه نفس المعاملة. الرقم الجاي من الجهاز بيتجاهل.
  v_number := private.next_invoice_number(p_shop);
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
$function$;

-- 4) the caller gets the number back without changing create_invoice's signature
create or replace function public.create_invoice_v2(
  p_id uuid, p_shop uuid, p_customer uuid, p_number text, p_discount numeric,
  p_payment_method public.payment_method, p_notes text, p_lines jsonb, p_paid numeric
)
returns table (invoice_id uuid, number text)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_id uuid;
  v_number text;
begin
  v_id := public.create_invoice(p_id, p_shop, p_customer, p_number, p_discount,
                                p_payment_method, p_notes, p_lines, p_paid);
  select i.number into v_number from public.invoices i where i.id = v_id;
  return query select v_id, v_number;
end
$function$;

revoke all on function public.create_invoice_v2(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric) from public;
grant execute on function public.create_invoice_v2(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric) to authenticated;

-- 5) verification (run after applying)
-- 3 concurrent invoices from 3 sessions must return 3 distinct consecutive numbers:
--   begin; select * from public.create_invoice_v2(...); select pg_sleep(4); commit;   -- session A
--   select * from public.create_invoice_v2(...);                                      -- session B (blocks on the counter, then gets the next number)
-- and: select shop_id, number, count(*) from public.invoices group by 1,2 having count(*) > 1;  -- must stay empty
