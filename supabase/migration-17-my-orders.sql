-- migration 17: a customer's own orders, by the card in their hand.
--
-- The customer's page has no session, and the orders table is closed to anyone
-- without one. But a customer standing in the street wants to see their order
-- without a password, exactly as they see their card. So the two things they
-- know — the code on the card and the last four digits of the phone the shop
-- registered — are the whole key, and the answer is only ever their own orders.
--
-- Additive: one function, no table, no policy, no row touched. Safe to run twice.

create or replace function public.my_orders(
    p_shop uuid,
    p_code text,
    p_phone4 text
)
returns table(
    id uuid,
    status text,
    total numeric,
    created_at timestamptz,
    lines jsonb,
    delivery_fee numeric,
    pay_status text,
    pay_method text,
    courier_name text,
    slot_date date,
    slot_window text,
    public_token text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
    v_customer uuid;
    v_code text := upper(trim(coalesce(p_code, '')));
    v_last4 text := right(regexp_replace(coalesce(p_phone4, ''), '\D', '', 'g'), 4);
begin
    -- Both halves of the key are required. One of them alone would let anybody
    -- walk the code space and read other people's orders.
    if v_code = '' or length(v_last4) <> 4 then
        return;
    end if;

    select c.id into v_customer
    from public.customers c
    where c.shop_id = p_shop
      and c.code = v_code
      and c.archived_at is null
      and right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 4) = v_last4;

    if v_customer is null then
        return;
    end if;

    return query
        select o.id, o.status::text, o.total, o.created_at, o.lines, o.delivery_fee,
               o.pay_status, o.pay_method, o.courier_name, o.slot_date, o.slot_window, o.public_token
        from public.orders o
        where o.shop_id = p_shop
          and o.customer_id = v_customer
        order by o.created_at desc
        limit 50;
end;
$function$;

revoke execute on function public.my_orders(uuid, text, text) from public;
grant execute on function public.my_orders(uuid, text, text) to anon, authenticated;
