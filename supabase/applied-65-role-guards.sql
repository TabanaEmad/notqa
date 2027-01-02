CREATE OR REPLACE FUNCTION public.shop_month_report(p_shop uuid, p_month text DEFAULT NULL::text)
 RETURNS TABLE(day text, sales numeric, sales_net numeric, cash_in numeric, cash_out numeric, net numeric, invoices bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_start date;
    v_end date;
begin
    if p_shop is null then
        raise exception 'مفيش محل.' using errcode = '22023';
    end if;
    if not public.is_shop_owner(p_shop) then
        raise exception 'مش من صلاحيتك.' using errcode = '42501';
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
$function$
;

CREATE OR REPLACE FUNCTION public.create_installment(p_id uuid, p_shop uuid, p_customer uuid, p_total numeric, p_down numeric, p_parts integer, p_starts_on date, p_every_months integer DEFAULT 1, p_invoice uuid DEFAULT NULL::uuid, p_note text DEFAULT NULL::text, p_local_id text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_plan uuid;
    v_financed numeric;
    v_each numeric;
    v_last numeric;
    v_seq int;
    v_due date;
    v_day int;
begin
    if not public.is_shop_owner(p_shop) then
        raise exception 'مش من صلاحيتك.' using errcode = '42501';
    end if;
    if p_parts < 1 or p_parts > 60 then
        raise exception 'عدد الأقساط لازم يكون بين ١ و٦٠.' using errcode = '22023';
    end if;
    if p_down < 0 or p_down > p_total then
        raise exception 'المقدّم أكبر من الإجمالي.' using errcode = '22023';
    end if;
    -- A customer the shop deleted keeps their row for the history, so the id
    -- still exists. It is not a customer to open a contract for.
    if not exists (select 1 from public.customers c where c.id = p_customer and c.shop_id = p_shop and c.archived_at is null) then
        raise exception 'العميل ده مش موجود في المحل أو اتمسح.' using errcode = '42501';
    end if;

    -- The id comes from the device, so a retry after a dropped connection cannot
    -- open a second plan for the same sale. The shop is part of the lookup, so an
    -- id that belongs to another shop can never be reached from here.
    insert into public.installment_plans (id, shop_id, customer_id, invoice_id, total, down_payment, parts, starts_on, every_months, note, local_id)
    values (p_id, p_shop, p_customer, p_invoice, p_total, p_down, p_parts, p_starts_on, greatest(1, p_every_months), p_note, p_local_id)
    on conflict (id) do nothing;

    select id into v_plan from public.installment_plans where id = p_id and shop_id = p_shop;
    if v_plan is null then
        raise exception 'الخطة مش موجودة.' using errcode = '22023';
    end if;
    if exists (select 1 from public.installment_parts where plan_id = v_plan) then
        return v_plan;
    end if;

    -- The same split the app does: in piastres, and the last part carries the
    -- rounding so the parts add up to the financed amount exactly.
    v_financed := round((p_total - p_down) * 100);
    v_each := floor(v_financed / p_parts);
    v_last := v_financed - v_each * (p_parts - 1);
    v_day := extract(day from p_starts_on)::int;

    for v_seq in 1..p_parts loop
        -- Same day of the month every time; a short month takes its last day, and
        -- the month after goes back to the shop's own day.
        v_due := (date_trunc('month', p_starts_on) + ((v_seq - 1) * greatest(1, p_every_months) || ' month')::interval)::date
               + (least(v_day, extract(day from (date_trunc('month', p_starts_on) + ((v_seq - 1) * greatest(1, p_every_months) || ' month')::interval + interval '1 month - 1 day'))::int) - 1);
        insert into public.installment_parts (shop_id, plan_id, seq, due_on, amount)
        values (p_shop, v_plan, v_seq, v_due, (case when v_seq = p_parts then v_last else v_each end) / 100);
    end loop;

    return v_plan;
end $function$
;

CREATE OR REPLACE FUNCTION public.installments_due(p_shop uuid, p_from date, p_to date)
 RETURNS TABLE(plan_id uuid, part_id uuid, customer_id uuid, customer_name text, customer_phone text, due_on date, amount numeric, paid numeric, late boolean, customer_archived boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    if not public.is_shop_owner(p_shop) then
        raise exception 'مش من صلاحيتك.' using errcode = '42501';
    end if;
    return query
        select pl.id, pt.id, c.id, c.name, c.phone, pt.due_on, pt.amount,
               coalesce((select sum(p.amount) from public.installment_payments p where p.part_id = pt.id), 0)::numeric,
               pt.due_on < (now() at time zone 'Africa/Cairo')::date,
               (c.archived_at is not null)
        from public.installment_parts pt
        join public.installment_plans pl on pl.id = pt.plan_id
        join public.customers c on c.id = pl.customer_id
        where pl.shop_id = p_shop
          and pl.status = 'open'
          and pt.due_on between p_from and p_to
          and coalesce((select sum(p.amount) from public.installment_payments p where p.part_id = pt.id), 0) < pt.amount
        order by pt.due_on;
end $function$
;
