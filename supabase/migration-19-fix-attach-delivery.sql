-- migration 19: closing the payment-proof holes, and giving the shop's settings a
-- writer.
--
-- NOTE: this file no longer touches attach_delivery. The deployed function is
-- correct — it takes p_fulfillment (default 'pickup') and does the fee, the free
-- threshold, the minimum order and the points cap itself. The bug was in the app,
-- which never sent p_fulfillment, and it is fixed in lib/deliveryApi.ts instead.
--
-- Additive: two functions replaced, one policy replaced, no table or row touched.
-- Safe to run twice.

-- ---------- 3) attach_payment_proof, closed up ----------
-- Three holes found after migration 18 ran on the test shop:
--   * the proof path was stored without being checked against the order, so a row
--     could point at a file that belongs to somebody else;
--   * only pay_status was checked, and a cash-on-delivery order that was already
--     delivered is still 'unpaid';
--   * the bucket's read policy cast the first folder to uuid, so one bad row made
--     the whole list fail instead of being skipped.

-- A path's first folder as a uuid, or null when it is not one. Used by the read
-- policy so a bad row is skipped, not fatal.
create or replace function public.proof_path_shop(p_path text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $function$
declare
    v_first text;
begin
    v_first := split_part(coalesce(p_path, ''), '/', 1);
    begin
        return v_first::uuid;
    exception when others then
        return null;
    end;
end;
$function$;

revoke all on function public.proof_path_shop(text) from public;
grant execute on function public.proof_path_shop(text) to anon, authenticated;

drop policy if exists payment_proofs_read on storage.objects;
create policy payment_proofs_read on storage.objects
    for select to authenticated
    using (
        bucket_id = 'payment-proofs'
        and public.proof_path_shop(name) is not null
        and public.is_shop_member(public.proof_path_shop(name))
    );

create or replace function public.attach_payment_proof(
    p_order uuid,
    p_token text,
    p_proof text,
    p_ref text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_order public.orders%rowtype;
    v_proof text := nullif(trim(coalesce(p_proof, '')), '');
    v_prefix text;
begin
    select * into v_order
    from public.orders o
    where o.id = p_order
      and o.public_token = p_token
    for update;

    if v_order.id is null then
        raise exception 'الطلب مش موجود.' using errcode = '22023';
    end if;

    -- A proof for an order that is already finished is either a duplicate or an
    -- attempt to reopen it. Both are refused.
    if v_order.status in ('delivered', 'collected', 'cancelled', 'rejected') then
        raise exception 'الطلب ده خلص، مينفعش يتحط عليه إثبات تحويل.' using errcode = '22023';
    end if;

    if coalesce(v_order.pay_status, 'unpaid') <> 'unpaid' then
        raise exception 'إثبات التحويل اتسجل قبل كده، والمحل بيراجعه.' using errcode = '22023';
    end if;

    if v_proof is null then
        raise exception 'ارفع صورة التحويل الأول.' using errcode = '22023';
    end if;

    -- The file has to live under this shop and this order: the bucket's own policy
    -- checks the same prefix, and this makes the row agree with the file.
    v_prefix := v_order.shop_id::text || '/' || v_order.id::text || '/';
    if left(v_proof, length(v_prefix)) <> v_prefix or position('..' in v_proof) > 0 then
        raise exception 'مسار الصورة مش بتاع الطلب ده.' using errcode = '22023';
    end if;

    update public.orders
       set pay_proof_path = v_proof,
           pay_ref = nullif(trim(coalesce(p_ref, '')), ''),
           pay_status = 'pending_confirm'
     where id = v_order.id;

    return v_order.id;
end;
$function$;

revoke all on function public.attach_payment_proof(uuid, text, text, text) from public;
grant execute on function public.attach_payment_proof(uuid, text, text, text) to anon, authenticated;
