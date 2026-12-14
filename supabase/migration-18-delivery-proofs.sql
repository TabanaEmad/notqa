-- migration 18: the customer's payment proof, and the zones a stranger may see.
--
-- Three pieces, all of them additive: nothing here changes a table, a column or an
-- existing function, and running it twice is safe.
--
--   * list_public_zones  — the delivery areas, for a page with no session.
--   * attach_payment_proof — the customer attaches their transfer, keyed by the
--     tracking token they already hold. It never touches money.
--   * a private bucket for the picture, with the smallest policy that works.

-- ---------- 1) the zones, publicly ----------
-- Only the live ones, and only three columns: a stranger has no business with the
-- sort order, the switch, or any other shop's areas.
create or replace function public.list_public_zones(p_shop uuid)
returns table(
    id uuid,
    name text,
    fee numeric
)
language sql
stable
security definer
set search_path = ''
as $function$
    select z.id, z.name, z.fee
    from public.delivery_zones z
    where z.shop_id = p_shop
      and z.active
    order by z.sort_order, z.name;
$function$;

revoke all on function public.list_public_zones(uuid) from public;
grant execute on function public.list_public_zones(uuid) to anon, authenticated;

-- ---------- 2) the customer attaches their transfer ----------
-- The tracking token is the key: it is what the customer already holds, and it is
-- unguessable. The order must still be unpaid, the proof must be a real path, and
-- no amount on the order is ever written from here — the shop confirms the money,
-- this only says «المبلغ ده اتحوّل، وده الإثبات».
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
begin
    select * into v_order
    from public.orders o
    where o.id = p_order
      and o.public_token = p_token
    for update;

    if v_order.id is null then
        raise exception 'الطلب مش موجود.' using errcode = '22023';
    end if;

    -- 'unpaid' is what a fresh order carries; anything else means somebody has
    -- already looked at a proof for it, and this must not overwrite that.
    if coalesce(v_order.pay_status, 'unpaid') <> 'unpaid' then
        raise exception 'إثبات التحويل اتسجل قبل كده، والمحل بيراجعه.' using errcode = '22023';
    end if;

    if v_proof is null then
        raise exception 'ارفع صورة التحويل الأول.' using errcode = '22023';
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

-- ---------- 3) the bucket the picture goes in ----------
-- Private, five megabytes, pictures only. A proof is a bank screenshot, not a
-- photo library.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/heic'])
on conflict (id) do update
    set public = false,
        file_size_limit = 5242880,
        allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic'];

-- Who may write a file: the customer, with no session, on the path
-- {shop}/{order}/…, and only while that order is still unpaid. The check reads the
-- path, so a stranger cannot hang a file on somebody else's order.
create or replace function public.proof_upload_allowed(p_path text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
    v_parts text[];
    v_shop uuid;
    v_order uuid;
begin
    v_parts := string_to_array(coalesce(p_path, ''), '/');
    if array_length(v_parts, 1) is null or array_length(v_parts, 1) < 3 then
        return false;
    end if;
    begin
        v_shop := v_parts[1]::uuid;
        v_order := v_parts[2]::uuid;
    exception when others then
        return false;
    end;
    return exists (
        select 1 from public.orders o
        where o.id = v_order
          and o.shop_id = v_shop
          and coalesce(o.pay_status, 'unpaid') = 'unpaid'
    );
end;
$function$;

revoke all on function public.proof_upload_allowed(text) from public;
grant execute on function public.proof_upload_allowed(text) to anon, authenticated;

drop policy if exists payment_proofs_upload on storage.objects;
create policy payment_proofs_upload on storage.objects
    for insert to anon, authenticated
    with check (bucket_id = 'payment-proofs' and public.proof_upload_allowed(name));

-- Who may read it: the shop's own members, and nobody else. The owner sees the
-- proof in the order's screen; the customer keeps their copy on their phone.
drop policy if exists payment_proofs_read on storage.objects;
create policy payment_proofs_read on storage.objects
    for select to authenticated
    using (
        bucket_id = 'payment-proofs'
        and public.is_shop_member(((storage.foldername(name))[1])::uuid)
    );
