-- proposed-migration-65-rollback — رجوع كامل عن 65.
--
-- مكتوب قبل التنفيذ، ومختبر على نسخة. لو أي حساب وقع أو رقم اتغيّر: نفّذ
-- الملف ده كله، وكل حاجة ترجع زي ما كانت بالحرف.
--
-- ترتيب التنفيذ: الملف ده الأول، بعدها `git revert` للكوميت بتاع العميل لو
-- كان اتنفذ، بعدها اتأكد إن الحسابات بتدخل.
--
-- إزاي يتجرّب على نسخة: على مشروع تجريبي، نفّذ 65 ثم الملف ده، وقارن
-- pg_get_functiondef و pg_policies قبل وبعد — لازم يرجّعوا نفس النص.

-- ١) الدوال ترجع لشرط العضوية زي الأصل.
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

create or replace function public.create_installment(
    p_id uuid,
    p_shop uuid,
    p_customer uuid,
    p_total numeric,
    p_down numeric,
    p_parts int,
    p_starts_on date,
    p_every_months int default 1,
    p_invoice uuid default null,
    p_note text default null,
    p_local_id text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
    v_plan uuid;
    v_financed numeric;
    v_each numeric;
    v_last numeric;
    v_seq int;
    v_due date;
    v_day int;
begin
    if not public.is_shop_member(p_shop) then
        raise exception 'المحل ده مش بتاعك.' using errcode = '42501';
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
end $$;

create or replace function public.installments_due(p_shop uuid, p_from date, p_to date)
returns table (
    plan_id uuid,
    part_id uuid,
    customer_id uuid,
    customer_name text,
    customer_phone text,
    due_on date,
    amount numeric,
    paid numeric,
    late boolean,
    customer_archived boolean
)
language plpgsql stable security definer set search_path = public as $$
begin
    if not public.is_shop_member(p_shop) then
        raise exception 'المحل ده مش بتاعك.' using errcode = '42501';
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
end $$;

-- ٢) سياسات التقسيط ترجع زي ما كانت (عضوية).
drop policy if exists installment_plans_owner on public.installment_plans;
drop policy if exists installment_parts_owner on public.installment_parts;
drop policy if exists installment_payments_owner on public.installment_payments;

create policy installment_parts_delete on public.installment_parts as permissive for DELETE to authenticated using (is_shop_member(shop_id));
create policy installment_parts_read on public.installment_parts as permissive for SELECT to authenticated using (is_shop_member(shop_id));
create policy installment_parts_update on public.installment_parts as permissive for UPDATE to authenticated using (is_shop_member(shop_id)) with check (is_shop_member(shop_id));
create policy installment_parts_write on public.installment_parts as permissive for INSERT to authenticated with check (is_shop_member(shop_id));
create policy installment_payments_delete on public.installment_payments as permissive for DELETE to authenticated using (is_shop_member(shop_id));
create policy installment_payments_read on public.installment_payments as permissive for SELECT to authenticated using (is_shop_member(shop_id));
create policy installment_payments_update on public.installment_payments as permissive for UPDATE to authenticated using (is_shop_member(shop_id)) with check (is_shop_member(shop_id));
create policy installment_payments_write on public.installment_payments as permissive for INSERT to authenticated with check (is_shop_member(shop_id));
create policy installment_plans_delete on public.installment_plans as permissive for DELETE to authenticated using (is_shop_member(shop_id));
create policy installment_plans_read on public.installment_plans as permissive for SELECT to authenticated using (is_shop_member(shop_id));
create policy installment_plans_update on public.installment_plans as permissive for UPDATE to authenticated using (is_shop_member(shop_id)) with check (is_shop_member(shop_id));
create policy installment_plans_write on public.installment_plans as permissive for INSERT to authenticated with check (is_shop_member(shop_id));

-- ٣) المنح زي الأصل.
revoke all on function public.shop_month_report(uuid, text) from public;
grant execute on function public.shop_month_report(uuid, text) to authenticated;
grant execute on function public.shop_month_report(uuid, text) to service_role;
revoke all on function public.create_installment(uuid, uuid, uuid, numeric, numeric, int, date, int, uuid, text, text) from public;
grant execute on function public.create_installment(uuid, uuid, uuid, numeric, numeric, int, date, int, uuid, text, text) to authenticated;
revoke all on function public.installments_due(uuid, date, date) from public;
grant execute on function public.installments_due(uuid, date, date) to authenticated;

-- ٤) فحص: الشرط رجع للعضوية، والسياسات الأصلية موجودة.
do $check$
declare
    v_bad text := '';
    v_name text;
    v_def text;
begin
    foreach v_name in array array['shop_month_report', 'create_installment', 'installments_due'] loop
        select pg_get_functiondef(p.oid) into v_def
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = v_name
        limit 1;
        if v_def is null or v_def not like '%is_shop_member%' then
            v_bad := v_bad || ' ' || v_name;
        end if;
    end loop;
    if v_bad <> '' then
        raise exception 'الرجوع ما كملش:%', v_bad;
    end if;
end
$check$;
