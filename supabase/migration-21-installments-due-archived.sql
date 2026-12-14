-- migration 21: the reminder list says which customers were archived.
--
-- installments_due answers "what is due this month". A customer the shop deleted
-- keeps their row and keeps their debt: the contract is not cancelled, the money
-- is still owed. The screen has to be able to tell the two apart — a late part of
-- a live customer, and a late part of a customer the shop archived — because the
-- action differs (chase them vs. remember they were removed).
--
-- So the same function, one more column. Postgres cannot widen a returning table
-- with create or replace, hence the drop first; the body and every other column
-- are unchanged.

drop function if exists public.installments_due(uuid, date, date);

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

revoke all on function public.installments_due(uuid, date, date) from public;
grant execute on function public.installments_due(uuid, date, date) to authenticated;
