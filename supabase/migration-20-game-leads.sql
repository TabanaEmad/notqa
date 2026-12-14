-- migration 20: the visitor who plays the game and leaves a number.
--
-- The game itself is built on the shop's customers: a round is played with a card
-- code. A visitor in an advert has no card, so this file adds only the part that
-- does not touch the game's own logic — the table a number lands in, and the
-- owner's view of it. The guest round functions come next, once the round logic is
-- in hand.
--
-- Additive: one table, four functions, no existing table or function touched.

create table if not exists public.game_leads (
    id uuid primary key default gen_random_uuid(),
    shop_id uuid not null references public.shops(id) on delete cascade,
    -- The visitor's own number, as digits: 01XXXXXXXXX.
    phone text not null,
    nickname text,
    score integer not null default 0 check (score >= 0),
    round_date date not null default ((now() at time zone 'Africa/Cairo')::date),
    created_at timestamptz not null default now(),
    -- One row per number per day: a visitor who leaves their number twice does not
    -- become two leads.
    unique (shop_id, phone, round_date)
);

create index if not exists game_leads_shop_day on public.game_leads (shop_id, round_date desc, created_at desc);

alter table public.game_leads enable row level security;

-- No client reads or writes the table directly: the four functions below are the
-- only door, and each one checks who is calling.
revoke all on table public.game_leads from anon, authenticated;

-- ---------- the visitor leaves a number ----------
create or replace function public.game_guest_lead(
    p_shop uuid,
    p_phone text,
    p_nickname text default null,
    p_score integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
    v_phone text;
    v_name text := left(nullif(trim(coalesce(p_nickname, '')), ''), 30);
    v_id uuid;
begin
    -- An Egyptian mobile: 11 digits starting 01, or the same number with the
    -- country code in front.
    if v_digits like '20%' and length(v_digits) = 12 then
        v_digits := '0' || substr(v_digits, 3);
    end if;
    if length(v_digits) <> 11 or left(v_digits, 2) <> '01' then
        raise exception 'الرقم لازم يكون موبايل مصري، ١١ رقم ويبدأ بـ٠١.' using errcode = '22023';
    end if;
    v_phone := v_digits;

    insert into public.game_leads (shop_id, phone, nickname, score)
    values (p_shop, v_phone, v_name, greatest(coalesce(p_score, 0), 0))
    on conflict (shop_id, phone, round_date) do update
        set score = greatest(public.game_leads.score, excluded.score),
            nickname = coalesce(excluded.nickname, public.game_leads.nickname)
    returning id into v_id;

    return v_id;
end;
$function$;

revoke all on function public.game_guest_lead(uuid, text, text, integer) from public;
grant execute on function public.game_guest_lead(uuid, text, text, integer) to anon, authenticated;

-- ---------- the owner's list ----------
create or replace function public.game_leads_list(p_shop uuid, p_limit integer default 100)
returns table(
    id uuid,
    phone text,
    nickname text,
    score integer,
    round_date date,
    created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
    if not public.is_shop_owner(p_shop) then
        raise exception 'أرقام اللي لعبوا من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;
    return query
        select l.id, l.phone, l.nickname, l.score, l.round_date, l.created_at
        from public.game_leads l
        where l.shop_id = p_shop
        order by l.created_at desc
        limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$function$;

revoke all on function public.game_leads_list(uuid, integer) from public;
grant execute on function public.game_leads_list(uuid, integer) to authenticated;

create or replace function public.game_leads_count(p_shop uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
    v_count integer;
begin
    if not public.is_shop_owner(p_shop) then
        raise exception 'أرقام اللي لعبوا من صلاحية صاحب المحل بس.' using errcode = '42501';
    end if;
    select count(*)::int into v_count from public.game_leads l where l.shop_id = p_shop;
    return coalesce(v_count, 0);
end;
$function$;

revoke all on function public.game_leads_count(uuid) from public;
grant execute on function public.game_leads_count(uuid) to authenticated;
