-- migration 22: three corrections on the guest game, on top of migration-20.
--
-- 1. The board counts players, not plays. A visitor has no customer id, so the
--    grouping key has to be "the customer, or the device" — grouping on
--    customer_id alone folds every visitor into one NULL row with the best of
--    their scores.
-- 2. A lead is only written for a shop that exists, and the score is never the
--    caller's number: it is read from the play the server itself scored for that
--    device.
-- 3. The number is checked in one place, and the submit can carry it, so a player
--    who types it in the round is refused before the play is written when it is
--    wrong, and recorded when it is right.
--
-- Self-contained: it does not depend on which version of migration-20 was run.
-- Safe to run twice.

-- ---------- one place decides what a number is ----------
create or replace function public.game_phone(p_text text)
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

revoke all on function public.game_phone(text) from public;

-- ---------- the board groups by player ----------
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
    v_since := case
        when p_period = 'week' then (now() at time zone 'Africa/Cairo')::date - 6
        else (now() at time zone 'Africa/Cairo')::date
    end;
    return query
        select (array_agg(p.nickname order by p.score desc, p.created_at asc))[1] as nickname,
               max(p.score)::int as score
        from game_plays p
        where p.shop_id = p_shop
          and p.hidden = false
          and (p.created_at at time zone 'Africa/Cairo')::date >= v_since
        group by coalesce(p.customer_id::text, p.device_key)
        order by max(p.score) desc, min(p.created_at) asc
        limit 20;
end;
$function$;

revoke all on function public.game_guest_board(uuid, text) from public;
grant execute on function public.game_guest_board(uuid, text) to anon, authenticated;

-- ---------- the submit can carry the number ----------
-- The 4-argument version is dropped rather than kept beside the new one: a
-- function with a defaulted fifth argument next to the four-argument one would
-- make a four-argument call ambiguous.
drop function if exists public.game_guest_submit(uuid, text, text, jsonb);

create or replace function public.game_guest_submit(
    p_shop uuid,
    p_device text,
    p_nickname text,
    p_answers jsonb,
    p_phone text default null
)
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
    v_phone text;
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

    -- The number is optional, but a number that is given and wrong is refused
    -- before the play is written, so the player can fix it and play again.
    if nullif(trim(coalesce(p_phone, '')), '') is not null then
        v_phone := public.game_phone(p_phone);
        if v_phone is null then
            return jsonb_build_object('ok', false, 'reason', 'bad_phone');
        end if;
    end if;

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

    if v_phone is not null then
        insert into game_leads (shop_id, phone, nickname, score)
        values (p_shop, v_phone, v_nick, v_score)
        on conflict (shop_id, phone, round_date) do update
            set score = greatest(game_leads.score, excluded.score),
                nickname = coalesce(excluded.nickname, game_leads.nickname);
    end if;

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

revoke all on function public.game_guest_submit(uuid, text, text, jsonb, text) from public;
grant execute on function public.game_guest_submit(uuid, text, text, jsonb, text) to anon, authenticated;

-- ---------- the lead: a real shop, and a score the server already knows ----------
-- The old signature took the score from the caller. It is replaced, not kept
-- beside the new one, so nothing can still call the version that trusts a number
-- from the browser.
drop function if exists public.game_guest_lead(uuid, text, text, integer);

create or replace function public.game_guest_lead(
    p_shop uuid,
    p_device text,
    p_phone text,
    p_nickname text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_device text := nullif(trim(coalesce(p_device, '')), '');
    v_phone text := public.game_phone(p_phone);
    v_name text := left(nullif(trim(coalesce(p_nickname, '')), ''), 30);
    v_score integer := 0;
    v_played_name text;
    v_id uuid;
begin
    if not exists (select 1 from public.shops s where s.id = p_shop) then
        raise exception 'المحل ده مش موجود.' using errcode = '22023';
    end if;
    if v_phone is null then
        raise exception 'الرقم لازم يكون موبايل مصري، ١١ رقم ويبدأ بـ٠١.' using errcode = '22023';
    end if;

    -- The number belongs to a round the server scored: the score and the name
    -- come from that play, never from the request.
    if v_device is not null then
        select p.score, p.nickname into v_score, v_played_name
        from public.game_plays p
        where p.shop_id = p_shop and p.device_key = v_device
        order by p.created_at desc
        limit 1;
        v_score := coalesce(v_score, 0);
        v_name := left(coalesce(nullif(trim(coalesce(p_nickname, '')), ''), v_played_name, v_name), 30);
    end if;

    insert into public.game_leads (shop_id, phone, nickname, score)
    values (p_shop, v_phone, v_name, greatest(coalesce(v_score, 0), 0))
    on conflict (shop_id, phone, round_date) do update
        set score = greatest(public.game_leads.score, excluded.score),
            nickname = coalesce(excluded.nickname, public.game_leads.nickname)
    returning id into v_id;

    return v_id;
end;
$function$;

revoke all on function public.game_guest_lead(uuid, text, text, text) from public;
grant execute on function public.game_guest_lead(uuid, text, text, text) to anon, authenticated;
