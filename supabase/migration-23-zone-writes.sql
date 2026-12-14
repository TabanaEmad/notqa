-- migration 23: the owner can add, edit and stop a delivery zone.
--
-- delivery_zones has the policy `delivery_zones_write` and it is correct, but the
-- table's ACL gives `authenticated` read only (rDxtm). Postgres checks the table
-- privilege before RLS, so a plain INSERT or PATCH from the owner's own account is
-- refused with 42501 and the policy never runs.
--
-- The fix is not to hand out write on the table. It is the same shape as
-- set_shop_settings: three functions that check the owner themselves and write
-- with the definer's rights. Stopping a zone is a flag, not a delete, so the
-- orders that already name it keep their zone.

-- ---------- add ----------
create or replace function public.add_zone(p_shop uuid, p_name text, p_fee numeric)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_name text := trim(coalesce(p_name, ''));
    v_fee numeric := coalesce(p_fee, 0);
    v_id uuid;
begin
    if not public.is_shop_owner(p_shop) then
        raise exception 'المناطق من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;
    if length(v_name) < 2 then
        raise exception 'اكتب اسم المنطقة.' using errcode = '22023';
    end if;
    if v_fee < 0 then
        raise exception 'الرسوم مش ممكن تكون بالسالب.' using errcode = '22023';
    end if;
    insert into public.delivery_zones (shop_id, name, fee, active)
    values (p_shop, left(v_name, 60), v_fee, true)
    returning id into v_id;
    return v_id;
end;
$function$;

revoke all on function public.add_zone(uuid, text, numeric) from public;
grant execute on function public.add_zone(uuid, text, numeric) to authenticated;

-- ---------- edit ----------
create or replace function public.update_zone(p_zone uuid, p_name text, p_fee numeric)
returns public.delivery_zones
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_shop uuid;
    v_name text := trim(coalesce(p_name, ''));
    v_fee numeric := coalesce(p_fee, 0);
    v_row public.delivery_zones;
begin
    select z.shop_id into v_shop from public.delivery_zones z where z.id = p_zone;
    if v_shop is null then
        raise exception 'المنطقة دي مش موجودة.' using errcode = '22023';
    end if;
    if not public.is_shop_owner(v_shop) then
        raise exception 'المناطق من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;
    if length(v_name) < 2 then
        raise exception 'اكتب اسم المنطقة.' using errcode = '22023';
    end if;
    if v_fee < 0 then
        raise exception 'الرسوم مش ممكن تكون بالسالب.' using errcode = '22023';
    end if;
    update public.delivery_zones
        set name = left(v_name, 60), fee = v_fee
        where id = p_zone
        returning * into v_row;
    return v_row;
end;
$function$;

revoke all on function public.update_zone(uuid, text, numeric) from public;
grant execute on function public.update_zone(uuid, text, numeric) to authenticated;

-- ---------- stop and start ----------
-- A zone is switched off, never deleted: an old order still shows the area it was
-- sent to.
create or replace function public.set_zone_active(p_zone uuid, p_active boolean)
returns public.delivery_zones
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_shop uuid;
    v_row public.delivery_zones;
begin
    select z.shop_id into v_shop from public.delivery_zones z where z.id = p_zone;
    if v_shop is null then
        raise exception 'المنطقة دي مش موجودة.' using errcode = '22023';
    end if;
    if not public.is_shop_owner(v_shop) then
        raise exception 'المناطق من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;
    update public.delivery_zones set active = coalesce(p_active, false) where id = p_zone returning * into v_row;
    return v_row;
end;
$function$;

revoke all on function public.set_zone_active(uuid, boolean) from public;
grant execute on function public.set_zone_active(uuid, boolean) to authenticated;

-- ---------- a privilege nobody needs ----------
revoke truncate on public.delivery_zones from anon, authenticated;
