-- migration-53-loyalty-opening.sql
--
-- The balances a shop already had, moved onto the server once.
--
-- Until now the points and stamps lived in the browser that held the shop's
-- book. A shop that has been running for months has customers with balances the
-- server has never seen: after the link, their card reads zero on the server
-- while the device still shows the real number. This is the one entry that
-- carries that number over.
--
-- One entry per customer, once:
--   * the key is 'opening:<customer id>', so a second attempt — a reload, a
--     retry, two devices at once — finds the row and answers with it instead of
--     writing a second one;
--   * the note says what it is, in words, so nobody reads it later as a sale or
--     a redemption;
--   * the day is the day it was uploaded: the device knows the balance, not the
--     history of when each point was earned, and inventing that history would be
--     a lie in the books.
--
-- The balance is the sum of points over every loyalty row (that is what
-- card_public and the customers screen compute), so an opening entry with the
-- right points makes the server's number equal the device's number.
--
-- Which loyalty kind it is written as: the enum is asked for its own labels. A
-- shop that has an 'opening' or 'adjust' label gets that one, with no money
-- amount. If the enum only carries 'earn', the entry is written as 'earn' with
-- the money value of those points at the shop's own point rate — 'earn' demands
-- a positive amount, and a made-up amount would be a fake sale. If neither is
-- possible the function refuses out loud instead of writing a wrong row.
--
-- Additive only: one function, its grants and its comment. No table, column,
-- policy or enum is altered.

create or replace function public.shop_loyalty_opening(p_customer uuid, p_points integer default 0, p_stamps integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_shop uuid;
    v_kind text;
    v_amount numeric;
    v_key text;
    v_id uuid;
    v_point_value numeric;
begin
    if p_customer is null then
        raise exception 'مفيش عميل.' using errcode = '22023';
    end if;

    select c.shop_id into v_shop from public.customers c where c.id = p_customer;
    if v_shop is null then
        raise exception 'العميل ده مش موجود على السيرفر.' using errcode = 'P0002';
    end if;

    -- The opening balance is the owner's: it is the shop's own history, not a
    -- counter operation.
    if not public.is_shop_owner(v_shop) then
        raise exception 'الحساب اللي داخل بيه مش صاحب المحل.' using errcode = '42501';
    end if;

    if coalesce(p_points, 0) < 0 or coalesce(p_stamps, 0) < 0 then
        raise exception 'الرصيد الافتتاحي مش بالسالب.' using errcode = '22023';
    end if;

    v_key := 'opening:' || p_customer::text;

    -- Already carried over: answer with the row that is there.
    select l.id into v_id
    from public.loyalty_entries l
    where l.shop_id = v_shop and l.dedupe_key = v_key
    limit 1;
    if v_id is not null then
        return jsonb_build_object('ok', true, 'entry', v_id, 'already', true);
    end if;

    if coalesce(p_points, 0) = 0 and coalesce(p_stamps, 0) = 0 then
        return jsonb_build_object('ok', true, 'entry', null, 'already', true, 'empty', true);
    end if;

    -- Which label the enum really has, best first.
    select e.enumlabel into v_kind
    from pg_enum e
    join pg_type t on t.oid = e.enumtypid
    where t.typname = 'loyalty_kind'
      and e.enumlabel in ('opening', 'adjust', 'earn')
    order by case e.enumlabel when 'opening' then 1 when 'adjust' then 2 else 3 end
    limit 1;

    if v_kind is null then
        raise exception 'مفيش نوع قيد يصلح للرصيد الافتتاحي في loyalty_kind.' using errcode = '22023';
    end if;

    select coalesce(s.point_value_egp, 0) into v_point_value from public.shops s where s.id = v_shop;
    v_amount := case
        when v_kind = 'earn' then round(greatest(coalesce(p_points, 0), 0)::numeric * greatest(coalesce(v_point_value, 0), 0), 2)
        else 0
    end;

    if v_kind = 'earn' and coalesce(v_amount, 0) <= 0 then
        -- 'earn' needs a positive amount and the shop has no point value set, so
        -- there is no honest number to write.
        raise exception 'قيمة النقطة مش متسجلة على المحل، فمش ممكن يتسجل الرصيد الافتتاحي.' using errcode = '22023';
    end if;

    insert into public.loyalty_entries (
        shop_id, customer_id, kind, points, stamps, amount, note, occurred_at, created_by, dedupe_key
    )
    values (
        v_shop,
        p_customer,
        v_kind::public.loyalty_kind,
        coalesce(p_points, 0),
        coalesce(p_stamps, 0),
        v_amount,
        'رصيد افتتاحي — الرصيد اللي كان على دفتر الجهاز قبل الربط بالسيرفر',
        now(),
        auth.uid(),
        v_key
    )
    returning id into v_id;

    return jsonb_build_object('ok', true, 'entry', v_id, 'already', false, 'kind', v_kind);
exception
    when unique_violation then
        select l.id into v_id
        from public.loyalty_entries l
        where l.shop_id = v_shop and l.dedupe_key = v_key
        limit 1;
        return jsonb_build_object('ok', true, 'entry', v_id, 'already', true);
end;
$$;

revoke all on function public.shop_loyalty_opening(uuid, integer, integer) from public;
grant execute on function public.shop_loyalty_opening(uuid, integer, integer) to authenticated;

comment on function public.shop_loyalty_opening(uuid, integer, integer) is
    'Carries a customer''s device balance onto the server once, as one opening entry keyed opening:<customer>. Never a sale, never a redemption.';
