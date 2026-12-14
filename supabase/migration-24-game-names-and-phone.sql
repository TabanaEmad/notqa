-- migration 24: أسماء اللوحة وأرقام الموبايل — النسخة الصح
--
-- الملف ده هو مصدر الحقيقة لكل حاجة في الأسماء والأرقام: العمود، فلتر الأسماء،
-- تنظيف الرقم، والدوال اللي بتكتب في اللوحة. مكتوب بحيث يشتغل على قاعدة فيها
-- النسخة القديمة أو على قاعدة نضيفة، وينفع يتنفذ مرتين من غير مشاكل.
--
-- اللي اتصلّح هنا:
--
-- ١. game_clean_phone كانت بتاخد البادئة بدل الرقم: في الاستبدال مكتوب '0\1'
--    والمجموعة الأولى هي (0020|20)، فالناتج بيطلع «0201012345678» (13 رقم)
--    ومايطابقش '^01[0125][0-9]{8}$'، فترجع null. الصح '0\2'.
--    ده بيصلّح game_set_phone و game_submit (مسار الكارت) لأنهم بينادوا نفس الدالة.
--
-- ٢. game_guest_submit (مسار الضيف/لينك الإعلان) كانت بتحفظ الاسم زي ما هو:
--    left(coalesce(nullif(trim(p_nickname), ''), 'لاعب'), 20) من غير الفلتر.
--    بقت بتستخدم game_clean_nickname زي game_submit، والرد نفسه بيرجّع الاسم
--    المنضّف.
--
-- ٣. مسار الضيف كان بيستخدم دالة رقم تانية (game_phone) غير game_clean_phone،
--    ودي بترفض صيغة 00201… (متأكد بالتجربة على محل الاختبار: bad_phone).
--    الدالتين بقوا حاجة واحدة: game_phone بقت بتنادي game_clean_phone،
--    فالصيغ الثلاثة (01…، +201…، 00201…) بتتقبل في المسارين.
--
-- ٤. game_clean_nickname كانت بترجّع اسم حرف واحد زي ما هو، وده بيخالف شرط
--    الجدول char_length(nickname) between 2 and 20 فبيرمي خطأ قاعدة بيانات.
--    دلوقتي أي اسم أقل من حرفين بيبقى «لاعب» جوه الدالة نفسها.

begin;

-- ------------------------------------------------------------------ العمود

alter table game_plays add column if not exists phone text;

-- ------------------------------------------------------------------ التطبيع

-- قبل المقارنة: حروف صغيرة، من غير تشكيل ولا تطويل، والألف والياء والهاء
-- بأشكالها المختلفة شكل واحد، عشان «كـسـم» و«كســم» و«كسم» يتقارنوا بنفس الشكل.
create or replace function game_norm(p_text text)
returns text language sql immutable as $$
    select translate(
             regexp_replace(lower(coalesce(p_text, '')), '[ًٌٍَُِّْٰـ]', '', 'g'),
             'أإآٱةىئؤ',
             'ااااهييو')
$$;

-- قايمة الكلمات. مش exhaustive، بس بتمسك اللي بيتكتب فعلًا في لوحة محل.
create or replace function game_bad_name(p_norm text)
returns boolean language sql immutable as $$
    select exists (
        select 1
          from unnest(array[
            -- عربي
            'كسم', 'شرموط', 'عرص', 'خول', 'طيز', 'زبر', 'متناك', 'قحب', 'لبوه',
            'عاهر', 'نيك', 'ينيك', 'منيوك', 'شرموطه', 'قذر', 'حقير', 'حمار', 'كلب',
            -- إنجليزي
            'fuck', 'shit', 'bitch', 'asshole', 'dick', 'pussy', 'cunt', 'whore',
            'slut', 'nigger', 'nigga', 'faggot', 'rape', 'nazi', 'sex'
          ]) word
         where position(word in p_norm) > 0
    )
$$;

-- ------------------------------------------------------------------ الاسم

-- بيرجع اسم يصلح للنشر على لوحة عامة، أو «لاعب» لو مالوش.
create or replace function game_clean_nickname(p_raw text)
returns text language plpgsql immutable as $$
declare
    v text := btrim(regexp_replace(coalesce(p_raw, ''), '\s+', ' ', 'g'));
    v_norm text;
begin
    if char_length(v) > 20 then
        v := left(v, 20);
    end if;
    if char_length(v) < 2 then
        return 'لاعب';
    end if;

    v_norm := game_norm(v);

    -- لينك أو حساب: الاسم كله بيتشال.
    if v_norm ~ '(https?://|www\.|\.com|\.net|\.org|\.me|t\.me|wa\.me|@)' then
        return 'لاعب';
    end if;

    -- رقم موبايل أو أي سلسلة أرقام طويلة.
    if v_norm ~ '\d{6,}' then
        return 'لاعب';
    end if;

    -- شتيمة.
    if game_bad_name(v_norm) then
        return 'لاعب';
    end if;

    -- مفيش حرف واحد عربي ولا لاتيني: رموز أو أرقام قصيرة.
    if v_norm !~ '[a-zء-ي]' then
        return 'لاعب';
    end if;

    return v;
end $$;

-- ------------------------------------------------------------------ الرقم

-- مصري بس، وبيتقبل بصيغته اللي الناس بتكتبها: 01xxxxxxxxx، أو +201xxxxxxxxx،
-- أو 00201xxxxxxxxx. أي حاجة تانية بترجع null، والشاشة بتقول الرقم مش مظبوط.
create or replace function game_clean_phone(p_raw text)
returns text language sql immutable as $$
    select case
             when digits ~ '^01[0125][0-9]{8}$' then digits
             else null
           end
      from (
        select regexp_replace(
                 regexp_replace(coalesce(p_raw, ''), '[^0-9]', '', 'g'),
                 '^(0020|20)(1[0125][0-9]{8})$', '0\2')
               as digits
      ) t
$$;

-- دالة الرقم اللي مسار الضيف بيستخدمها: بقت على نفس الدالة، مفيش منطق مكرر.
create or replace function public.game_phone(p_text text)
returns text language sql immutable set search_path = '' as $function$
    select public.game_clean_phone(p_text)
$function$;

-- ------------------------------------------------------------------ التسليم (كارت العميل)

drop function if exists game_submit(uuid, text, text, jsonb);

create or replace function game_submit(p_shop uuid, p_code text, p_nickname text, p_answers jsonb, p_phone text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_who jsonb := game_customer(p_shop, p_code);
    v_id uuid;
    v_name text;
    v_round game_rounds;
    v_score int := 0;
    v_rank int;
    v_nick text;
    v_phone text;
begin
    if not (v_who ->> 'ok')::boolean then
        return v_who;
    end if;
    v_id := (v_who ->> 'id')::uuid;
    v_name := coalesce(v_who ->> 'name', '');

    select * into v_round from game_rounds
     where shop_id = p_shop and day = (now() at time zone 'Africa/Cairo')::date;
    if v_round.id is null then
        return jsonb_build_object('ok', false, 'reason', 'no_round');
    end if;

    if exists (select 1 from game_plays
                where round_id = v_round.id and customer_id = v_id) then
        return jsonb_build_object('ok', false, 'reason', 'played');
    end if;

    if jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) > 10 then
        return jsonb_build_object('ok', false, 'reason', 'bad_answers');
    end if;

    with given as (
        select (a ->> 'i')::int as i,
               (a ->> 'pick')::uuid as pick,
               greatest(1, least(3, (a ->> 'clue')::int)) as clue
          from jsonb_array_elements(p_answers) a
    )
    select coalesce(sum(case when g.pick = v_round.film_ids[g.i + 1] then 4 - g.clue else 0 end), 0)
      into v_score
      from given g;

    -- الاسم: اللي كتبه اللاعب، ولو سابه فاضي أول كلمة من اسمه، وبعدين الفلتر.
    v_nick := game_clean_nickname(coalesce(nullif(btrim(p_nickname), ''), split_part(v_name, ' ', 1)));
    v_phone := game_clean_phone(p_phone);

    insert into game_plays (round_id, shop_id, customer_id, nickname, score, answers, phone)
    values (v_round.id, p_shop, v_id, v_nick, v_score, p_answers, v_phone);

    select 1 + count(*) into v_rank
      from game_plays
     where round_id = v_round.id and hidden = false and score > v_score;

    return jsonb_build_object(
        'ok', true,
        'score', v_score,
        'rank', v_rank,
        'of', (select count(*) from game_plays where round_id = v_round.id and hidden = false),
        'nickname', v_nick,
        'phone', v_phone
    );
end $$;

-- ------------------------------------------------------------------ الرقم بعد اللعب

-- اللاعب اللي لعب ونسي رقمه يضيفه بعد كده، في نفس الجولة وبس، ولنفسه وبس.
create or replace function game_set_phone(p_shop uuid, p_code text, p_phone text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_who jsonb := game_customer(p_shop, p_code);
    v_id uuid;
    v_round uuid;
    v_phone text := game_clean_phone(p_phone);
begin
    if not (v_who ->> 'ok')::boolean then
        return v_who;
    end if;
    v_id := (v_who ->> 'id')::uuid;

    if v_phone is null then
        return jsonb_build_object('ok', false, 'reason', 'bad_phone');
    end if;

    select id into v_round from game_rounds
     where shop_id = p_shop and day = (now() at time zone 'Africa/Cairo')::date;
    if v_round is null then
        return jsonb_build_object('ok', false, 'reason', 'no_round');
    end if;

    update game_plays set phone = v_phone
     where round_id = v_round and customer_id = v_id;
    if not found then
        return jsonb_build_object('ok', false, 'reason', 'not_played');
    end if;

    return jsonb_build_object('ok', true, 'phone', v_phone);
end $$;

-- ------------------------------------------------------------------ مسار الضيف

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

    -- الاسم بيعدّي على نفس فلتر الكارت: شتيمة أو لينك أو رقم موبايل ← «لاعب».
    v_nick := public.game_clean_nickname(coalesce(nullif(trim(p_nickname), ''), 'لاعب'));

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

-- ------------------------------------------------------------------ الأسماء القديمة

-- الصفوف اللي اتكتبت قبل الفلتر بتتنضف مرة واحدة. الأرقام مش محتاجة تصليح:
-- اللي اتخزن قبل كده كان 11 رقم بيبدأ بـ01، والدالة بترجّعه زي ما هو.
update game_plays
   set nickname = game_clean_nickname(nickname)
 where nickname <> game_clean_nickname(nickname);

-- ------------------------------------------------------------------ المنح

revoke all on function game_norm(text) from public;
revoke all on function game_bad_name(text) from public;
revoke all on function game_clean_nickname(text) from public;
revoke all on function game_clean_phone(text) from public;
revoke all on function public.game_phone(text) from public;
revoke all on function game_submit(uuid, text, text, jsonb, text) from public;
revoke all on function game_set_phone(uuid, text, text) from public;
revoke all on function public.game_guest_submit(uuid, text, text, jsonb, text) from public;

grant execute on function game_submit(uuid, text, text, jsonb, text) to anon, authenticated;
grant execute on function game_set_phone(uuid, text, text) to anon, authenticated;
grant execute on function public.game_guest_submit(uuid, text, text, jsonb, text) to anon, authenticated;

commit;

-- ------------------------------------------------------------------ الاختبار
-- نفّذ دي بعد التنفيذ واتأكد من النواتج:
--
--   select game_clean_phone('+201012345678');   -- 01012345678
--   select game_clean_phone('00201012345678');  -- 01012345678
--   select game_clean_phone('201012345678');    -- 01012345678
--   select game_clean_phone('01012345678');     -- 01012345678
--   select game_phone('00201012345678');        -- 01012345678
--   select game_clean_phone('0112345678');      -- null (ناقص رقم)
--   select game_clean_phone('+966501234567');   -- null (مش مصري)
--   select game_clean_nickname('كسم');          -- لاعب
--   select game_clean_nickname('م');            -- لاعب (كان بيرمي خطأ في الإدخال)
--   select game_clean_nickname('محمد');         -- محمد
--
-- وبعدين جرّب جولة ضيف من لينك الإعلان باسم فيه شتيمة: الرد نفسه لازم يرجّع
-- «لاعب»، واللوحة كمان.
