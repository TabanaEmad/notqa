-- Apply after the existing open_shift, close_shift and shift_expected RPCs.
-- Receipt and operation commit together. The original RPCs still enforce shift
-- rules and calculate money. The receipt is not directly accessible to clients.
begin;

-- Fail before creating any objects if the deployed legacy RPCs differ.
do $$
begin
    if to_regprocedure('public.open_shift(uuid,numeric,uuid)') is null
       or to_regprocedure('public.close_shift(uuid,numeric,text)') is null
       or to_regprocedure('public.shift_expected(uuid)') is null then
        raise exception 'Verify the installed shift RPC signatures before applying migration 54.';
    end if;
end;
$$;

create table public.shift_operation_receipts (
    id uuid primary key,
    shop_id uuid not null references public.shops(id) on delete cascade,
    actor uuid not null,
    action text not null check (action in ('open', 'close')),
    request jsonb not null,
    shift_id uuid not null,
    recorded_at timestamptz not null default now()
);
alter table public.shift_operation_receipts enable row level security;
revoke all on public.shift_operation_receipts from public, anon, authenticated;

create function public.replay_shift_operation(
    p_id uuid, p_shop uuid, p_action text, p_value numeric,
    p_shift uuid, p_local_open boolean, p_note text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid uuid := auth.uid();
    v_receipt public.shift_operation_receipts;
    v_request jsonb := jsonb_build_array(p_action, p_value, p_shift, p_local_open, p_note);
    v_shift uuid;
    v_expected numeric;
begin
    if v_uid is null or public.is_shop_member(p_shop) is not true then
        raise exception 'الحساب ده مش عضو في المحل.' using errcode = '42501';
    end if;
    if p_id is null or p_action is null or p_action not in ('open', 'close')
       or p_value is null or p_value::text in ('NaN', 'Infinity', '-Infinity') or p_value < 0 then
        raise exception 'عملية الوردية مش صحيحة.' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
    select * into v_receipt from public.shift_operation_receipts where id = p_id;
    if found then
        if v_receipt.shop_id <> p_shop or v_receipt.actor <> v_uid or v_receipt.request <> v_request then
            raise exception 'معرّف عملية الوردية مش مطابق.' using errcode = '22023';
        end if;
        return v_receipt.shift_id;
    end if;
    if p_action = 'open' then
        v_shift := public.open_shift(p_shop => p_shop, p_float => p_value, p_staff => null::uuid);
    else
        if p_local_open then
            select r.shift_id into v_shift from public.shift_operation_receipts r
            where r.id = p_shift and r.shop_id = p_shop and r.actor = v_uid and r.action = 'open';
        else
            v_shift := p_shift;
        end if;
        if not exists (select 1 from public.shifts s where s.id = v_shift and s.shop_id = p_shop and s.status::text = 'open' for update) then
            raise exception 'الوردية مش مفتوحة. راجع حالة الفتح قبل القفل.' using errcode = 'P0002';
        end if;
        -- Check immediately before close, after prior queued movements landed.
        -- When offline the form asks for a note because expected is not known.
        if nullif(btrim(p_note), '') is null then
            v_expected := (public.shift_expected(v_shift)->>'expected')::numeric;
            if v_expected is null or round(abs(p_value - v_expected), 2) >= 0.01 then
                raise exception 'في فرق في الوردية. اكتب سببه قبل ما تقفلها.' using errcode = '22023';
            end if;
        end if;
        perform public.close_shift(p_shift => v_shift, p_counted => p_value, p_note => nullif(btrim(p_note), ''));
    end if;
    insert into public.shift_operation_receipts (id, shop_id, actor, action, request, shift_id)
    values (p_id, p_shop, v_uid, p_action, v_request, v_shift);
    return v_shift;
end;
$$;
revoke all on function public.replay_shift_operation(uuid, uuid, text, numeric, uuid, boolean, text) from public, anon;
grant execute on function public.replay_shift_operation(uuid, uuid, text, numeric, uuid, boolean, text) to authenticated;
commit;
