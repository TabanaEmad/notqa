-- migration 20: a visitor plays the game from an advert, without a card.
--
-- The game is built on the shop's customers: a round is played with a card code,
-- and game_plays.customer_id is NOT NULL with one play per customer per round.
-- A visitor in an advert has no card and no customer row, so this file does not
-- build a second game beside the first one — the same round, the same scoring,
-- the same board, with the visitor identified by their device instead of a card.
--
-- Additive except for one widening on game_plays (a column nullable, a column
-- added, one constraint replaced by two partial indexes). No existing function is
-- redefined; the guest versions are new functions that follow the customer ones
-- line for line.

-- ---------- game_plays: a play can belong to a device instead of a customer ----------

alter table public.game_plays alter column customer_id drop not null;
alter table public.game_plays add column if not exists device_key text;

-- The old unique (round_id, customer_id) would treat every guest as the same
-- NULL customer, so the second guest of the day would collide with the first.
-- Two partial indexes say the same thing the old constraint said, per side.
do $$
declare
    c record;
begin
    for c in
        select conname from pg_constraint
        where conrelid = 'public.game_plays'::regclass
          and contype = 'u'
          and pg_get_constraintdef(oid) ilike '%(round_id, customer_id)%'
    loop
        execute format('alter table public.game_plays drop constraint %I', c.conname);
    end loop;
end $$;

create unique index if not exists game_plays_round_customer on public.game_plays (round_id, customer_id) where customer_id is not null;
create unique index if not exists game_plays_round_device on public.game_plays (round_id, device_key) where device_key is not null;

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'game_plays_who' and conrelid = 'public.game_plays'::regclass) then
        alter table public.game_plays add constraint game_plays_who check (customer_id is not null or device_key is not null);
    end if;
end $$;

-- ---------- the guest counter ----------
-- game_hit is not granted to anon and its return contract is not visible from
-- outside, so the guest limits use the same table with explicit semantics: a
-- window that has run out starts again at one try.
create or replace function public.game_guest_hit(p_key text, p_window interval, p_max integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_row public.game_limits;
begin
    insert into public.game_limits (key, window_start, tries)
    values (p_key, now(), 1)
    on conflict (key) do update
        set tries = case when public.game_limits.window_start < now() - p_window then 1 else public.game_limits.tries + 1 end,
            window_start = case when public.game_limits.window_start < now() - p_window then now() else public.game_limits.window_start end
    returning * into v_row;
    return v_row.tries <= p_max;
end;
$function$;

revoke all on function public.game_guest_hit(text, interval, integer) from public;

-- ---------- the visitor asks for today's round ----------
create or replace function public.game_guest_questions(p_shop uuid, p_device text)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
    v_device text := nullif(trim(coalesce(p_device, '')), '');
    v_on boolean;
    v_round game_rounds;
    v_day date := (now() at time zone 'Africa/Cairo')::date;
begin
    -- The device id is the visitor's only identity: too short and two visitors
    -- would share one, too long and it is not an id.
    if v_device is null or length(v_device) < 8 or length(v_device) > 64 then
        return jsonb_build_object('ok', false, 'reason', 'bad_device');
    end if;
    if not public.game_guest_hit('guest:' || p_shop || ':' || v_device || ':q', interval '1 minute', 20) then
        return jsonb_build_object('ok', false, 'reason', 'too_many');
    end if;

    select coalesce(contest_on, false) into v_on from game_settings where shop_id = p_shop;
    if not coalesce(v_on, false) then
        return jsonb_build_object('ok', false, 'reason', 'closed');
    end if;

    select * into v_round from game_rounds where shop_id = p_shop and day = v_day;
    if v_round.id is null then
        insert into game_rounds (shop_id, day, film_ids)
        select p_shop, v_day, array_agg(id) from (select id from game_films where active order by md5(id::text || v_day::text) limit 5) pick
        returning * into v_round;
    end if;

    return jsonb_build_object(
        'ok', true,
        'round', v_round.id,
        'played', exists (select 1 from game_plays where round_id = v_round.id and device_key = v_device),
        'films', (
            select jsonb_agg(
                jsonb_build_object(
                    'i', t.ord - 1,
                    'clues', f.clues,
                    'options', (
                        select jsonb_agg(jsonb_build_object('id', o.id, 'title', o.title) order by md5(o.id::text || (t.ord)::text))
                        from (
                            (select id, title from game_films where active and id <> f.id order by md5(id::text || v_round.id::text || (t.ord)::text) limit 3)
                            union all
                            (select f.id, f.title)
                        ) o
                    )
                )
                order by t.ord
            )
            from unnest(v_round.film_ids) with ordinality as t(fid, ord)
            join game_films f on f.id = t.fid
        )
    );
end;
$function$;

revoke all on function public.game_guest_questions(uuid, text) from public;
grant execute on function public.game_guest_questions(uuid, text) to anon, authenticated;

-- ---------- the visitor answers ----------
create or replace function public.game_guest_submit(p_shop uuid, p_device text, p_nickname text, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
    v_device text := nullif(trim(coalesce(p_device, '')), '');
    v_round game_rounds;
    v_score int := 0;
    v_rank int;
    v_nick text;
begin
    if v_device is null or length(v_device) < 8 or length(v_device) > 64 then
        return jsonb_build_object('ok', false, 'reason', 'bad_device');
    end if;
    if not public.game_guest_hit('guest:' || p_shop || ':' || v_device || ':s', interval '1 minute', 10) then
        return jsonb_build_object('ok', false, 'reason', 'too_many');
    end if;

    select * into v_round from game_rounds where shop_id = p_shop and day = (now() at time zone 'Africa/Cairo')::date;
    if v_round.id is null then
        return jsonb_build_object('ok', false, 'reason', 'no_round');
    end if;
    if exists (select 1 from game_plays where round_id = v_round.id and device_key = v_device) then
        return jsonb_build_object('ok', false, 'reason', 'played');
    end if;
    if jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) > 10 then
        return jsonb_build_object('ok', false, 'reason', 'bad_answers');
    end if;

    -- Same scoring as game_submit: a right pick is worth 4 minus the clue it took.
    with given as (
        select (a ->> 'i')::int as i, (a ->> 'pick')::uuid as pick, greatest(1, least(3, (a ->> 'clue')::int)) as clue
        from jsonb_array_elements(p_answers) a
    )
    select coalesce(sum(case when g.pick = v_round.film_ids[g.i + 1] then 4 - g.clue else 0 end), 0) into v_score from given g;

    v_nick := left(coalesce(nullif(trim(p_nickname), ''), 'لاعب'), 20);
    if length(v_nick) < 2 then
        v_nick := 'لاعب';
    end if;

    begin
        insert into game_plays (round_id, shop_id, customer_id, device_key, nickname, score, answers)
        values (v_round.id, p_shop, null, v_device, v_nick, v_score, p_answers);
    exception when unique_violation then
        return jsonb_build_object('ok', false, 'reason', 'played');
    end;

    select 1 + count(*) into v_rank from game_plays where round_id = v_round.id and hidden = false and score > v_score;
    return jsonb_build_object(
        'ok', true,
        'score', v_score,
        'rank', v_rank,
        'of', (select count(*) from game_plays where round_id = v_round.id and hidden = false),
        'nickname', v_nick
    );
end;
$function$;

revoke all on function public.game_guest_submit(uuid, text, text, jsonb) from public;
grant execute on function public.game_guest_submit(uuid, text, text, jsonb) to anon, authenticated;

-- ---------- the board, visitors and customers together ----------
create or replace function public.game_guest_board(p_shop uuid, p_period text default 'today')
returns table(nickname text, score integer)
language plpgsql
stable
security definer
set search_path = 'public'
as $function$
declare
    v_since date;
begin
    if p_period = 'week' then
        v_since := (now() at time zone 'Africa/Cairo')::date - 6;
    else
        v_since := (now() at time zone 'Africa/Cairo')::date;
    end if;
    return query
        select p.nickname, p.score
        from game_plays p
        where p.shop_id = p_shop
          and p.hidden = false
          and (p.created_at at time zone 'Africa/Cairo')::date >= v_since
        order by p.score desc, p.created_at asc
        limit 20;
end;
$function$;

revoke all on function public.game_guest_board(uuid, text) from public;
grant execute on function public.game_guest_board(uuid, text) to anon, authenticated;

-- ---------- the visitor who leaves a number ----------
-- A number is worth having after a round, and worth nothing before it: the lead
-- is written only when the visitor offers it, and the same number on the same day
-- is one lead, not two.
create table if not exists public.game_leads (
    id uuid primary key default gen_random_uuid(),
    shop_id uuid not null references public.shops(id) on delete cascade,
    -- The visitor's own number, as digits: 01XXXXXXXXX.
    phone text not null,
    nickname text,
    score integer not null default 0 check (score >= 0),
    round_date date not null default ((now() at time zone 'Africa/Cairo')::date),
    created_at timestamptz not null default now(),
    unique (shop_id, phone, round_date)
);

create index if not exists game_leads_shop_day on public.game_leads (shop_id, round_date desc, created_at desc);

alter table public.game_leads enable row level security;

-- No client reads or writes the table directly: the functions below are the only
-- door, and each one checks who is calling.
revoke all on table public.game_leads from anon, authenticated;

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
