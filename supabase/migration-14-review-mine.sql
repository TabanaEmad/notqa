-- Reviews, one small addition: what this card already said.
--
-- migration 13 lets a customer write and edit a review with the code on their
-- card, but it has no way to read one back: the table is closed to anon, and the
-- public list only ever carries published reviews with no name attached. So the
-- customer's own page cannot answer "إنت قيّمت قبل كده؟" without trying to submit
-- and reading the refusal.
--
-- This adds that one read, for one card, and nothing else. Additive: it creates
-- one function, touches no table, no policy and no row. Safe to run twice.

create or replace function public.review_mine(p_shop uuid, p_code text)
returns table(
    id uuid,
    stars smallint,
    body text,
    state public.review_state,
    submitted_at timestamptz,
    edited_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
    v_customer uuid;
begin
    -- The card is the identity, exactly as review_submit reads it: this shop,
    -- this code, and not a deleted customer.
    select c.id into v_customer
    from public.customers c
    where c.shop_id = p_shop
      and c.code = upper(trim(coalesce(p_code, '')))
      and c.archived_at is null;

    -- An unknown card answers with no rows: the page shows the form, and the
    -- write itself is what refuses an unknown card with a sentence.
    if v_customer is null then
        return;
    end if;

    return query
        select r.id, r.stars, r.body, r.state, r.submitted_at, r.edited_at
        from public.shop_reviews r
        where r.shop_id = p_shop
          and r.customer_id = v_customer;
end;
$function$;

revoke execute on function public.review_mine(uuid, text) from public;
grant execute on function public.review_mine(uuid, text) to anon, authenticated;
