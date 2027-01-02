-- proposed-migration-66 — العلم اللي بيجبر الحساب الجديد يغيّر كلمة السر.
--
-- PROPOSED. Not applied. محتاج مراجعة Main قبل أي تنفيذ.
--
-- المشكلة اللي بتحلها: العميل بقى بيوقف على شاشة تغيير كلمة السر أول ما يدخل
-- بحساب اتعمل بكلمة سر حد تاني (src/ServerChangePassword.tsx). ده بيمنع اللي
-- بيفتح البرنامج، ومش بيمنع اللي بيفتح الكونسول: لو الكاشير نادى الدالة على
-- طول بـaccess token بتاعه، هتشتغل. العلم نفسه كمان مش مضمون: `data` في
-- /auth/v1/user بيتكتب في user_metadata، وأي حساب يقدر يمسحه بنفسه من غير ما
-- يغيّر كلمة السر.
--
-- الحل: العلم يتنقل لمكان السيرفر بس (app_metadata — مش بيتكتب من العميل)،
-- والحساب يتعلّم عليه لحظة ما يتعمل، وبعد كده الدوال اللي بتلمس فلوس أو
-- إدارة ترفض لحد ما يتغيّر. تغيير كلمة السر نفسه بيحصل في دالة واحدة على
-- السيرفر، في نفس المعاملة اللي بترفع العلم — يعني مفيش لحظة يكون فيها
-- الحساب بكلمة سر حد تاني وعلمه مرفوع.
--
-- ملاحظة قبل التنفيذ: الدالة بتستخدم pgcrypto (extensions.crypt)، وGoTrue
-- بيخزّن bcrypt في auth.users.encrypted_password، فالتحقق من كلمة السر
-- الحالية بيشتغل على نفس الصيغة.
--
-- الخطوة اللي بعد التنفيذ على العميل (مش في الملف ده): شاشة تغيير كلمة السر
-- تنده `rpc/change_my_password` بدل PUT /auth/v1/user، والـsignup يبطل يبعت
-- `must_change_password` في user_metadata.

-- ---------------------------------------------------------------------------
-- ١) الحساب الجديد يتعلّم من لحظة إنشائه.
-- ---------------------------------------------------------------------------
create or replace function private.flag_new_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
    -- app_metadata مش user_metadata: العميل بيقدر يكتب التانية، والأولى لـservice_role بس.
    new.raw_app_meta_data := coalesce(new.raw_app_meta_data, '{}'::jsonb)
        || jsonb_build_object('must_change_password', true);
    return new;
end
$function$;

drop trigger if exists flag_new_account on auth.users;
create trigger flag_new_account
    before insert on auth.users
    for each row execute function private.flag_new_account();

-- ---------------------------------------------------------------------------
-- ٢) قراءة العلم من التوكن اللي مع الطلب، مش من جدول.
-- ---------------------------------------------------------------------------
create or replace function private.must_change_password()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
    select coalesce(((auth.jwt() -> 'app_metadata') ->> 'must_change_password')::boolean, false);
$function$;

revoke all on function private.must_change_password() from public;
grant execute on function private.must_change_password() to authenticated;

-- ---------------------------------------------------------------------------
-- ٣) تغيير كلمة السر ورفع العلم في نفس المعاملة.
--    الحساب بيثبت إنه عارف كلمة السر الحالية (اللي حد تاني اختارها)، وبعدها
--    بقت كلمة سر بتاعته هو. مفيش طريق تاني يرفع العلم.
-- ---------------------------------------------------------------------------
create or replace function public.change_my_password(p_current text, p_new text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_uid uuid := (select auth.uid());
    v_rows int;
begin
    if v_uid is null then
        raise exception 'لازم تسجل دخول الأول.' using errcode = '42501';
    end if;
    if p_new is null or length(p_new) < 8 then
        raise exception 'كلمة السر ٨ حروف على الأقل.' using errcode = '22023';
    end if;
    if p_new = p_current then
        raise exception 'كلمة السر الجديدة لازم تختلف عن القديمة.' using errcode = '22023';
    end if;

    update auth.users u
       set encrypted_password = extensions.crypt(p_new, extensions.gen_salt('bf')),
           updated_at = now(),
           raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb)
               || jsonb_build_object('must_change_password', false)
     where u.id = v_uid
       and u.encrypted_password = extensions.crypt(p_current, u.encrypted_password);

    get diagnostics v_rows = row_count;
    if v_rows = 0 then
        raise exception 'كلمة السر الحالية غلط.' using errcode = '42501';
    end if;
end
$function$;

revoke all on function public.change_my_password(text, text) from public;
revoke all on function public.change_my_password(text, text) from anon;
grant execute on function public.change_my_password(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- ٤) البوابة على الدوال اللي بتلمس فلوس أو إدارة.
--    كل واحدة بتاخد سطر واحد بعد شرط الصلاحية اللي فيها أصلاً:
--        if private.must_change_password() then
--            raise exception 'لازم تغيّر كلمة السر الأول.' using errcode = '42501';
--        end if;
--    الدوال المقصودة (كل اللي بيعمل كتابة على الفلوس أو بيدي بيانات مالك):
--        create_invoice, create_invoice_redeem, reverse_invoice, reverse_cash,
--        create_installment, pay_installment, cancel_installment,
--        defer_installment_part, installments_due, shop_month_report,
--        create_item, adjust_item, shop_note_mark_done, read_shop_books,
--        replay_shop_book, replay_shift_operation, shift_expected,
--        redeem_reward, set_order_status, deliver_and_invoice, add_zone,
--        update_zone, set_zone_active, queue_add, queue_call, queue_close,
--        queue_set_open
--    مش في القايمة: الدوال العامة للعميل (card_public, shop_public, place_order,
--    my_orders, queue_join, game_*) — العميل مالوش حساب داخل المحل.
--
--    السطور دي مش في الملف ده لأنها بتعدّل أجسام دوال موجودة في الداتابيز مش
--    في الريبو (day_report, create_invoice الأصلية...). تتعمل بعد ما نتأكد من
--    جسم كل واحدة على الداتابيز، عشان مانكتبش فوق نسخة أقدم.

-- ---------------------------------------------------------------------------
-- ٥) فحص بعد التنفيذ.
-- ---------------------------------------------------------------------------
do $check$
declare
    v_bad text := '';
begin
    if not exists (select 1 from pg_trigger where tgname = 'flag_new_account' and not tgisinternal) then
        v_bad := v_bad || ' التريجر مش موجود.';
    end if;
    if to_regprocedure('private.must_change_password()') is null then
        v_bad := v_bad || ' دالة قراءة العلم مش موجودة.';
    end if;
    if to_regprocedure('public.change_my_password(text,text)') is null then
        v_bad := v_bad || ' دالة تغيير كلمة السر مش موجودة.';
    end if;
    if v_bad <> '' then
        raise exception 'الملف ما اتنفذش صح:%', v_bad;
    end if;
end
$check$;
