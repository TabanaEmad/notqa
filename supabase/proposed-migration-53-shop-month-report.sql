-- migration-53 — الشهر كله من السيرفر، لدالة قراءة واحدة.
--
-- PROPOSED. Not applied. This file adds one function and changes nothing that
-- already exists: no table, no column, no view, no policy, no existing function,
-- and it writes no row. It only reads `day_report` (the function the day screens
-- already trust) for each day of the month.
--
-- Why a function and not 30 calls from the browser: thirty round trips per
-- screen open is load on the server and a slower screen, and summing a capped
-- page of invoices in the browser is a sample, not a month.
--
-- The guard: `is_shop_member` is the same check the row policies use, so a
-- signed-in account that is not a member of the shop gets 42501 instead of
-- another shop's money.
--
-- Call: rpc('shop_month_report', { p_shop: <uuid>, p_month: '2026-12' })
--   p_month may be 'YYYY-MM' or a full date; null means the shop's current month
--   (the shop's own day comes from `shop_today`, so a Cairo month is not a UTC one).
--
-- Returns one row per day of the month, plus the month total under day = 'total'.

create or replace function public.shop_month_report(p_shop uuid, p_month text default null)
returns table (
    day text,
    sales numeric,
    sales_net numeric,
    cash_in numeric,
    cash_out numeric,
    net numeric,
    invoices integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_first date;
begin
    if not public.is_shop_member(p_shop) then
        raise exception 'not a member of this shop' using errcode = '42501';
    end if;

    -- 'YYYY-MM' → أول الشهر. أي حاجة تانية بتتقرا كتاريخ. null → شهر يوم المحل.
    if p_month is null or btrim(p_month) = '' then
        v_first := date_trunc('month', public.shop_today(p_shop)::date)::date;
    elsif length(btrim(p_month)) = 7 then
        v_first := (btrim(p_month) || '-01')::date;
    else
        v_first := date_trunc('month', btrim(p_month)::date)::date;
    end if;

    return query
    with days as (
        select to_char(gs, 'YYYY-MM-DD') as d
        from generate_series(v_first, (v_first + interval '1 month - 1 day')::date, interval '1 day') gs
    ),
    rows as (
        select days.d,
               coalesce(r.sales, 0)::numeric       as sales,
               coalesce(r.sales_net, 0)::numeric   as sales_net,
               coalesce(r.cash_in, 0)::numeric     as cash_in,
               coalesce(r.cash_out, 0)::numeric    as cash_out,
               coalesce(r.net, 0)::numeric         as net,
               coalesce(r.sales_count, 0)::integer as invoices
        from days
        left join lateral public.day_report(p_shop, days.d) r on true
    )
    select rows.d, rows.sales, rows.sales_net, rows.cash_in, rows.cash_out, rows.net, rows.invoices
    from rows
    union all
    select 'total',
           sum(rows.sales), sum(rows.sales_net), sum(rows.cash_in),
           sum(rows.cash_out), sum(rows.net), sum(rows.invoices)
    from rows
    order by 1;
end;
$$;

revoke all on function public.shop_month_report(uuid, text) from public;
grant execute on function public.shop_month_report(uuid, text) to authenticated;
grant execute on function public.shop_month_report(uuid, text) to service_role;
