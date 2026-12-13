-- Instalments, step 4: the payment guard, whole.
--
-- This is a complete replacement for pay_installment, not a patch of an older
-- copy. It is written to the order the deployed function has now:
--   1. the part is read and locked,
--   2. membership is checked before anything else answers,
--   3. a repeated id is answered only inside the same shop,
--   4. the amount is checked against what is left,
--   5. a settled part says «القسط ده خلص خلاص», and the bigger-than-the-rest
--      sentence is kept for a part that still has something on it, with the
--      number written to two decimals.
--
-- Nothing else changes: no table, no column, no other function.
--
-- If the deployed copy has a check that is not here, send it to me and I will
-- match it word for word rather than guess.

create or replace function public.pay_installment(
    p_part uuid,
    p_amount numeric,
    p_method text,
    p_note text default null,
    p_id uuid default gen_random_uuid(),
    p_local_id text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
    v_part public.installment_parts;
    v_plan public.installment_plans;
    v_paid numeric;
    v_cash uuid;
    v_left numeric;
begin
    -- The part comes first, because the shop is what decides everything else: who
    -- may take the money, and whether this id was already used in this shop.
    select * into v_part from public.installment_parts where id = p_part for update;
    if v_part.id is null then
        raise exception 'القسط مش موجود.' using errcode = '22023';
    end if;
    if not public.is_shop_member(v_part.shop_id) then
        raise exception 'المحل ده مش بتاعك.' using errcode = '42501';
    end if;

    -- A retry with the same id, inside the same shop, returns the same payment and
    -- writes nothing twice. The shop is part of the lookup, so an id that belongs
    -- to another shop can never be answered from here.
    if exists (select 1 from public.installment_payments where id = p_id and shop_id = v_part.shop_id) then
        return p_id;
    end if;

    if p_amount <= 0 then
        raise exception 'المبلغ لازم يكون أكبر من صفر.' using errcode = '22023';
    end if;

    select coalesce(sum(amount), 0) into v_paid from public.installment_payments where part_id = p_part;
    v_left := round((v_part.amount - v_paid) * 100) / 100;
    -- A part that is already settled says so; «the amount is bigger than what is
    -- left» is only true when something is actually left.
    if v_left <= 0.005 then
        raise exception 'القسط ده خلص خلاص.' using errcode = '22023';
    end if;
    if round(p_amount * 100) > round(v_left * 100) then
        raise exception 'المبلغ أكبر من المتبقي على القسط (%)', to_char(v_left, 'FM999999990.00') using errcode = '22023';
    end if;

    -- The money box row first: a payment that is not in the box is not a payment.
    insert into public.cash_entries (shop_id, kind, amount, note)
    values (v_part.shop_id, 'installment', p_amount, coalesce(p_note, 'قسط'))
    returning id into v_cash;

    insert into public.installment_payments (id, shop_id, plan_id, part_id, amount, method, cash_ref, note, local_id)
    values (p_id, v_part.shop_id, v_part.plan_id, p_part, p_amount, p_method, v_cash, p_note, p_local_id)
    on conflict (id) do nothing;

    select * into v_plan from public.installment_plans where id = v_part.plan_id;
    select round((v_plan.total - v_plan.down_payment - coalesce(sum(amount), 0)) * 100) / 100
      into v_left
      from public.installment_payments where plan_id = v_plan.id;
    if v_left <= 0 then
        update public.installment_plans set status = 'done' where id = v_plan.id;
    end if;

    return p_id;
end $$;
