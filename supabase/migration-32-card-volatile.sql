-- migration 32: the card function writes, so it must not be called as a read.
--
-- card_public counts wrong keys, so it writes to the rate-limit table. Declared
-- STABLE, PostgREST runs it inside a read-only transaction and the insert fails
-- with 25006 ("cannot execute INSERT in a read-only transaction"). VOLATILE is the
-- declaration that matches what the function does.
--
-- The body is otherwise the one from migration 24 (with the twenty-wrong-keys
-- counter). Safe to run twice.

-- migration 24: the card reads the balance from the server, not from the link.
--
-- The customer's page shows the numbers that were in the link when the shop made
-- it. An invoice after that never appears, and the balance never moves. The card
-- has to ask the server every time.
--
-- The customer has no session, so the key is what they know and what is printed
-- on the card: the code, plus the last four digits of the phone the shop
-- registered. The code alone is printed on the card and a photo of it would show
-- somebody else's balance, so both halves are required — the same rule my_orders
-- already uses.
--
-- The code is printed on the card, so a wrong guess is worth counting: twenty
-- wrong tries an hour on one shop and one code, and the answer becomes "too many".
-- The counter is the same one the guest game uses (the game_limits table, through
-- game_guest_hit from migration 20) — no second bookkeeping system. A right key
-- never counts, so a customer refreshing their page is never locked out.
--
-- VOLATILE, not STABLE: it counts wrong keys, so it writes.
--
-- Additive: one function, no table, no policy. Safe to run twice.

create or replace function public.card_public(
    p_shop uuid,
    p_code text,
    p_phone4 text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
    v_code text := upper(trim(coalesce(p_code, '')));
    v_last4 text := right(regexp_replace(coalesce(p_phone4, ''), '\D', '', 'g'), 4);
    v_customer public.customers;
    v_shop public.shops;
    v_points integer := 0;
    v_stamps integer := 0;
    v_last_reward timestamptz;
begin
    if v_code = '' or length(v_last4) <> 4 then
        return jsonb_build_object('ok', false, 'error', 'الكود أو آخر أربع أرقام مش مظبوطين');
    end if;

    select * into v_shop from public.shops s where s.id = p_shop;
    if v_shop.id is null then
        return jsonb_build_object('ok', false, 'error', 'المحل ده مش موجود');
    end if;

    select * into v_customer
    from public.customers c
    where c.shop_id = p_shop
      and c.code = v_code
      and right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 4) = v_last4;

    if v_customer.id is null then
        -- A wrong key is what an attacker produces, so that is what is counted.
        if not public.game_guest_hit('card:' || p_shop || ':' || v_code, interval '1 hour', 20) then
            return jsonb_build_object('ok', false, 'error', 'محاولات كتير، جرّب بعد شوية');
        end if;
        return jsonb_build_object('ok', false, 'error', 'الكود أو آخر أربع أرقام مش مظبوطين');
    end if;
    if v_customer.archived_at is not null then
        return jsonb_build_object('ok', false, 'error', 'العميل ده متوقف');
    end if;

    select coalesce(sum(l.points), 0)::int into v_points
    from public.loyalty_entries l
    where l.customer_id = v_customer.id;

    -- A reward spends stamps, so the count on the card is the stamps since the
    -- last time one was taken. Without a redemption in the book it is every stamp
    -- ever earned.
    -- A reversal also carries negative stamps, but it is not a reward: it must not
    -- restart the stamp count. Only a real redemption closes the window.
    select max(l.occurred_at) into v_last_reward
    from public.loyalty_entries l
    where l.customer_id = v_customer.id
      and l.stamps < 0
      and l.kind <> 'undo';

    select coalesce(sum(l.stamps), 0)::int into v_stamps
    from public.loyalty_entries l
    where l.customer_id = v_customer.id
      and (v_last_reward is null or l.occurred_at > v_last_reward);

    return jsonb_build_object(
        'ok', true,
        'name', v_customer.name,
        'points', greatest(v_points, 0),
        'stamps', greatest(v_stamps, 0),
        'stamps_for_free', greatest(coalesce(v_shop.stamps_for_free, 0), 0),
        'point_value', coalesce(v_shop.point_value_egp, 0),
        'day', (now() at time zone 'Africa/Cairo')::date
    );
end;
$function$;

revoke all on function public.card_public(uuid, text, text) from public;
grant execute on function public.card_public(uuid, text, text) to anon, authenticated;
