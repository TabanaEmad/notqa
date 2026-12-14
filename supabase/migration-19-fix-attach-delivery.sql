-- migration 19: a delivery order that is actually a delivery.
--
-- The bug, seen on the test shop: attach_delivery stored the address, the zone,
-- the slot and the payment method, and left fulfillment = 'pickup', delivery_fee = 0
-- and total = the goods only. The customer was quoted 65 (50 goods + 15 delivery)
-- and the order was saved as 50 with free delivery, so the fee never reached the
-- order, the courier's cash, or the day's report.
--
-- The fix keeps one calculation, not two: this function asks quote_order for the
-- money — the same function the customer's screen asks — and writes what it answers.
-- Nothing here computes a fee, a discount or a total of its own.
--
-- ⚠ This replaces attach_delivery. The definition deployed today is not in this
-- repo, so this file rebuilds it from its observed behaviour (the card check, the
-- payment-method check, the token that stays the same on a second call, and the
-- «حجز للاستلام» event). Compare it with the current definition before running it.

create or replace function public.attach_delivery(
    p_order uuid,
    p_shop uuid,
    p_code text,
    p_address text default null,
    p_zone uuid default null,
    p_slot_date date default null,
    p_slot_window text default null,
    p_pay_method text default null,
    p_points integer default 0
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_order public.orders%rowtype;
    v_shop public.shops%rowtype;
    v_customer uuid;
    v_token text;
    v_lines jsonb;
    v_quote record;
    v_method text := nullif(trim(coalesce(p_pay_method, '')), '');
begin
    select * into v_order from public.orders o where o.id = p_order for update;
    if v_order.id is null then
        raise exception 'الطلب مش موجود.' using errcode = '22023';
    end if;
    if v_order.shop_id <> p_shop then
        raise exception 'الطلب مش في المحل ده.' using errcode = '42501';
    end if;

    -- The card is the identity: the order has to belong to the customer holding it.
    select c.id into v_customer
    from public.customers c
    where c.shop_id = p_shop
      and c.code = upper(trim(coalesce(p_code, '')))
      and c.archived_at is null;
    if v_customer is null or v_order.customer_id is distinct from v_customer then
        raise exception 'الطلب ده مش بتاع الكود ده.' using errcode = '42501';
    end if;

    select * into v_shop from public.shops s where s.id = p_shop;
    if not coalesce(v_shop.delivery_enabled, false) then
        raise exception 'التوصيل مقفول في المحل ده دلوقتي.' using errcode = '22023';
    end if;

    if v_method is not null and v_method not in ('cod', 'instapay', 'wallet') then
        raise exception 'طريقة الدفع مش معروفة.' using errcode = '22023';
    end if;

    -- The order's own lines, in the shape quote_order takes.
    select jsonb_agg(jsonb_build_object('product_id', line ->> 'product_id', 'qty', (line ->> 'qty')::int))
      into v_lines
    from jsonb_array_elements(coalesce(v_order.lines, '[]'::jsonb)) as line;

    -- One calculation for the quote and the order.
    select * into v_quote
    from public.quote_order(p_shop, p_code, coalesce(v_lines, '[]'::jsonb), p_zone, greatest(coalesce(p_points, 0), 0));

    v_token := coalesce(nullif(v_order.public_token, ''), upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)));

    update public.orders
       set fulfillment = 'delivery',
           address = coalesce(nullif(trim(coalesce(p_address, '')), ''), v_order.address),
           zone_id = coalesce(p_zone, v_order.zone_id),
           slot_date = coalesce(p_slot_date, v_order.slot_date),
           slot_window = coalesce(nullif(trim(coalesce(p_slot_window, '')), ''), v_order.slot_window),
           pay_method = coalesce(v_method, v_order.pay_method),
           points_used = v_quote.points_used,
           points_discount = v_quote.discount,
           delivery_fee = v_quote.fee,
           total = v_quote.total,
           cod_amount = case when coalesce(v_method, v_order.pay_method) = 'cod' then v_quote.total else 0 end,
           public_token = v_token,
           updated_at = now()
     where id = v_order.id;

    insert into public.order_events (order_id, at, status, note)
    values (v_order.id, now(), v_order.status, 'حجز للتوصيل');

    return v_token;
end;
$function$;

revoke all on function public.attach_delivery(uuid, uuid, text, text, uuid, date, text, text, integer) from public;
grant execute on function public.attach_delivery(uuid, uuid, text, text, uuid, date, text, text, integer) to anon, authenticated;

-- ---------- the shop's own settings, which have no writer today ----------
-- A plain PATCH on shops is refused (403), and there is no settings function, so
-- the delivery screen has nowhere to save. This is the writer: the owner's only,
-- and a null means «ما تغيّرش».
create or replace function public.set_shop_settings(
    p_shop uuid,
    p_delivery_enabled boolean default null,
    p_default_fee numeric default null,
    p_free_above numeric default null,
    p_min_order numeric default null,
    p_prep_minutes integer default null,
    p_points_max_pct numeric default null,
    p_instapay text default null,
    p_wallet_number text default null,
    p_wallet_name text default null,
    p_pay_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
    if not public.is_shop_owner(p_shop) then
        raise exception 'إعدادات المحل من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;

    update public.shops s
       set delivery_enabled = coalesce(p_delivery_enabled, s.delivery_enabled),
           delivery_default_fee = coalesce(p_default_fee, s.delivery_default_fee),
           delivery_free_above = coalesce(p_free_above, s.delivery_free_above),
           delivery_min_order = coalesce(p_min_order, s.delivery_min_order),
           prep_minutes = coalesce(p_prep_minutes, s.prep_minutes),
           points_max_pct = coalesce(p_points_max_pct, s.points_max_pct),
           instapay_address = coalesce(nullif(trim(coalesce(p_instapay, '')), ''), s.instapay_address),
           wallet_number = coalesce(nullif(trim(coalesce(p_wallet_number, '')), ''), s.wallet_number),
           wallet_name = coalesce(nullif(trim(coalesce(p_wallet_name, '')), ''), s.wallet_name),
           pay_note = coalesce(nullif(trim(coalesce(p_pay_note, '')), ''), s.pay_note)
     where s.id = p_shop;
end;
$function$;

revoke all on function public.set_shop_settings(uuid, boolean, numeric, numeric, numeric, integer, numeric, text, text, text, text) from public;
grant execute on function public.set_shop_settings(uuid, boolean, numeric, numeric, numeric, integer, numeric, text, text, text, text) to authenticated;

-- ---------- 3) attach_payment_proof, closed up ----------
-- Three holes found after migration 18 ran on the test shop:
--   * the proof path was stored without being checked against the order, so a row
--     could point at a file that belongs to somebody else;
--   * only pay_status was checked, and a cash-on-delivery order that was already
--     delivered is still 'unpaid';
--   * the bucket's read policy cast the first folder to uuid, so one bad row made
--     the whole list fail instead of being skipped.

-- A path's first folder as a uuid, or null when it is not one. Used by the read
-- policy so a bad row is skipped, not fatal.
create or replace function public.proof_path_shop(p_path text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $function$
declare
    v_first text;
begin
    v_first := split_part(coalesce(p_path, ''), '/', 1);
    begin
        return v_first::uuid;
    exception when others then
        return null;
    end;
end;
$function$;

revoke all on function public.proof_path_shop(text) from public;
grant execute on function public.proof_path_shop(text) to anon, authenticated;

drop policy if exists payment_proofs_read on storage.objects;
create policy payment_proofs_read on storage.objects
    for select to authenticated
    using (
        bucket_id = 'payment-proofs'
        and public.proof_path_shop(name) is not null
        and public.is_shop_member(public.proof_path_shop(name))
    );

create or replace function public.attach_payment_proof(
    p_order uuid,
    p_token text,
    p_proof text,
    p_ref text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_order public.orders%rowtype;
    v_proof text := nullif(trim(coalesce(p_proof, '')), '');
    v_prefix text;
begin
    select * into v_order
    from public.orders o
    where o.id = p_order
      and o.public_token = p_token
    for update;

    if v_order.id is null then
        raise exception 'الطلب مش موجود.' using errcode = '22023';
    end if;

    -- A proof for an order that is already finished is either a duplicate or an
    -- attempt to reopen it. Both are refused.
    if v_order.status in ('delivered', 'collected', 'cancelled', 'rejected') then
        raise exception 'الطلب ده خلص، مينفعش يتحط عليه إثبات تحويل.' using errcode = '22023';
    end if;

    if coalesce(v_order.pay_status, 'unpaid') <> 'unpaid' then
        raise exception 'إثبات التحويل اتسجل قبل كده، والمحل بيراجعه.' using errcode = '22023';
    end if;

    if v_proof is null then
        raise exception 'ارفع صورة التحويل الأول.' using errcode = '22023';
    end if;

    -- The file has to live under this shop and this order: the bucket's own policy
    -- checks the same prefix, and this makes the row agree with the file.
    v_prefix := v_order.shop_id::text || '/' || v_order.id::text || '/';
    if left(v_proof, length(v_prefix)) <> v_prefix or position('..' in v_proof) > 0 then
        raise exception 'مسار الصورة مش بتاع الطلب ده.' using errcode = '22023';
    end if;

    update public.orders
       set pay_proof_path = v_proof,
           pay_ref = nullif(trim(coalesce(p_ref, '')), ''),
           pay_status = 'pending_confirm'
     where id = v_order.id;

    return v_order.id;
end;
$function$;

revoke all on function public.attach_payment_proof(uuid, text, text, text) from public;
grant execute on function public.attach_payment_proof(uuid, text, text, text) to anon, authenticated;
