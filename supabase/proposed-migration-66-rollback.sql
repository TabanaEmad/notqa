-- proposed-migration-66-rollback — رجوع كامل عن 66.
--
-- مكتوب قبل التنفيذ. لو أي حساب ما قدرش يدخل، أو العلم قفل حد بالغلط:
-- نفّذ الملف ده، وبعدها `git revert` لكوميت العميل اللي بيستخدم
-- `change_my_password` (لو كان اتنفذ)، وبعدها اتأكد إن كل حساب بيدخل.
--
-- الملف ده بيرجّع السيرفر لحالته قبل 66 بالحرف: مفيش تريجر، مفيش دالة، ومفيش
-- حساب شايل العلم. الشاشة اللي على العميل بترجع تقرا user_metadata زي الأول،
-- فمفيش حساب بيتقفل بسبب الرجوع ده.

-- ١) التريجر يمشي الأول، وإلا أي حساب جديد بيتعلم وهو بيتعمل.
drop trigger if exists flag_new_account on auth.users;
drop function if exists private.flag_new_account();

-- ٢) دالة تغيير كلمة السر على السيرفر تمشي — العميل بيرجع لـ/auth/v1/user.
drop function if exists public.change_my_password(text, text);

-- ٣) دالة قراءة العلم تمشي.
drop function if exists private.must_change_password();

-- ٤) أي حساب شايل العلم بيترفع عنه، عشان محدش يفضل مقفول بعد الرجوع.
update auth.users
   set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) - 'must_change_password'
 where raw_app_meta_data ? 'must_change_password';

-- ٥) فحص: مفيش تريجر، مفيش دالة، ومفيش حساب شايل العلم.
do $check$
declare
    v_bad text := '';
    v_left int;
begin
    if exists (select 1 from pg_trigger where tgname = 'flag_new_account' and not tgisinternal) then
        v_bad := v_bad || ' التريجر لسه موجود.';
    end if;
    if to_regprocedure('private.must_change_password()') is not null then
        v_bad := v_bad || ' دالة قراءة العلم لسه موجودة.';
    end if;
    if to_regprocedure('public.change_my_password(text,text)') is not null then
        v_bad := v_bad || ' دالة تغيير كلمة السر لسه موجودة.';
    end if;
    select count(*) into v_left from auth.users where raw_app_meta_data ? 'must_change_password';
    if v_left > 0 then
        v_bad := v_bad || ' فيه ' || v_left || ' حساب لسه شايل العلم.';
    end if;
    if v_bad <> '' then
        raise exception 'الرجوع ما كملش:%', v_bad;
    end if;
end
$check$;
