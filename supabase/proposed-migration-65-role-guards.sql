-- proposed-migration-65 — الدور على السيرفر، مش على الشاشة.
--
-- PROPOSED. Not applied. محتاج مراجعة Main قبل أي تنفيذ.
--
-- المشكلة: تلات دوال بتخدم المال والتقارير بتسأل «إنت عضو في المحل؟» بس، مش
-- «إنت صاحب المحل؟». يعني كاشير داخل بحسابه يقدر ينادي الدالة من الكونسول
-- وياخد نفس النتيجة، لأن الشاشة هي اللي بتخفي التاب مش السيرفر.
--
-- من فين جبت القاعدة: الجدول اللي التطبيق نفسه بيشتغل بيه — src/lib/perms.ts
-- (reports.view للمالك بس) وتقسيمة التابات في src/Workspace.tsx (الكاشير
-- بيشوف: البيع، حضوري، المخزون، الملاحظات، العروض، الدليل، استراحة — مفيش
-- «المال» ولا «اللوحة» ولا «التقارير»). السيرفر لازم يقول نفس الكلام.
--
-- التغيير: شرط واحد في كل دالة، من is_shop_member لـ is_shop_owner، والرسالة
-- بقت «مش من صلاحيتك.». الباقي بالحرف: نفس الاسم، نفس التوقيع، نفس الجسم،
-- نفس المنح. مفيش جدول ولا عمود ولا سياسة بتتغيّر، ومفيش دالة جديدة.
--
--   shop_month_report   تقرير الشهر — فلوس المحل كله       reports.view -> مالك
--   create_installment  إنشاء تقسيط = دين على المحل        تاب «المال»  -> مالك
--   installments_due    قايمة الأقساط المستحقة             تاب «المال»  -> مالك
--
-- اللي سيبته على قصد ومش في الملف:
--   pay_installment        تحصيل قسط — شغل الكاشير نفسه لو الإدارة سمحت له
--   shop_note_mark_done    الملاحظة بتتكتب للكاشير وهو اللي بيعلّمها خلصت
--   reverse_invoice        الكاشير بيرجّع، ومسجّل باسمه في migration-61
--   create_invoice         البيع شغل الاتنين
--   shift_expected         محتاج قرار: لو الكاشير بيقفل ورديته بنفسه لازم يقراها
--   day_report / day_report_cash   مش موجودين في الريبو — محتاجين فحص على الداتابيز
--
-- سؤال لعماد: التلاتة دول مالك بس، صح؟ لو الكاشير المفروض يعمل تقسيط في المحل
-- بتاعه، سطر واحد بيتشال من الملف ده.
--
-- ومعاهم قسم تاني مهم: جداول التقسيط نفسها (plans/parts/payments) سياساتها
-- `is_shop_member`، يعني الكتابة اليدوية من الكونسول بتعدّي من غير أي دالة.
-- تحصين الدوال لوحده مش كفاية.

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
    if not public.is_shop_owner(p_shop) then
        raise exception 'مش من صلاحيتك.' using errcode = '42501';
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
end $$;

-- المنح زي ما هي بالحرف: نفس الاسم ونفس التوقيع، فمفيش صلاحية جديدة.
revoke all on function public.shop_month_report(uuid, text) from public;
grant execute on function public.shop_month_report(uuid, text) to authenticated;
grant execute on function public.shop_month_report(uuid, text) to service_role;
revoke all on function public.create_installment(uuid, uuid, uuid, numeric, numeric, int, date, int, uuid, text, text) from public;
grant execute on function public.create_installment(uuid, uuid, uuid, numeric, numeric, int, date, int, uuid, text, text) to authenticated;
revoke all on function public.installments_due(uuid, date, date) from public;
grant execute on function public.installments_due(uuid, date, date) to authenticated;

-- فحص بعد التنفيذ: التلاتة لازم يقولوا is_shop_owner، ومفيش واحدة رجعت للعضوية.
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
        if v_def is null then
            v_bad := v_bad || ' الدالة مش موجودة: ' || v_name;
        elsif v_def like '%is_shop_member%' then
            v_bad := v_bad || ' لسه بتسأل العضوية: ' || v_name;
        elsif v_def not like '%is_shop_owner%' then
            v_bad := v_bad || ' مفيش شرط المالك: ' || v_name;
        end if;
    end loop;
    if v_bad <> '' then
        raise exception 'الملف ما اتنفذش صح:%', v_bad;
    end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- ٢) نفس الحكاية على الجداول: التقسيط بيتكتب من الجداول على طول.
--
-- الدوال وحدها مش كفاية: `installment_plans` و`installment_parts` و
-- `installment_payments` سياساتها كلها `is_shop_member` (من ملف الـRLS
-- 2026-12-27)، يعني كاشير يقدر يعمل POST/PATCH/DELETE على الجدول من غير ما
-- ينادي أي دالة. تحصين الدالة وحدها باب مغلق وجنبه شباك مفتوح.
--
-- التحصين: الكتابة والقراءة لصاحب المحل بس، زي تاب «المال» في التطبيق.
-- `pay_installment` (تحصيل) و`create_installment` بتشتغل برضه لأنها
-- security definer وبتتخطى الـRLS — يعني تحصيل القسط للكاشير يفضل شغال لو
-- عماد قرر يسمح له، والتحصين ده بيمنع الكتابة اليدوية من الكونسول بس.
-- ---------------------------------------------------------------------------
drop policy if exists installment_plans_write on public.installment_plans;
drop policy if exists installment_plans_update on public.installment_plans;
drop policy if exists installment_plans_delete on public.installment_plans;
drop policy if exists installment_plans_read on public.installment_plans;
create policy installment_plans_owner on public.installment_plans
    as permissive for ALL to authenticated
    using (public.is_shop_owner(shop_id)) with check (public.is_shop_owner(shop_id));

drop policy if exists installment_parts_write on public.installment_parts;
drop policy if exists installment_parts_update on public.installment_parts;
drop policy if exists installment_parts_delete on public.installment_parts;
drop policy if exists installment_parts_read on public.installment_parts;
create policy installment_parts_owner on public.installment_parts
    as permissive for ALL to authenticated
    using (public.is_shop_owner(shop_id)) with check (public.is_shop_owner(shop_id));

drop policy if exists installment_payments_write on public.installment_payments;
drop policy if exists installment_payments_update on public.installment_payments;
drop policy if exists installment_payments_delete on public.installment_payments;
drop policy if exists installment_payments_read on public.installment_payments;
create policy installment_payments_owner on public.installment_payments
    as permissive for ALL to authenticated
    using (public.is_shop_owner(shop_id)) with check (public.is_shop_owner(shop_id));

-- فحص بعد التنفيذ: مفيش سياسة على التلات جداول بتسأل العضوية لوحدها.
do $check2$
declare
    v_bad text := '';
    r record;
begin
    for r in
        select tablename, policyname, qual, with_check
        from pg_policies
        where schemaname = 'public'
          and tablename in ('installment_plans', 'installment_parts', 'installment_payments')
    loop
        if coalesce(r.qual, '') like '%is_shop_member%' or coalesce(r.with_check, '') like '%is_shop_member%'
           or coalesce(r.qual, '') like '%is_member%' or coalesce(r.with_check, '') like '%is_member%' then
            v_bad := v_bad || ' ' || r.tablename || '.' || r.policyname;
        end if;
    end loop;
    if v_bad <> '' then
        raise exception 'لسه فيه سياسة عضوية:%', v_bad;
    end if;
end
$check2$;
