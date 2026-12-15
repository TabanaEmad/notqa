-- migration-52-shop-month-report.sql
--
-- The month, in money, from the server.
--
-- The dashboard's «صافي الشهر» used to come from the device's own book, and the
-- invoices tab's "all periods" card was really a 30-day window. This is the one
-- read that answers the month from the database: one row per day that had any
-- movement, and a `total` row for the month, in the shop's own day (Cairo).
--
-- What each column means, and nothing wider than that:
--   sales      — what was invoiced that day, every invoice issued that day.
--   sales_net  — the same, minus the invoices that were reversed/voided.
--   cash_in    — money that came into the till that day (positive movements).
--   cash_out   — money that left the till that day (negative movements, as a
--                positive number, so it reads as an amount spent).
--   net        — cash in minus cash out: the month's net movement in money.
--   invoices   — how many invoices were issued that day.
--
-- A day with no movement is not returned, so the screen can say "on N days that
-- had movement" without counting empty days.
--
-- p_month is 'YYYY-MM'; null or empty means the current month in Cairo. Anything
-- else is refused rather than guessed.
--
-- Additive only: one function, its grants and its comment. It reads the tables
-- the shop's own screens already read, and it uses the membership helper that is
-- already in the database.

create or replace function public.shop_month_report(p_shop uuid, p_month text default null)
returns table (
    day text,
    sales numeric,
    sales_net numeric,
    cash_in numeric,
    cash_out numeric,
    net numeric,
    invoices bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_start date;
    v_end date;
begin
    if p_shop is null then
        raise exception 'مفيش محل.' using errcode = '22023';
    end if;
    if not public.is_shop_member(p_shop) then
        raise exception 'الحساب اللي داخل بيه مش عضو في المحل ده.' using errcode = '42501';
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
$$;

revoke all on function public.shop_month_report(uuid, text) from public;
grant execute on function public.shop_month_report(uuid, text) to authenticated;

comment on function public.shop_month_report(uuid, text) is
    'The month in money for one shop: a row per day with movement, plus a total row. Cairo days; nothing added up by the screen.';
