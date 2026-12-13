-- Instalments, step 5: cancelling a contract.
--
-- Run after steps 1 and 2. Running it twice is safe: it only replaces the one
-- function below and changes no table, column, policy or row.
--
-- Why a function and not an update from the app:
--   * the row's status already allows 'cancelled' (installment_plans.status has
--     check (status in ('open', 'done', 'cancelled'))), so nothing in the schema
--     changes;
--   * the refusal has to be one sentence the shopkeeper understands, and it has
--     to be the same sentence whatever device asks: «العقد ده ملغي خلاص.»;
--   * stopping a customer's obligation is the owner's decision, not the
--     counter's. is_shop_owner is the same check the posts use.
--
-- What cancelling does and does not do:
--   * the plan turns 'cancelled', so it leaves installments_due (which already
--     reads only status = 'open') and it stops counting in the app's totals;
--   * the parts stay where they are, and so do the payments and their cash rows.
--     The books are append-only: cancelling stops what is left, it never erases
--     what was paid.

create or replace function public.cancel_installment(p_plan uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
    v_plan public.installment_plans;
begin
    select * into v_plan from public.installment_plans where id = p_plan for update;
    if v_plan.id is null then
        raise exception 'العقد مش موجود.' using errcode = '22023';
    end if;
    if not public.is_shop_owner(v_plan.shop_id) then
        raise exception 'إلغاء العقد من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;
    if v_plan.status = 'cancelled' then
        raise exception 'العقد ده ملغي خلاص.' using errcode = '22023';
    end if;
    if v_plan.status = 'done' then
        raise exception 'العقد ده خلص خلاص، مفيش حاجة تتلغي.' using errcode = '22023';
    end if;

    update public.installment_plans set status = 'cancelled' where id = v_plan.id;
    return v_plan.id;
end $$;

revoke all on function public.cancel_installment(uuid) from public;
grant execute on function public.cancel_installment(uuid) to authenticated;
