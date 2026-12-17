-- migration-59-occurred-at.sql
--
-- وقت الحركة: اللي اتسجل على الجهاز، مش اللي وصل السيرفر.
--
-- المشكلة اللي الملف ده بيحلها
-- ---------------------------------------------------------------------------
-- الفاتورة والوردية وحركة الخزينة اللي بتتسجل والنت مفصول بتقعد في طابور على
-- الجهاز، وبتترفع أول ما النت يرجع. لحد دلوقتي كل دالة كانت بتكتب وقتها بـ
-- now() — يعني وقت الرفع. النتيجة: بيعة الساعة ٩ بالليل اتسجلت ١١، ووردية
-- اتفتحت ٨ واتقفلت ١٠ بتتحسب على ١٢، وحركة خزينة يوم امبارح بتقع في النهاردة.
--
-- اللي في الملف ده
-- ---------------------------------------------------------------------------
-- ١) public.shop_time_guard(p_at) — بوابة واحدة لكل وقت جاي من جهاز:
--    بترفض الوقت اللي في المستقبل (بهامش ٥ دقايق لساعة الجهاز)، وبترفض اللي
--    أقدم من ٣٠ يوم. الوقت اللي بيعدي بيرجع زي ما هو، والفاضي بيرجع فاضي.
-- ٢) public.shop_now() — الساعة اللي الدوال بقت تقراها بدل now(): وقت الجهاز
--    لو العميل حدده في نفس المعاملة، وnow() لو لأ.
-- ٣) public.shop_use_occurred_at(p_at) — بتتحقق من الوقت وبتثبته للمعاملة
--    الحالية بس (is_local = true). الدوال الجديدة بتستعملها.
-- ٤) نفس تعريفات open_shift و close_shift و create_invoice و award_invoice،
--    بعد ما الوقت اللي بيتكتب بقى public.shop_now()، وبعد ما الأعمدة اللي
--    كانت بتاخد الافتراضي (invoices.issued_at، loyalty_entries.occurred_at،
--    cash_entries.occurred_at، shifts.opened_at) بقت بتتكتب صريح. مفيش أي
--    تغيير تاني في المنطق: نفس التوقيع، نفس الشيكات، نفس الجداول.
-- ٥) push_cash_entry: نفس التوقيع بالحرف، بس p_occurred_at بقت بتعدي على
--    البوابة قبل ما تتكتب.
-- ٦) تلات دوال جديدة بتاخد الوقت وبتنادي القديمة زي ما هي، عشان المنطق يفضل
--    في مكان واحد:
--       public.create_invoice_v3(...)          → create_invoice_v2
--       public.create_invoice_redeem_v2(...)   → create_invoice_redeem
--       public.replay_shift_operation_v2(...)  → replay_shift_operation
--
-- التوافق
-- ---------------------------------------------------------------------------
-- كل توقيع قديم موجود زي ما هو، وكل عميل قديم شغال زي الأول: مفيش حد بيثبت
-- الوقت، فـ shop_now() بترجع now() بالحرف زي before. العميل الجديد بس هو اللي
-- بينادي الدوال _v3/_v2 اللي بتاخد p_occurred_at، ولو لسه مش منزّلة بيرجع
-- للقديمة من غير وقت.
--
-- مفيش كتابة بيانات هنا: ولا صف بيتغير، ولا عمود بيتشال. اللي بيتغير تعريف
-- دوال، وبتتضاف دوال.
--
-- الرجوع (مش بيتنفذ لوحده): في آخر الملف، معلّق.

-- ---------------------------------------------------------------------------
-- ١) البوابة
-- ---------------------------------------------------------------------------

create or replace function public.shop_time_guard(p_at timestamptz)
returns timestamptz
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
    -- ساعة الجهاز بتتأخر وتتقدم دقايق، فالهامش ده مش تسامح مع الغلط: هو الفرق
    -- بين جهازين على نفس الشبكة.
    c_skew constant interval := interval '5 minutes';
    -- أقدم وقت نقبله من جهاز. طابور أقدم من كده معناه ساعة مظبوطة غلط أو طابور
    -- ميت، والاثنين مش حاجة تتكتب في دفاتر المحل بالسكوت.
    c_max_age constant interval := interval '30 days';
    v_now timestamptz := now();
begin
    if p_at is null then
        return null;
    end if;
    if p_at > v_now + c_skew then
        raise exception 'وقت الحركة في المستقبل. راجع ساعة الجهاز وجرب تاني.' using errcode = '22023';
    end if;
    if p_at < v_now - c_max_age then
        raise exception 'وقت الحركة أقدم من ٣٠ يوم. راجع ساعة الجهاز قبل ما ترفع.' using errcode = '22023';
    end if;
    return p_at;
end;
$function$;

comment on function public.shop_time_guard(timestamptz) is
    'الوقت الجاي من الجهاز: بيرجع زي ما هو لو معقول، وبيرفض المستقبل والأقدم من ٣٠ يوم.';

-- ---------------------------------------------------------------------------
-- ٢) الساعة اللي الدوال بتقراها
-- ---------------------------------------------------------------------------

create or replace function public.shop_now()
returns timestamptz
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
    v_raw text := current_setting('notqa.occurred_at', true);
    v_at timestamptz;
begin
    -- مفيش وقت من الجهاز: now() بالحرف، زي ما الدوال كانت بتعمل.
    if v_raw is null or btrim(v_raw) = '' then
        return now();
    end if;
    begin
        v_at := v_raw::timestamptz;
    exception when others then
        raise exception 'وقت الحركة اللي جاي من الجهاز مش مقروء.' using errcode = '22023';
    end;
    return public.shop_time_guard(v_at);
end;
$function$;

comment on function public.shop_now() is
    'now() العادي، إلا لو العميل حدد وقت الحركة في نفس المعاملة (notqa.occurred_at).';

create or replace function public.shop_use_occurred_at(p_at timestamptz)
returns void
language plpgsql
security invoker
set search_path = ''
as $function$
begin
    if p_at is null then
        return;
    end if;
    -- is_local = true: الإعداد بيموت مع المعاملة، ومابيتسرّبش لطلب تاني على
    -- نفس الاتصال.
    perform set_config('notqa.occurred_at', public.shop_time_guard(p_at)::text, true);
end;
$function$;

comment on function public.shop_use_occurred_at(timestamptz) is
    'بتثبت وقت الحركة للمعاملة الحالية بعد ما تعدي البوابة. الدوال اللي بتاخد وقت بتستعملها.';

revoke all on function public.shop_time_guard(timestamptz) from public;
revoke all on function public.shop_time_guard(timestamptz) from anon;
grant execute on function public.shop_time_guard(timestamptz) to authenticated;

revoke all on function public.shop_now() from public;
revoke all on function public.shop_now() from anon;
grant execute on function public.shop_now() to authenticated;

revoke all on function public.shop_use_occurred_at(timestamptz) from public;
revoke all on function public.shop_use_occurred_at(timestamptz) from anon;
grant execute on function public.shop_use_occurred_at(timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- ٣) الدوال الموجودة: الوقت بقى من shop_now()، والأعمدة اللي كانت بتاخد
--    الافتراضي بقت بتتكتب صريح
--
--    كل استبدال لازم يتلاقى مرة واحدة بالظبط. لو الدالة اتغيرت على القاعدة بعد
--    ما الملف ده اتكتب، الشرط بيفشل وبيقول أي استبدال اللي مالوش وجود — أحسن
--    من إن يتعمل تعريف بدالة مش زي اللي في الملف.
-- ---------------------------------------------------------------------------

do $mig$
declare
    r record;
    v_fn text;
    v_def text;
    v_new text;
    v_hits int;
begin
    for v_fn in select unnest(array['open_shift', 'close_shift', 'create_invoice', 'award_invoice', 'push_cash_entry']) loop
        select pg_get_functiondef(p.oid) into v_def
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = v_fn;
        if v_def is null then
            raise exception 'الدالة public.% مش موجودة على القاعدة.', v_fn;
        end if;
        if v_def like '%public.shop_now()%' then
            raise exception 'الدالة public.% متعدّلة خلاص — الملف ده اتنفذ قبل كده.', v_fn;
        end if;

        v_new := v_def;

        for r in
            select t.old, t.new
              from (values
                -- فتح الوردية: الوردية نفسها، وحركة الفكة.
                ('open_shift',
                 'insert into public.shifts (shop_id, opened_by, staff_id, opening_float)',
                 'insert into public.shifts (shop_id, opened_by, staff_id, opening_float, opened_at)'),
                ('open_shift',
                 'values (p_shop, v_uid, p_staff, v_float)',
                 'values (p_shop, v_uid, p_staff, v_float, public.shop_now())'),
                ('open_shift',
                 '(p_shop, ''opening'', v_float, ''drawer'', ''فكة افتتاحية'', now(), ''till'', v_uid);',
                 '(p_shop, ''opening'', v_float, ''drawer'', ''فكة افتتاحية'', public.shop_now(), ''till'', v_uid);'),
                -- قفل الوردية: العمود، والرد.
                ('close_shift',
                 'closed_at = now(),',
                 'closed_at = public.shop_now(),'),
                ('close_shift',
                 '''closed_at'', now()',
                 '''closed_at'', public.shop_now()'),
                -- الفاتورة: issued_at كانت بتاخد الافتراضي، فهو وقت الرفع.
                ('create_invoice',
                 '(id, shop_id, customer_id, number, subtotal, discount, total, paid, payment_method, status, notes, created_by)',
                 '(id, shop_id, customer_id, number, subtotal, discount, total, paid, payment_method, status, notes, created_by, issued_at)'),
                ('create_invoice',
                 'coalesce(p_payment_method, ''cash''), v_status, p_notes, v_uid);',
                 'coalesce(p_payment_method, ''cash''), v_status, p_notes, v_uid, public.shop_now());'),
                -- النقاط والأختام اللي الفاتورة بتديها، وحركة الخزينة اللي معاها.
                ('award_invoice',
                 '(shop_id, customer_id, kind, points, stamps, amount, dedupe_key)',
                 '(shop_id, customer_id, kind, points, stamps, amount, dedupe_key, occurred_at)'),
                ('award_invoice',
                 'p_customer::text || '':'' || round(p_amount)::text)',
                 'p_customer::text || '':'' || round(p_amount)::text, public.shop_now())'),
                ('award_invoice',
                 '(shop_id, kind, amount, note, loyalty_entry_id)',
                 '(shop_id, kind, amount, note, loyalty_entry_id, occurred_at)'),
                ('award_invoice',
                 '(v_shop, ''sale'', p_amount, ''فاتورة كاشير'', v_entry);',
                 '(v_shop, ''sale'', p_amount, ''فاتورة كاشير'', v_entry, public.shop_now());'),
                -- حركة الخزينة اللي بتتسجل بإيد: الوقت اللي جاي من الجهاز بيعدي
                -- على البوابة قبل ما يتكتب.
                ('push_cash_entry',
                 'coalesce(p_occurred_at, now())',
                 'coalesce(public.shop_time_guard(p_occurred_at), now())')
              ) as t(fn, old, new)
             where t.fn = v_fn
             order by t.old
        loop
            v_hits := (length(v_new) - length(replace(v_new, r.old, ''))) / length(r.old);
            if v_hits <> 1 then
                raise exception 'في public.%: «%» اتلقت % مرة، والمتوقع مرة واحدة.', v_fn, left(r.old, 70), v_hits;
            end if;
            v_new := replace(v_new, r.old, r.new);
        end loop;

        -- أي now() فاضلة في الأربع دوال دي هي وقت بيتكتب في دفتر، وبتاخد وقت
        -- الجهاز زي الباقي. الحد (lookbehind) بيمنع إن shop_now() نفسها تتلمس.
        v_new := regexp_replace(v_new, '(?<![_[:alnum:]])now\(\)', 'public.shop_now()', 'g');

        execute v_new;
    end loop;
end;
$mig$;

-- ---------------------------------------------------------------------------
-- ٤) الدوال اللي بتاخد الوقت
-- ---------------------------------------------------------------------------

create or replace function public.create_invoice_v3(
    p_id uuid,
    p_shop uuid,
    p_customer uuid,
    p_number text,
    p_discount numeric,
    p_payment_method public.payment_method,
    p_notes text,
    p_lines jsonb,
    p_paid numeric,
    p_occurred_at timestamptz default null
)
returns table(invoice_id uuid, number text)
language plpgsql
security definer
set search_path = ''
as $function$
begin
    perform public.shop_use_occurred_at(p_occurred_at);
    return query
        select * from public.create_invoice_v2(p_id, p_shop, p_customer, p_number, p_discount, p_payment_method, p_notes, p_lines, p_paid);
end;
$function$;

comment on function public.create_invoice_v3(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric, timestamptz) is
    'زي create_invoice_v2 بالحرف، ومعاها وقت البيع من الجهاز. الوقت الفاضي = وقت الرفع زي الأول.';

create or replace function public.create_invoice_redeem_v2(
    p_id uuid,
    p_shop uuid,
    p_customer uuid,
    p_number text,
    p_discount numeric,
    p_payment_method public.payment_method,
    p_notes text,
    p_lines jsonb,
    p_paid numeric,
    p_reward uuid,
    p_occurred_at timestamptz default null
)
returns table(invoice_id uuid, number text)
language plpgsql
security definer
set search_path = ''
as $function$
begin
    perform public.shop_use_occurred_at(p_occurred_at);
    return query
        select * from public.create_invoice_redeem(p_id, p_shop, p_customer, p_number, p_discount, p_payment_method, p_notes, p_lines, p_paid, p_reward);
end;
$function$;

comment on function public.create_invoice_redeem_v2(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric, uuid, timestamptz) is
    'زي create_invoice_redeem بالحرف، ومعاها وقت البيع من الجهاز.';

create or replace function public.replay_shift_operation_v2(
    p_id uuid,
    p_shop uuid,
    p_action text,
    p_value numeric,
    p_shift uuid,
    p_local_open boolean,
    p_note text,
    p_occurred_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
begin
    perform public.shop_use_occurred_at(p_occurred_at);
    return public.replay_shift_operation(p_id, p_shop, p_action, p_value, p_shift, p_local_open, p_note);
end;
$function$;

comment on function public.replay_shift_operation_v2(uuid, uuid, text, numeric, uuid, boolean, text, timestamptz) is
    'زي replay_shift_operation بالحرف، ومعاها وقت العملية من الجهاز.';

revoke all on function public.create_invoice_v3(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric, timestamptz) from public;
revoke all on function public.create_invoice_v3(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric, timestamptz) from anon;
grant execute on function public.create_invoice_v3(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric, timestamptz) to authenticated;

revoke all on function public.create_invoice_redeem_v2(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric, uuid, timestamptz) from public;
revoke all on function public.create_invoice_redeem_v2(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric, uuid, timestamptz) from anon;
grant execute on function public.create_invoice_redeem_v2(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric, uuid, timestamptz) to authenticated;

revoke all on function public.replay_shift_operation_v2(uuid, uuid, text, numeric, uuid, boolean, text, timestamptz) from public;
revoke all on function public.replay_shift_operation_v2(uuid, uuid, text, numeric, uuid, boolean, text, timestamptz) from anon;
grant execute on function public.replay_shift_operation_v2(uuid, uuid, text, numeric, uuid, boolean, text, timestamptz) to authenticated;

-- PostgREST بيقرا توقيعات الدوال من كاش؛ الإشعار ده بيخليه يقراها من جديد.
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- ٥) فحص بعد التنفيذ: اللي المفروض يكون صح
-- ---------------------------------------------------------------------------

do $check$
declare
    v_bad text := '';
    v_fn text;
    v_def text;
    r record;
begin
    -- التوقيعات القديمة لسه موجودة (عميل قديم مايتكسرش).
    for v_fn in select unnest(array['create_invoice', 'create_invoice_v2', 'create_invoice_redeem', 'open_shift', 'close_shift', 'push_cash_entry', 'replay_shift_operation']) loop
        if to_regprocedure(format('public.%s', v_fn)) is null
           and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = v_fn) then
            v_bad := v_bad || ' القديمة مش موجودة: ' || v_fn;
        end if;
    end loop;

    -- التلات دوال الجديدة: موجودة، definer، search_path مثبت، authenticated بس.
    for r in
        select p.oid, p.proname
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('create_invoice_v3', 'create_invoice_redeem_v2', 'replay_shift_operation_v2')
    loop
        if not (select p.prosecdef from pg_proc p where p.oid = r.oid) then v_bad := v_bad || ' مش definer: ' || r.proname; end if;
        if coalesce((select array_to_string(p.proconfig, ',') from pg_proc p where p.oid = r.oid), '') not like '%search_path=%' then v_bad := v_bad || ' search_path مش مثبت: ' || r.proname; end if;
        if has_function_privilege('anon', r.oid, 'EXECUTE') then v_bad := v_bad || ' anon بيقدر ينفذ: ' || r.proname; end if;
        if not has_function_privilege('authenticated', r.oid, 'EXECUTE') then v_bad := v_bad || ' authenticated مش قادر ينفذ: ' || r.proname; end if;
    end loop;

    -- الدوال المعدّلة: الوقت بقى من shop_now()، ومفيش now() فاضلة في وقت بيتكتب.
    for v_fn in select unnest(array['open_shift', 'close_shift', 'create_invoice', 'award_invoice']) loop
        select pg_get_functiondef(p.oid) into v_def
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = v_fn;
        if v_def not like '%public.shop_now()%' then
            v_bad := v_bad || ' الوقت لسه now(): ' || v_fn;
        end if;
        if (select count(*) from regexp_matches(v_def, '(?<![_[:alnum:]])now\(\)', 'g')) > 0 then
            v_bad := v_bad || ' فيه now() فاضلة: ' || v_fn;
        end if;
    end loop;

    -- والأعمدة اللي كانت بتاخد الافتراضي (يعني وقت الرفع) بقت بتتكتب صريح.
    select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'create_invoice';
    if v_def not like '%created_by, issued_at)%' then v_bad := v_bad || ' الفاتورة مش بتكتب issued_at';
    elsif v_def not like '%v_uid, public.shop_now())%' then v_bad := v_bad || ' الفاتورة مش بتاخد وقتها من shop_now';
    end if;

    select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'award_invoice';
    if v_def not like '%dedupe_key, occurred_at)%' then v_bad := v_bad || ' النقاط مش بتكتب occurred_at'; end if;
    if v_def not like '%loyalty_entry_id, occurred_at)%' then v_bad := v_bad || ' حركة النقاط مش بتكتب occurred_at'; end if;

    select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'open_shift';
    if v_def not like '%opening_float, opened_at)%' then v_bad := v_bad || ' الوردية مش بتكتب opened_at'; end if;

    if v_bad <> '' then
        raise exception 'فحص بعد التنفيذ فشل:%', v_bad;
    end if;
    raise notice 'فحص ما بعد التنفيذ: تمام.';
end;
$check$;

-- ---------------------------------------------------------------------------
-- الرجوع (بيتنفذ بإيد، لو احتاج): إعادة تعريف الدوال الأربعة من نسخة قبل
-- الملف ده، وحذف الدوال الجديدة. النسخ القديمة موجودة في git قبل الكوميت ده
-- وفي نسخة القاعدة الاحتياطية. مش بيتنفذ لوحده.
--
-- drop function if exists public.create_invoice_v3(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric, timestamptz);
-- drop function if exists public.create_invoice_redeem_v2(uuid, uuid, uuid, text, numeric, public.payment_method, text, jsonb, numeric, uuid, timestamptz);
-- drop function if exists public.replay_shift_operation_v2(uuid, uuid, text, numeric, uuid, boolean, text, timestamptz);
-- drop function if exists public.shop_use_occurred_at(timestamptz);
-- drop function if exists public.shop_now();
-- drop function if exists public.shop_time_guard(timestamptz);
-- ثم إعادة تعريف open_shift و close_shift و create_invoice و award_invoice و
-- push_cash_entry من النسخ اللي قبل الملف ده.
