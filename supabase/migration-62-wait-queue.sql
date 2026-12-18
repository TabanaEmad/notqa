-- migration 62: طابور انتظار العملاء
--
-- العميل بياخد دور من لينك أو QR في المحل، بيشوف رقمه وفاضل قبله كام، والوقت
-- المتوقع لدوره. الوقت المتوقع بيتحسب من إيقاع المحل نفسه: الوسيط بين كل نداء
-- واللي بعده، من أدوار حقيقية اتندت في آخر ٣٠ يوم. مفيش رقم بيتخترع: لو
-- الأدوار المسجلة أقل من ٥ فواصل، الدالة بترجّع null والشاشة بتقول كده.
--
-- كل الأرقام اللي بتوصل للعميل بتتحسب هنا. الشاشة بتعرض، مش بتحسب.
--
-- الطابور لكل صف محل (public.shops) — يعني لكل فرع لوحده، لأن الفرع في البرنامج
-- هو صف في shops. اليوم بتوقيت القاهرة، والطابور بيتصفّر مع بداية اليوم الجديد.
--
-- مفيش جدول قديم بيتغير: الجدولين جداد، والدوال جداد. مفيش دالة قديمة بتتعاد.
-- الجدولين مقفولين على العميل المباشر: الدوال بس هي الباب، وكل واحدة بتشوف مين
-- بينادي. التكرار بيستعمل نفس عدّاد اللعبة (game_guest_hit) — مش نظام عدّ تاني.
--
-- الرجوع (مش بيتنفذ لوحده): في آخر الملف، معلّق.

begin;

-- ---------------------------------------------------------------------------
-- ٠) فحص قبل أي تغيير: كل حاجة الملف ده بيعتمد عليها.
-- ---------------------------------------------------------------------------
do $pre$
declare
    v_bad text := '';
begin
    if to_regclass('public.shops') is null then
        v_bad := v_bad || ' public.shops مش موجود.';
    end if;
    if to_regprocedure('public.game_guest_hit(text,interval,integer)') is null then
        v_bad := v_bad || ' game_guest_hit مش موجودة — نفّذ migration-20 الأول.';
    end if;
    if to_regprocedure('private.has_role(uuid,public.shop_role[])') is null then
        v_bad := v_bad || ' private.has_role مش موجودة — منها بييجي دور صاحب المحل والكاشير.';
    end if;
    if v_bad <> '' then
        raise exception 'ميجريشن ٦٢ وقف قبل أي تغيير: %', v_bad;
    end if;
end $pre$;

-- ---------------------------------------------------------------------------
-- ١) إعدادات الطابور: مفتوح ولا مقفول
-- ---------------------------------------------------------------------------
create table if not exists public.queue_settings (
    shop_id uuid primary key references public.shops(id) on delete cascade,
    open boolean not null default false,
    updated_at timestamptz not null default now(),
    updated_by uuid
);
alter table public.queue_settings enable row level security;
revoke all on public.queue_settings from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- ٢) الأدوار
-- ---------------------------------------------------------------------------
create table if not exists public.queue_tickets (
    id uuid primary key default gen_random_uuid(),
    shop_id uuid not null references public.shops(id) on delete cascade,
    day date not null,
    number integer not null check (number > 0),
    -- اللي العميل بيحمل بيه دوره: مش رقم الموبايل، ومش رقم الدور. حد ياخد
    -- اللينك بتاعه ما يعرفش حاجة عن حد تاني.
    token text not null unique,
    name text not null,
    phone text,
    status text not null default 'waiting'
        check (status in ('waiting', 'called', 'done', 'cancelled', 'no_show')),
    joined_at timestamptz not null default now(),
    called_at timestamptz,
    closed_at timestamptz,
    closed_by text check (closed_by in ('shop', 'customer')),
    unique (shop_id, day, number)
);

create index if not exists queue_tickets_live on public.queue_tickets (shop_id, day, status, number);
create index if not exists queue_tickets_phone on public.queue_tickets (shop_id, day, phone);
create index if not exists queue_tickets_calls on public.queue_tickets (shop_id, called_at) where called_at is not null;

alter table public.queue_tickets enable row level security;
revoke all on public.queue_tickets from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- ٣) أدوات صغيرة
-- ---------------------------------------------------------------------------
create or replace function public.queue_today()
returns date
language sql
stable
set search_path = ''
as $function$
    select (now() at time zone 'Africa/Cairo')::date
$function$;
revoke all on function public.queue_today() from public, anon, authenticated;

-- الرقم المصري في مكان واحد: ١١ رقم يبدأ بـ٠١، أو نفس الرقم بكود البلد.
create or replace function public.queue_phone(p_text text)
returns text
language sql
immutable
set search_path = ''
as $function$
    select case
        when length(d) = 12 and left(d, 2) = '20' then '0' || substr(d, 3)
        when length(d) = 11 and left(d, 2) = '01' then d
        else null
    end
    from (select regexp_replace(coalesce(p_text, ''), '\D', '', 'g') as d) t
$function$;
revoke all on function public.queue_phone(text) from public, anon, authenticated;

-- إيقاع المحل: الوسيط بين كل نداء واللي بعده، من أدوار حقيقية.
-- الفواصل اللي أقل من ٣٠ ثانية (نداء بالغلط) أو أطول من ٣ ساعات (المحل قفل)
-- مش بتتحسب. أقل من ٥ فواصل = مفيش قياس، والجواب null مش رقم من الهوا.
create or replace function public.queue_pace(p_shop uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
    with calls as (
        select called_at,
               lag(called_at) over (partition by day order by called_at) as prev
        from public.queue_tickets
        where shop_id = p_shop
          and called_at is not null
          and day >= public.queue_today() - 30
    ), gaps as (
        select extract(epoch from (called_at - prev)) / 60 as minutes
        from calls
        where prev is not null
          and called_at - prev between interval '30 seconds' and interval '3 hours'
    )
    select case
        when count(*) >= 5 then jsonb_build_object(
            'minutes', round((percentile_cont(0.5) within group (order by minutes))::numeric, 1),
            'samples', count(*)
        )
        else null
    end
    from gaps
$function$;
revoke all on function public.queue_pace(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- ٤) العميل: يشوف الطابور ودوره
-- ---------------------------------------------------------------------------
create or replace function public.queue_public(p_shop uuid, p_token text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
    v_day date := public.queue_today();
    v_shop public.shops;
    v_open boolean := false;
    v_ticket public.queue_tickets;
    v_waiting int := 0;
    v_serving int;
    v_ahead int := 0;
    v_pace jsonb;
    v_last_call timestamptz;
    v_interval numeric;
    v_elapsed numeric;
    v_eta numeric;
    v_mine jsonb := null;
begin
    select * into v_shop from public.shops s where s.id = p_shop;
    if v_shop.id is null then
        return jsonb_build_object('ok', false, 'reason', 'no_shop');
    end if;

    select q.open into v_open from public.queue_settings q where q.shop_id = p_shop;
    v_open := coalesce(v_open, false);

    select count(*) into v_waiting
    from public.queue_tickets t
    where t.shop_id = p_shop and t.day = v_day and t.status = 'waiting';

    select min(t.number) into v_serving
    from public.queue_tickets t
    where t.shop_id = p_shop and t.day = v_day and t.status = 'called';

    v_pace := public.queue_pace(p_shop);
    v_interval := (v_pace ->> 'minutes')::numeric;

    select max(t.called_at) into v_last_call
    from public.queue_tickets t
    where t.shop_id = p_shop and t.day = v_day and t.called_at is not null;

    if p_token is not null and trim(p_token) <> '' then
        select * into v_ticket
        from public.queue_tickets t
        where t.shop_id = p_shop and t.day = v_day and t.token = trim(p_token);

        if v_ticket.id is not null then
            select count(*) into v_ahead
            from public.queue_tickets t
            where t.shop_id = p_shop and t.day = v_day
              and t.status = 'waiting' and t.number < v_ticket.number;

            if v_ticket.status = 'called' then
                v_eta := 0;
            elsif v_ticket.status = 'waiting' and v_interval is not null then
                -- فاضل قبلك (ahead) نداءات، وكل نداء بياخد الإيقاع. النداء الأخير
                -- اللي حصل النهاردة بيقلل أول فترة: اللي بيتخدم دلوقتي بياخد
                -- الباقي منها. مفيش نداء النهاردة = مفيش حد قدام الكاشير، فأول
                -- واحد في اللستة بيتندى على طول (مش بيستنى إيقاع كامل).
                if v_last_call is null then
                    v_eta := round(v_ahead * v_interval, 0);
                else
                    v_elapsed := greatest(0, extract(epoch from (now() - v_last_call)) / 60);
                    v_eta := round(
                        v_ahead * v_interval
                        + greatest(0, v_interval - least(v_elapsed, v_interval)),
                        0
                    );
                end if;
            end if;

            v_mine := jsonb_build_object(
                'number', v_ticket.number,
                'name', v_ticket.name,
                'status', v_ticket.status,
                'ahead', v_ahead,
                'joined_at', v_ticket.joined_at,
                'eta_minutes', case when v_eta is null then null else greatest(0, v_eta) end,
                'eta_at', case when v_eta is null then null
                              else now() + make_interval(mins => greatest(0, v_eta)::int) end,
                'token', v_ticket.token
            );
        end if;
    end if;

    return jsonb_build_object(
        'ok', true,
        'shop', v_shop.name,
        'open', v_open,
        'day', v_day,
        'now', now(),
        'waiting', v_waiting,
        'serving', v_serving,
        'pace', v_pace,
        'mine', v_mine
    );
end;
$function$;
revoke all on function public.queue_public(uuid, text) from public;
grant execute on function public.queue_public(uuid, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- ٥) العميل: ياخد دور
-- ---------------------------------------------------------------------------
create or replace function public.queue_join(p_shop uuid, p_name text, p_phone text, p_device text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_day date := public.queue_today();
    v_name text := left(nullif(trim(coalesce(p_name, '')), ''), 40);
    v_phone text := public.queue_phone(p_phone);
    v_device text := nullif(trim(coalesce(p_device, '')), '');
    v_open boolean := false;
    v_ticket public.queue_tickets;
    v_number int;
    v_token text;
begin
    if v_device is null or length(v_device) < 8 or length(v_device) > 64 then
        return jsonb_build_object('ok', false, 'reason', 'bad_device');
    end if;
    if v_name is null or length(v_name) < 2 then
        return jsonb_build_object('ok', false, 'reason', 'bad_name');
    end if;
    if v_phone is null then
        return jsonb_build_object('ok', false, 'reason', 'bad_phone');
    end if;
    if not exists (select 1 from public.shops s where s.id = p_shop) then
        return jsonb_build_object('ok', false, 'reason', 'no_shop');
    end if;
    if not public.game_guest_hit('queue:' || p_shop || ':' || v_device || ':join', interval '10 minutes', 6) then
        return jsonb_build_object('ok', false, 'reason', 'too_many');
    end if;

    select q.open into v_open from public.queue_settings q where q.shop_id = p_shop;
    if not coalesce(v_open, false) then
        return jsonb_build_object('ok', false, 'reason', 'closed');
    end if;

    -- نفس الرقم مرتين في يوم واحد = دور واحد، مش دورين. العميل اللي بيحدّث
    -- الصفحة أو بيرجع يفتح اللينك بيلاقي دوره بدل ما ياخد دور تاني.
    select * into v_ticket
    from public.queue_tickets t
    where t.shop_id = p_shop and t.day = v_day and t.phone = v_phone
      and t.status in ('waiting', 'called')
    order by t.number
    limit 1;
    if v_ticket.id is not null then
        return jsonb_build_object('ok', true, 'existing', true)
               || public.queue_public(p_shop, v_ticket.token);
    end if;

    -- رقم الدور بيتولد تحت قفل على (المحل + اليوم)، عشان دورين ما ياخدوش نفس الرقم.
    perform pg_advisory_xact_lock(hashtext(p_shop::text || ':' || v_day::text));

    select coalesce(max(t.number), 0) + 1 into v_number
    from public.queue_tickets t
    where t.shop_id = p_shop and t.day = v_day;

    v_token := replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);

    insert into public.queue_tickets (shop_id, day, number, token, name, phone)
    values (p_shop, v_day, v_number, v_token, v_name, v_phone);

    return jsonb_build_object('ok', true, 'existing', false)
           || public.queue_public(p_shop, v_token);
end;
$function$;
revoke all on function public.queue_join(uuid, text, text, text) from public;
grant execute on function public.queue_join(uuid, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- ٦) العميل: رجّع لي دوري (جهاز تاني، أو الصفحة اتقفلت)
-- ---------------------------------------------------------------------------
create or replace function public.queue_mine(p_shop uuid, p_phone text, p_device text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_day date := public.queue_today();
    v_phone text := public.queue_phone(p_phone);
    v_device text := nullif(trim(coalesce(p_device, '')), '');
    v_ticket public.queue_tickets;
begin
    if v_device is null or length(v_device) < 8 or length(v_device) > 64 then
        return jsonb_build_object('ok', false, 'reason', 'bad_device');
    end if;
    if v_phone is null then
        return jsonb_build_object('ok', false, 'reason', 'bad_phone');
    end if;
    -- البحث بالرقم باب تاني: بيتعدّ، عشان حد ما يلف على أرقام ويشوف أدوارها.
    if not public.game_guest_hit('queue:' || p_shop || ':' || v_device || ':mine', interval '1 hour', 20) then
        return jsonb_build_object('ok', false, 'reason', 'too_many');
    end if;

    select * into v_ticket
    from public.queue_tickets t
    where t.shop_id = p_shop and t.day = v_day and t.phone = v_phone
      and t.status in ('waiting', 'called')
    order by t.number
    limit 1;

    if v_ticket.id is null then
        return jsonb_build_object('ok', false, 'reason', 'none');
    end if;
    return public.queue_public(p_shop, v_ticket.token);
end;
$function$;
revoke all on function public.queue_mine(uuid, text, text) from public;
grant execute on function public.queue_mine(uuid, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- ٧) العميل: يلغي دوره
-- ---------------------------------------------------------------------------
create or replace function public.queue_cancel(p_shop uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_day date := public.queue_today();
    v_ticket public.queue_tickets;
begin
    select * into v_ticket
    from public.queue_tickets t
    where t.shop_id = p_shop and t.day = v_day and t.token = trim(coalesce(p_token, ''))
      and t.status in ('waiting', 'called');

    if v_ticket.id is null then
        return jsonb_build_object('ok', false, 'reason', 'none');
    end if;

    update public.queue_tickets
       set status = 'cancelled', closed_at = now(), closed_by = 'customer'
     where id = v_ticket.id;

    return public.queue_public(p_shop, v_ticket.token);
end;
$function$;
revoke all on function public.queue_cancel(uuid, text) from public;
grant execute on function public.queue_cancel(uuid, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- ٨) المحل: شاشة الطابور
-- ---------------------------------------------------------------------------
create or replace function public.queue_staff_board(p_shop uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
    v_day date := public.queue_today();
    v_open boolean := false;
begin
    if not private.has_role(p_shop, array['owner', 'cashier']::public.shop_role[]) then
        raise exception 'شاشة الطابور لصاحب المحل والكاشير بس.' using errcode = '42501';
    end if;

    select q.open into v_open from public.queue_settings q where q.shop_id = p_shop;

    return jsonb_build_object(
        'ok', true,
        'day', v_day,
        'open', coalesce(v_open, false),
        'now', now(),
        'waiting', (
            select coalesce(jsonb_agg(jsonb_build_object(
                'id', t.id,
                'number', t.number,
                'name', t.name,
                'phone', t.phone,
                'joined_at', t.joined_at,
                'waited_minutes', floor(extract(epoch from (now() - t.joined_at)) / 60)::int
            ) order by t.number), '[]'::jsonb)
            from public.queue_tickets t
            where t.shop_id = p_shop and t.day = v_day and t.status = 'waiting'
        ),
        'serving', (
            select coalesce(jsonb_agg(jsonb_build_object(
                'id', t.id,
                'number', t.number,
                'name', t.name,
                'phone', t.phone,
                'joined_at', t.joined_at,
                'called_at', t.called_at,
                'called_minutes', floor(extract(epoch from (now() - t.called_at)) / 60)::int
            ) order by t.called_at), '[]'::jsonb)
            from public.queue_tickets t
            where t.shop_id = p_shop and t.day = v_day and t.status = 'called'
        ),
        'finished', (
            select coalesce(jsonb_agg(jsonb_build_object(
                'id', t.id,
                'number', t.number,
                'name', t.name,
                'status', t.status,
                'closed_at', t.closed_at
            ) order by t.closed_at desc nulls last), '[]'::jsonb)
            from (
                select * from public.queue_tickets
                where shop_id = p_shop and day = v_day
                  and status in ('done', 'cancelled', 'no_show')
                order by closed_at desc nulls last
                limit 30
            ) t
        ),
        'counts', jsonb_build_object(
            'waiting', (select count(*) from public.queue_tickets t where t.shop_id = p_shop and t.day = v_day and t.status = 'waiting'),
            'done', (select count(*) from public.queue_tickets t where t.shop_id = p_shop and t.day = v_day and t.status = 'done'),
            'no_show', (select count(*) from public.queue_tickets t where t.shop_id = p_shop and t.day = v_day and t.status = 'no_show'),
            'cancelled', (select count(*) from public.queue_tickets t where t.shop_id = p_shop and t.day = v_day and t.status = 'cancelled')
        ),
        'pace', public.queue_pace(p_shop)
    );
end;
$function$;
revoke all on function public.queue_staff_board(uuid) from public;
grant execute on function public.queue_staff_board(uuid) to authenticated;

create or replace function public.queue_set_open(p_shop uuid, p_open boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
    if not private.has_role(p_shop, array['owner', 'cashier']::public.shop_role[]) then
        raise exception 'فتح الطابور وقفله لصاحب المحل والكاشير بس.' using errcode = '42501';
    end if;

    insert into public.queue_settings (shop_id, open, updated_at, updated_by)
    values (p_shop, coalesce(p_open, false), now(), auth.uid())
    on conflict (shop_id) do update
        set open = excluded.open, updated_at = now(), updated_by = excluded.updated_by;

    return jsonb_build_object('ok', true, 'open', coalesce(p_open, false));
end;
$function$;
revoke all on function public.queue_set_open(uuid, boolean) from public;
grant execute on function public.queue_set_open(uuid, boolean) to authenticated;

create or replace function public.queue_call_next(p_shop uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_day date := public.queue_today();
    v_ticket public.queue_tickets;
begin
    if not private.has_role(p_shop, array['owner', 'cashier']::public.shop_role[]) then
        raise exception 'نداء الدور لصاحب المحل والكاشير بس.' using errcode = '42501';
    end if;

    select * into v_ticket
    from public.queue_tickets t
    where t.shop_id = p_shop and t.day = v_day and t.status = 'waiting'
    order by t.number
    limit 1
    for update;

    if v_ticket.id is null then
        return jsonb_build_object('ok', false, 'reason', 'empty');
    end if;

    update public.queue_tickets set status = 'called', called_at = now() where id = v_ticket.id;
    return jsonb_build_object('ok', true, 'number', v_ticket.number, 'name', v_ticket.name);
end;
$function$;
revoke all on function public.queue_call_next(uuid) from public;
grant execute on function public.queue_call_next(uuid) to authenticated;

-- نداء دور بعينه (العميل اللي واقف قدام الكاشير، مش اللي في اللستة).
create or replace function public.queue_call(p_shop uuid, p_ticket uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_ticket public.queue_tickets;
begin
    if not private.has_role(p_shop, array['owner', 'cashier']::public.shop_role[]) then
        raise exception 'نداء الدور لصاحب المحل والكاشير بس.' using errcode = '42501';
    end if;

    update public.queue_tickets
       set status = 'called', called_at = now()
     where id = p_ticket and shop_id = p_shop and day = public.queue_today()
       and status = 'waiting'
    returning * into v_ticket;

    if v_ticket.id is null then
        return jsonb_build_object('ok', false, 'reason', 'not_waiting');
    end if;
    return jsonb_build_object('ok', true, 'number', v_ticket.number, 'name', v_ticket.name);
end;
$function$;
revoke all on function public.queue_call(uuid, uuid) from public;
grant execute on function public.queue_call(uuid, uuid) to authenticated;

create or replace function public.queue_close(p_shop uuid, p_ticket uuid, p_how text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_how text := coalesce(p_how, '');
    v_ticket public.queue_tickets;
begin
    if not private.has_role(p_shop, array['owner', 'cashier']::public.shop_role[]) then
        raise exception 'إغلاق الدور لصاحب المحل والكاشير بس.' using errcode = '42501';
    end if;
    if v_how not in ('done', 'no_show', 'cancelled') then
        return jsonb_build_object('ok', false, 'reason', 'bad_how');
    end if;

    update public.queue_tickets
       set status = v_how, closed_at = now(), closed_by = 'shop'
     where id = p_ticket and shop_id = p_shop and day = public.queue_today()
       and status in ('waiting', 'called')
    returning * into v_ticket;

    if v_ticket.id is null then
        return jsonb_build_object('ok', false, 'reason', 'not_open_ticket');
    end if;
    return jsonb_build_object('ok', true, 'status', v_how, 'number', v_ticket.number);
end;
$function$;
revoke all on function public.queue_close(uuid, uuid, text) from public;
grant execute on function public.queue_close(uuid, uuid, text) to authenticated;

-- إضافة دور من الكاشير: اللي واقف قدامه ومش معاه موبايل، أو مش قادر يفتح اللينك.
create or replace function public.queue_add(p_shop uuid, p_name text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_day date := public.queue_today();
    v_name text := left(nullif(trim(coalesce(p_name, '')), ''), 40);
    v_phone text := public.queue_phone(p_phone);
    v_number int;
begin
    if not private.has_role(p_shop, array['owner', 'cashier']::public.shop_role[]) then
        raise exception 'إضافة دور من المحل لصاحب المحل والكاشير بس.' using errcode = '42501';
    end if;
    if v_name is null or length(v_name) < 2 then
        return jsonb_build_object('ok', false, 'reason', 'bad_name');
    end if;
    if nullif(trim(coalesce(p_phone, '')), '') is not null and v_phone is null then
        return jsonb_build_object('ok', false, 'reason', 'bad_phone');
    end if;

    perform pg_advisory_xact_lock(hashtext(p_shop::text || ':' || v_day::text));

    select coalesce(max(t.number), 0) + 1 into v_number
    from public.queue_tickets t
    where t.shop_id = p_shop and t.day = v_day;

    insert into public.queue_tickets (shop_id, day, number, token, name, phone)
    values (p_shop, v_day, v_number,
            replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8),
            v_name, v_phone);

    return jsonb_build_object('ok', true, 'number', v_number, 'name', v_name);
end;
$function$;
revoke all on function public.queue_add(uuid, text, text) from public;
grant execute on function public.queue_add(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- ٩) الشكل اللي الملف سابه: يتأكد قبل الـcommit، مش بعده.
-- ---------------------------------------------------------------------------
do $post$
declare
    v_missing text := '';
begin
    if to_regclass('public.queue_tickets') is null or to_regclass('public.queue_settings') is null then
        raise exception 'جداول الطابور مش موجودة بعد الإنشاء.';
    end if;
    if to_regprocedure('public.queue_public(uuid,text)') is null
       or to_regprocedure('public.queue_join(uuid,text,text,text)') is null
       or to_regprocedure('public.queue_mine(uuid,text,text)') is null
       or to_regprocedure('public.queue_cancel(uuid,text)') is null
       or to_regprocedure('public.queue_staff_board(uuid)') is null
       or to_regprocedure('public.queue_set_open(uuid,boolean)') is null
       or to_regprocedure('public.queue_call_next(uuid)') is null
       or to_regprocedure('public.queue_call(uuid,uuid)') is null
       or to_regprocedure('public.queue_close(uuid,uuid,text)') is null
       or to_regprocedure('public.queue_add(uuid,text,text)') is null then
        v_missing := v_missing || ' دالة من دوال الطابور ناقصة.';
    end if;
    if not has_function_privilege('anon', 'public.queue_public(uuid,text)', 'execute') then
        v_missing := v_missing || ' queue_public مش مفتوحة للزائر.';
    end if;
    if has_function_privilege('anon', 'public.queue_staff_board(uuid)', 'execute') then
        v_missing := v_missing || ' queue_staff_board مفتوحة للزائر — المفروض لأ.';
    end if;
    if v_missing <> '' then
        raise exception 'ميجريشن ٦٢: %', v_missing;
    end if;
end $post$;

commit;

-- الرجوع (بيتنفذ بإيد، مش لوحده):
--   begin;
--   drop function if exists public.queue_add(uuid,text,text);
--   drop function if exists public.queue_close(uuid,uuid,text);
--   drop function if exists public.queue_call(uuid,uuid);
--   drop function if exists public.queue_call_next(uuid);
--   drop function if exists public.queue_set_open(uuid,boolean);
--   drop function if exists public.queue_staff_board(uuid);
--   drop function if exists public.queue_cancel(uuid,text);
--   drop function if exists public.queue_mine(uuid,text,text);
--   drop function if exists public.queue_join(uuid,text,text,text);
--   drop function if exists public.queue_public(uuid,text);
--   drop function if exists public.queue_pace(uuid);
--   drop function if exists public.queue_phone(text);
--   drop function if exists public.queue_today();
--   drop table if exists public.queue_tickets;
--   drop table if exists public.queue_settings;
--   commit;
