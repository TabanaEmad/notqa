-- Instalments, step 6: a contract cannot be opened for a customer who was deleted.
--
-- Step 2 checks that the customer belongs to the shop, but not whether the shop
-- still counts them as a customer. A deleted customer keeps their row (that is
-- how the history survives), so their id still looks real — and a contract
-- opened on it would belong to somebody the shop has already closed the book on.
--
-- This replaces create_installment with the same body and one extra condition:
-- archived_at must be null. Nothing else changes, no table or policy is touched,
-- and running it twice is safe.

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

revoke all on function public.create_installment(uuid, uuid, uuid, numeric, numeric, int, date, int, uuid, text, text) from public;
grant execute on function public.create_installment(uuid, uuid, uuid, numeric, numeric, int, date, int, uuid, text, text) to authenticated;
