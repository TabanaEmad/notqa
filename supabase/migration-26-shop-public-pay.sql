-- migration 26: the customer's page can read how to pay, without a session.
--
-- The owner's payment details are saved on the shop (instapay_address,
-- wallet_number, wallet_name, pay_note) and the owner's screen writes them fine.
-- The customer's page cannot read them, because it has no session and the shops
-- table is not open to anon — so the page falls back to "التحويل مش متاح".
--
-- shop_public is already the one door the customer's page reads the shop through.
-- It gets the payment details and the delivery summary beside what it already
-- returns; the shops table stays closed.
--
-- Widening a returning table needs a drop first, so the grant is put back after.

drop function if exists public.shop_public(uuid);

create or replace function public.shop_public(p_shop uuid)
returns table (
    id uuid,
    name text,
    area text,
    branch text,
    points_per_egp numeric,
    stamp_min_egp numeric,
    stamps_for_free integer,
    instapay_address text,
    wallet_number text,
    wallet_name text,
    pay_note text,
    delivery_enabled boolean,
    delivery_default_fee numeric,
    delivery_free_above numeric,
    delivery_min_order numeric,
    prep_minutes integer
)
language sql
stable
security definer
set search_path = ''
as $function$
    select s.id,
           s.name::text,
           s.area::text,
           s.branch::text,
           s.points_per_egp::numeric,
           s.stamp_min_egp::numeric,
           s.stamps_for_free::integer,
           s.instapay_address::text,
           s.wallet_number::text,
           s.wallet_name::text,
           s.pay_note::text,
           coalesce(s.delivery_enabled, false),
           s.delivery_default_fee::numeric,
           s.delivery_free_above::numeric,
           s.delivery_min_order::numeric,
           s.prep_minutes::integer
    from public.shops s
    where s.id = p_shop
$function$;

revoke all on function public.shop_public(uuid) from public;
grant execute on function public.shop_public(uuid) to anon, authenticated;
